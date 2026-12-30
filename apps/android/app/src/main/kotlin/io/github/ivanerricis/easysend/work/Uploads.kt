package io.github.ivanerricis.easysend.work

import android.app.job.JobScheduler
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebSettings
import io.github.ivanerricis.easysend.App
import io.github.ivanerricis.easysend.engine.RunOutcome
import io.github.ivanerricis.easysend.engine.UploadManager
import io.github.ivanerricis.easysend.engine.UploadStatus
import io.github.ivanerricis.easysend.files.ContentFileSource
import io.github.ivanerricis.easysend.files.ReadPermissions
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** The one upload manager and everything that makes it run in the background. */
class Uploads(private val app: App) {
    /** One run of the engine, owned by the job or the service that started it. */
    class Run {
        internal var again = false
    }

    val wifi get() = app.wifi
    val notifications = Notifications(app, app.wifi)
    val permissions = ReadPermissions(app.contentResolver)

    private val main = Handler(Looper.getMainLooper())
    private val commands = Executors.newSingleThreadExecutor()
    private val scheduler = UploadScheduler(app, permissions)
    private val lock = Any()

    /** Guarded by [lock]. Never call the manager while holding it: the engine calls back from its own locks. */
    private var active: Run? = null

    val manager: UploadManager by lazy {
        UploadManager(File(app.filesDir, "upload"), client, ContentFileSource(app.contentResolver))
            .also { it.setStatusListener(::onStatus) }
    }

    init {
        // A job stopped for want of a network waits for Wi-Fi only once mobile data has taken over.
        app.wifi.addListener { if (app.wifi.isClosed) showWaiting() }
    }

    /** With the session of the WebView. */
    val client: OkHttpClient by lazy {
        val userAgent = WebSettings.getDefaultUserAgent(app)
        OkHttpClient.Builder()
            .cookieJar(SessionCookieJar())
            .addInterceptor { chain ->
                chain.proceed(chain.request().newBuilder().header("User-Agent", userAgent).build())
            }
            .addInterceptor(wifi.interceptor)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .writeTimeout(120, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()
    }

    /** Runs [block] after the commands before it, off the main thread. */
    fun command(block: UploadManager.() -> Unit) = commands.execute { manager.block() }

    /** `UploadManager.run` has to be called: in the run that is going on, or in a new one. */
    fun start() {
        CookieManager.getInstance().flush()
        notifications.cancelOutcome()
        synchronized(lock) {
            active?.let {
                it.again = true
                return
            }
        }
        scheduler.schedule(manager)
        main.post(::showWaiting)
    }

    /** The setting of [wifi] has changed: the system has to know which network the job needs. */
    fun wifiChanged() = command {
        if (!isRunning()) return@command
        if (scheduler.hasJobs || synchronized(lock) { active == null }) scheduler.schedule(this)
        main.post(::showWaiting)
    }

    /** True from the start of an upload to its end, also when it is paused or has to be tried again. */
    fun isUnfinished(): Boolean = manager.status().let { it != null && it.phase != "done" }

    /** A job that cannot start yet has no notification of its own. */
    fun showWaiting() {
        val idle = synchronized(lock) { active == null }
        if (idle && wifi.isClosed && manager.isRunning()) notifications.waitingForNetwork() else notifications.cancelOutcome()
    }

    fun refreshProgress() = onStatus(manager.status())

    private fun UploadManager.isRunning() = status()?.phase in RUNNING_PHASES

    /** Called when the app is on screen: takes up an upload that lost its job or service. */
    fun onVisible() {
        showWaiting()
        command {
            val running = isRunning()
            val idle = synchronized(lock) { active == null }
            if (running && idle && !scheduler.isPending()) scheduler.schedule(this)
        }
    }

    /** To call after `cancel`, `dismiss` or `clear`, inside [command]. */
    fun forgetIfGone() {
        if (manager.status() != null) return
        // A run that is still going on ends by itself; cancelling its job would interrupt it.
        if (synchronized(lock) { active == null }) scheduler.cancel()
        permissions.releaseAll()
        notifications.cancelOutcome()
    }

    /** Sends on a new thread; [onEnd] is called on the main thread unless [stop] was called first. */
    fun startRun(onEnd: (RunOutcome) -> Unit): Run {
        val run = Run()
        synchronized(lock) { active = run }
        notifications.cancelOutcome()
        thread(name = "upload") {
            val outcome = loop(run) ?: return@thread
            finished(outcome)
            main.post { onEnd(outcome) }
        }
        return run
    }

    fun isActive(run: Run?): Boolean = synchronized(lock) { run != null && active === run }

    /** The system takes the job or the service away. Does nothing for a run that is over. */
    fun stop(run: Run?) {
        if (detach(run)) manager.interrupt()
    }

    /** The run is not of its job or service any more. False when it was already over. */
    fun detach(run: Run?): Boolean = synchronized(lock) {
        if (run == null || active !== run) return false
        active = null
        true
    }

    /** Null when the run was stopped. */
    private fun loop(run: Run): RunOutcome? {
        while (true) {
            if (!isActive(run)) return null
            val outcome = try {
                manager.run()
            } catch (error: RuntimeException) {
                // A crash here would make the system start the job again and again.
                Log.e(TAG, "Upload failed", error)
                RunOutcome.ERROR
            }
            synchronized(lock) {
                if (active !== run) return null
                if (!run.again || outcome == RunOutcome.INTERRUPTED) {
                    active = null
                    return outcome
                }
                run.again = false
            }
        }
    }

    private fun finished(outcome: RunOutcome) {
        val status = manager.status()
        when (outcome) {
            RunOutcome.DONE -> {
                permissions.releaseAll()
                if (status != null && !app.isOnScreen) notifications.sent(status.fileCount)
            }
            RunOutcome.ERROR -> if (!app.isOnScreen) notifications.failed(status?.errorCode)
            RunOutcome.IDLE, RunOutcome.INTERRUPTED -> Unit
        }
    }

    private fun onStatus(status: UploadStatus?) {
        if (status == null) return
        synchronized(lock) {
            // The notification belongs to a run: after it, posting again would leave it there.
            if (active != null) notifications.updateProgress(status)
        }
    }

    private class UploadScheduler(private val app: App, private val permissions: ReadPermissions) {
        private val jobs = app.getSystemService(JobScheduler::class.java)
        val hasJobs = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE

        fun schedule(manager: UploadManager) {
            val status = manager.status() ?: return
            val uris = permissions.notPersisted(manager.pendingFiles().map { it.uri }.distinct())
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                UploadJobService.schedule(app, jobs, uris, status.totalBytes - status.sentBytes, app.wifi.isEnabled)
            } else {
                UploadForegroundService.start(app, uris)
            }
        }

        /** True when the system still has the job. Without jobs a running service holds a run. */
        fun isPending(): Boolean =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && jobs.getPendingJob(UploadJobService.ID) != null

        fun cancel() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                jobs.cancel(UploadJobService.ID)
            } else {
                UploadForegroundService.stop(app)
            }
        }
    }

    private companion object {
        const val TAG = "Uploads"
        val RUNNING_PHASES = setOf("creating", "uploading", "processing", "finalizing")
    }
}
