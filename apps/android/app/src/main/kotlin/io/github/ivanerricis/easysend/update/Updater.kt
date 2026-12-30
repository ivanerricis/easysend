package io.github.ivanerricis.easysend.update

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.net.toUri
import io.github.ivanerricis.easysend.App
import io.github.ivanerricis.easysend.BuildConfig
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Codes of PROTOCOL.md. The last four and [CURRENT] end the update. */
enum class UpdateState(val code: String) {
    DOWNLOADING("downloading"),

    /** The system is asking the person. */
    CONFIRMING("confirming"),
    CANCELLED("cancelled"),

    /** An upload is not over: the update would stop it. */
    BUSY("busy"),

    /** The settings page where the person allows the app to install is open. */
    PERMISSION("permission"),
    CURRENT("current"),
    NETWORK("network"),
    FAILED("failed"),
}

/**
 * Installs the latest release of the project over this app. Where it comes from is fixed here, never
 * said by a page. What makes it safe is the signature: Android refuses an update signed by others.
 */
class Updater(private val activity: Activity, private val onState: (UpdateState) -> Unit) {
    private val app = activity.application as App
    private val main = Handler(Looper.getMainLooper())
    private var working = false

    /** Without the session of the server, which GitHub must not see. */
    private val client by lazy {
        OkHttpClient.Builder()
            .callTimeout(5, TimeUnit.MINUTES)
            .followSslRedirects(false)
            .build()
    }

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = installerSays(intent)
    }

    init {
        ContextCompat.registerReceiver(activity, receiver, IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    fun close() = activity.unregisterReceiver(receiver)

    fun start() {
        if (working) return
        if (app.uploads.isUnfinished()) return onState(UpdateState.BUSY)
        if (!activity.packageManager.canRequestPackageInstalls()) {
            val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${activity.packageName}".toUri())
            activity.startActivity(settings)
            return onState(UpdateState.PERMISSION)
        }
        working = true
        onState(UpdateState.DOWNLOADING)
        thread(name = "update") {
            val end = try {
                download()
            } catch (error: IOException) {
                Log.w(TAG, "Update not downloaded", error)
                UpdateState.NETWORK
            } catch (error: RuntimeException) {
                Log.w(TAG, "Update refused", error)
                UpdateState.FAILED
            }
            // Null: the installer has it now, and answers to the receiver.
            if (end != null) main.post { finish(end) }
        }
    }

    private fun finish(state: UpdateState) {
        working = false
        if (!activity.isDestroyed) onState(state)
    }

    private fun download(): UpdateState? {
        val release = latest() ?: return UpdateState.NETWORK
        if (release.code <= BuildConfig.VERSION_CODE) return UpdateState.CURRENT
        val url = release.apkUrl(RELEASES)
        val expected = Release.sha256(get("$url.sha256") { it.readText(MAX_CHECKSUM) }, release.apkName)
            ?: return UpdateState.FAILED
        // Private to the app, and always the same name: an old one is written over.
        val file = File(activity.cacheDir, "update.apk")
        try {
            if (get(url) { it.save(file) } != expected || !isOurs(file, release)) return UpdateState.FAILED
            if (app.uploads.isUnfinished()) return UpdateState.BUSY
            install(file)
            return null
        } finally {
            file.delete()
        }
    }

    private fun latest(): Release? {
        val request = Request.Builder().url("$RELEASES/latest").head().build()
        val answer = client.newBuilder().followRedirects(false).build().newCall(request).execute()
        return answer.use { Release.of(it.header("Location"), RELEASES) }
    }

    private fun <T> get(url: String, read: (java.io.InputStream) -> T): T =
        client.newCall(Request.Builder().url(url).build()).execute().use {
            if (!it.isSuccessful) throw IOException("Answer ${it.code}")
            read(it.body.byteStream())
        }

    private fun java.io.InputStream.readText(limit: Int): String {
        val bytes = ByteArray(limit)
        return String(bytes, 0, readNBytesCompat(bytes))
    }

    private fun java.io.InputStream.readNBytesCompat(bytes: ByteArray): Int {
        var total = 0
        while (total < bytes.size) {
            val count = read(bytes, total, bytes.size - total)
            if (count < 0) break
            total += count
        }
        return total
    }

    /** Returns the SHA-256 of what was written. */
    private fun java.io.InputStream.save(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.outputStream().use { output ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val count = read(buffer)
                if (count < 0) break
                total += count
                if (total > MAX_APK) throw IOException("Too large")
                digest.update(buffer, 0, count)
                output.write(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    /** The same app, newer and signed by the same key. */
    private fun isOurs(file: File, release: Release): Boolean {
        val packages = activity.packageManager
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        val found = packages.getPackageArchiveInfo(file.path, flags) ?: return false
        if (found.packageName != activity.packageName || found.longVersionCode != release.code.toLong()) return false
        val signers = found.signers()
        // Some versions of Android do not read them from a file; the installer checks them anyway.
        return signers.isEmpty() || signers == packages.getPackageInfo(activity.packageName, flags).signers()
    }

    private fun PackageInfo.signers(): Set<String> =
        signingInfo?.apkContentsSigners?.map { it.toCharsString() }.orEmpty().toSet()

    private fun install(file: File) {
        val installer = activity.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(activity.packageName)
        params.setSize(file.length())
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("easysend", 0, file.length()).use { output ->
                file.inputStream().use { it.copyTo(output) }
                session.fsync(output)
            }
            // The installer adds its answer to the intent, so it has to be mutable.
            val answer = Intent(ACTION).setPackage(activity.packageName)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or mutable()
            session.commit(PendingIntent.getBroadcast(activity, id, answer, flags).intentSender)
        }
    }

    private fun mutable() =
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0

    private fun installerSays(intent: Intent) {
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
                    ?: return finish(UpdateState.FAILED)
                activity.startActivity(confirm)
                // From here the button works again, whatever happens to the question.
                finish(UpdateState.CONFIRMING)
            }
            // The new version takes the place of this process.
            PackageInstaller.STATUS_SUCCESS -> Unit
            PackageInstaller.STATUS_FAILURE_ABORTED -> finish(UpdateState.CANCELLED)
            else -> {
                Log.w(TAG, "Not installed: ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
                finish(UpdateState.FAILED)
            }
        }
    }

    private companion object {
        const val TAG = "Updater"
        const val RELEASES = BuildConfig.RELEASES_URL
        const val ACTION = "io.github.ivanerricis.easysend.INSTALLER"
        const val MAX_CHECKSUM = 4096
        const val MAX_APK = 100L * 1024 * 1024
    }
}
