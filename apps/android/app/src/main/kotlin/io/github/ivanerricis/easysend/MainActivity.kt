package io.github.ivanerricis.easysend

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.net.toUri
import androidx.core.view.isVisible
import io.github.ivanerricis.easysend.auth.Answer
import io.github.ivanerricis.easysend.auth.PasskeyAnswer
import io.github.ivanerricis.easysend.auth.Passkeys
import io.github.ivanerricis.easysend.auth.Prompt
import io.github.ivanerricis.easysend.auth.hasScreenLock
import io.github.ivanerricis.easysend.bridge.Bridge
import io.github.ivanerricis.easysend.bridge.BridgeHost
import io.github.ivanerricis.easysend.files.Documents
import io.github.ivanerricis.easysend.files.FilePicker
import io.github.ivanerricis.easysend.files.ShareIntent
import io.github.ivanerricis.easysend.server.ServerActivity
import io.github.ivanerricis.easysend.ui.isNight
import io.github.ivanerricis.easysend.ui.padForSystemBars
import io.github.ivanerricis.easysend.ui.styleSystemBars
import io.github.ivanerricis.easysend.ui.toast
import io.github.ivanerricis.easysend.update.Updater
import io.github.ivanerricis.easysend.web.CheckedDownloads
import io.github.ivanerricis.easysend.web.ChromeClient
import io.github.ivanerricis.easysend.web.Downloads
import io.github.ivanerricis.easysend.web.FileChooser
import io.github.ivanerricis.easysend.web.PageClient
import io.github.ivanerricis.easysend.web.PageEvents
import io.github.ivanerricis.easysend.web.PagePolicy
import io.github.ivanerricis.easysend.web.Target
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/** The pages of the server in a WebView. */
class MainActivity : ComponentActivity(), BridgeHost, PageEvents {
    private val app get() = application as App
    private val main = Handler(Looper.getMainLooper())
    private val reader = Executors.newSingleThreadExecutor()
    private val picker = FilePicker(this)
    private val chooser = FileChooser(this)
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        // The upload goes on whatever the answer.
    }

    private lateinit var bridge: Bridge
    private lateinit var root: ViewGroup
    private lateinit var container: FrameLayout
    private lateinit var errorPanel: View
    private lateinit var lockPanel: View

    private var web: WebView? = null
    private var origin: String? = null
    private var lastUrl: String? = null

    /** Address of a link to open, or only its path (icon shortcuts), until the server is known. */
    private var pendingLink: String? = null
    private var errorShown = false
    private var errorMessage = R.string.error_unreachable

    /** The lock asks by itself once each time the app comes back; then it takes the button. */
    private var unlockAsked = false
    private var unlocking = false
    private val prompt = Prompt(this)
    private var onUpdate: (String) -> Unit = {}
    private lateinit var updater: Updater
    private val passkeys by lazy { Passkeys(this, app.passkeys) }

    /** Background and darkness the page asked for. */
    private var pageTheme: Pair<Int, Boolean>? = null

    private val downloads by lazy { CheckedDownloads(app) { web?.reload() } }

    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            web?.goBack()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        root = findViewById(android.R.id.content)
        container = findViewById(R.id.web_container)
        addPanels()
        padForSystemBars(root)
        hideFromRecents()
        showPanels()
        bridge = Bridge(app, this)
        updater = Updater(this) { onUpdate(it.code) }
        onBackPressedDispatcher.addCallback(this, back)

        if (app.uploads.manager.status() == null && app.files.isEmpty()) {
            // Left over from picks that never became an upload.
            app.uploads.command { if (status() == null) app.uploads.permissions.releaseAll() }
        }
        val saved = app.prefs.origin
        if (saved != null) {
            // An upload for an upload request goes on without its page: the send page cannot show it.
            val request = app.uploads.manager.status()?.request
            // The state belongs to the server it was saved for.
            val state = savedInstanceState?.takeIf { it.getString(STATE_ORIGIN) == saved }
            showServer(saved, state, request?.let { "$saved/r/$it" })
        }
        // A recreated activity has the intent it already handled.
        if (savedInstanceState == null) handle(intent)
    }

    // The system turning dark or light does not recreate the activity: a half-filled form stays.
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Makes the theme, and `prefers-color-scheme` with it, follow the new configuration.
        theme.applyStyle(R.style.Theme_EasySend, true)
        window.setBackgroundDrawableResource(R.color.background)
        web?.setBackgroundColor(getColor(R.color.background))
        root.removeView(errorPanel)
        root.removeView(lockPanel)
        addPanels()
        showPanels()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handle(intent)
    }

    override fun onStart() {
        super.onStart()
        app.isOnScreen = true
        app.lock.returned()
        showPanels()
        app.uploads.onVisible()
    }

    override fun onResume() {
        super.onResume()
        val saved = app.prefs.origin
        when {
            saved == null -> changeServer()
            saved != origin -> showServer(saved, null)
        }
        if (saved != null) openLink()
        if (saved != null && isLocked() && !unlockAsked) unlock()
    }

    override fun onPause() {
        // The WebView writes cookies late: a killed process would lose the session.
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onStop() {
        app.isOnScreen = false
        app.lock.left()
        // The PIN screen of the system stops the activity too: closing it must not ask again.
        if (!unlocking) unlockAsked = false
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web?.saveState(outState)
        outState.putString(STATE_ORIGIN, origin)
        outState.putString(STATE_URL, lastUrl)
    }

    override fun onDestroy() {
        updater.close()
        chooser.cancel()
        picker.close()
        downloads.close()
        reader.shutdown()
        destroyWebView()
        bridge.close()
        super.onDestroy()
    }

    private fun showServer(server: String, state: Bundle?, start: String? = null) {
        destroyWebView()
        origin = server
        lastUrl = state?.getString(STATE_URL) ?: start
        val view = createWebView(server)
        if (state == null || view.restoreState(state) == null) view.loadUrl(lastUrl ?: "$server/")
    }

    // The app is the web pages of the server, which need JavaScript; other origins open outside.
    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(server: String): WebView {
        val view = WebView(this)
        view.setBackgroundColor(getColor(R.color.background))
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            // How the page knows that a newer app exists: see APP_CHANGED_IN in native-app.ts.
            userAgentString = "$userAgentString EasySendApp/${BuildConfig.VERSION_NAME}"
        }
        view.webViewClient = PageClient(server, this)
        view.webChromeClient = ChromeClient(this)
        view.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            when {
                url.startsWith("blob:") || url.startsWith("data:") -> toast(R.string.download_unsupported)
                PagePolicy.target(url, server) == Target.INSIDE ->
                    Downloads.start(this, url, userAgent, contentDisposition, mimeType)
                PagePolicy.target(url, server) == Target.OUTSIDE -> openOutside(url.toUri())
            }
        }
        bridge.attach(view, server)
        container.addView(view, FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        showError(false)
        back.isEnabled = false
        web = view
        return view
    }

    private fun destroyWebView() {
        val view = web ?: return
        web = null
        pageTheme = null
        bridge.pageGone()
        container.removeView(view)
        view.destroy()
    }

    private fun retry() {
        val view = web ?: return
        if (view.url == null) view.loadUrl("$origin/") else view.reload()
    }

    private fun handle(intent: Intent) {
        val link = intent.action == Intent.ACTION_VIEW
        if (!link && !ShareIntent.isShare(intent)) return
        // Opened again from the recent apps: it was already done.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        if (intent.getBooleanExtra(EXTRA_HANDLED, false)) return
        intent.putExtra(EXTRA_HANDLED, true)
        if (link) pendingLink = intent.data?.getQueryParameter("u") else takeShared(intent)
    }

    /** Opens the page of "Open in the app", once there is a server. */
    private fun openLink() {
        val link = pendingLink ?: return
        val server = origin ?: return
        pendingLink = null
        val url = if (link.startsWith("/")) server + link else link
        // Already loading: twice would only be slower.
        if (url == (web?.url ?: lastUrl ?: "$server/")) return
        if (PagePolicy.isLinkable(url, server)) web?.loadUrl(url) else toast(R.string.link_other_server)
    }

    private fun takeShared(intent: Intent) {
        val uris = ShareIntent.uris(intent, packageName)
        if (uris.isEmpty()) {
            toast(R.string.share_unsupported)
            return
        }
        val application = app
        reader.execute {
            val picked = Documents(application.contentResolver).describe(uris)
            application.shares.add(picked.files)
            main.post { if (!isDestroyed) shareArrived(picked.files.size, picked.unreadable.size) }
        }
    }

    private fun shareArrived(files: Int, unreadable: Int) {
        if (unreadable > 0) toast(resources.getQuantityString(R.plurals.unreadable_files, unreadable, unreadable))
        if (files == 0) return
        val phase = app.uploads.manager.status()?.phase
        if (phase != null && phase != "done") {
            toast(R.string.share_waiting)
            return
        }
        val view = web ?: return
        val server = origin ?: return
        val url = view.url
        if (url != null && !PagePolicy.isSendPage(url, server)) view.loadUrl("$server/") else bridge.flushShares()
    }

    override fun pick(folder: Boolean, onPicked: (JSONArray, List<String>) -> Unit) = picker.pick(folder, onPicked)

    override fun share(url: String, title: String?) {
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, url)
            .putExtra(Intent.EXTRA_TITLE, title)
        startActivity(Intent.createChooser(send, null))
    }

    override fun applyTheme(background: Int, dark: Boolean) {
        pageTheme = background to dark
        showTheme()
    }

    override fun saveText(name: String, text: String) = Downloads.saveText(applicationContext, name, text)

    override fun downloadRequested(url: String) = downloads.request(url)

    override fun changeServer() = startActivity(Intent(this, ServerActivity::class.java))

    override fun uploadStarted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || app.prefs.notificationsAsked) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        app.prefs.notificationsAsked = true
        askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun openOutside(url: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            toast(R.string.open_failed)
        }
    }

    override fun pageStarted() = bridge.pageGone()

    override fun pageFinished(failed: Boolean) {
        CookieManager.getInstance().flush()
        if (!failed) showError(false)
        back.isEnabled = web?.canGoBack() == true
    }

    override fun pageFailed(certificate: Boolean) {
        errorMessage = if (certificate) R.string.error_certificate else R.string.error_unreachable
        findViewById<TextView>(R.id.error_message).setText(errorMessage)
        showError(true)
    }

    override fun historyChanged(url: String) {
        lastUrl = url
        back.isEnabled = web?.canGoBack() == true
    }

    override fun renderGone() {
        val server = origin ?: return
        val url = lastUrl
        destroyWebView()
        createWebView(server).loadUrl(url ?: "$server/")
    }

    override fun chooseFiles(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams) =
        chooser.show(callback, params)

    override fun update(onState: (String) -> Unit) {
        onUpdate = onState
        updater.start()
    }

    override fun createPasskey(options: JSONObject, origin: String, onAnswer: (PasskeyAnswer) -> Unit) =
        passkeys.create(options, origin, onAnswer)

    override fun getPasskey(options: JSONObject, origin: String, onAnswer: (PasskeyAnswer) -> Unit) =
        passkeys.get(options, origin, onAnswer)

    override fun forgetPasskey(credentialId: String, origin: String) = passkeys.forget(credentialId, origin)

    // The page only asks: whoever holds the phone has to prove who they are, also to turn it off.
    override fun lock(enable: Boolean?, onState: (available: Boolean, enabled: Boolean) -> Unit) {
        fun tell() = onState(hasScreenLock(), app.prefs.lock && hasScreenLock())
        if (enable == null || enable == app.prefs.lock || !hasScreenLock()) return tell()
        val title = getText(if (enable) R.string.lock_turn_on else R.string.lock_turn_off)
        prompt.ask(title, null, null) { answer ->
            if (answer is Answer.Yes) {
                app.lock.unlock()
                app.prefs.lock = enable
                hideFromRecents()
            }
            tell()
        }
    }

    /** Without a screen lock on the phone there is nothing to ask for: nobody is kept out. */
    private fun isLocked() = app.lock.isLocked && hasScreenLock()

    private fun unlock() {
        unlockAsked = true
        unlocking = true
        prompt.ask(getText(R.string.lock_unlock), null, null) { answer ->
            unlocking = false
            // Closed because the app was left: it asks again on the way back.
            if (!app.isOnScreen) unlockAsked = false
            if (answer !is Answer.Yes) return@ask
            app.lock.unlock()
            showPanels()
        }
    }

    /** With the lock on, the recent apps do not show the page. */
    private fun hideFromRecents() {
        val hidden = app.prefs.lock
        when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> setRecentsScreenshotEnabled(!hidden)
            // It also forbids the screenshots, but nothing else exists.
            hidden -> window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            else -> window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    private fun addPanels() {
        addErrorPanel()
        lockPanel = layoutInflater.inflate(R.layout.view_lock, root, false)
        lockPanel.findViewById<View>(R.id.lock_unlock).setOnClickListener { unlock() }
        root.addView(lockPanel)
    }

    private fun addErrorPanel() {
        errorPanel = layoutInflater.inflate(R.layout.view_error, root, false)
        errorPanel.findViewById<TextView>(R.id.error_message).setText(errorMessage)
        errorPanel.findViewById<View>(R.id.error_retry).setOnClickListener { retry() }
        errorPanel.findViewById<View>(R.id.error_change_server).setOnClickListener { changeServer() }
        root.addView(errorPanel)
    }

    private fun showError(shown: Boolean) {
        errorShown = shown
        showPanels()
    }

    /** A panel takes the place of the page, which is not drawn under it. The lock comes first. */
    private fun showPanels() {
        val locked = isLocked()
        lockPanel.visibility = if (locked) View.VISIBLE else View.GONE
        errorPanel.visibility = if (errorShown && !locked) View.VISIBLE else View.GONE
        container.visibility = if (errorShown || locked) View.INVISIBLE else View.VISIBLE
        showTheme()
    }

    /** The colours of the page; those of the system until it says them and under a panel. */
    private fun showTheme() {
        val page = pageTheme?.takeIf { container.isVisible }
        root.setBackgroundColor(page?.first ?: getColor(R.color.background))
        styleSystemBars(page?.second ?: isNight())
    }

    private companion object {
        const val STATE_ORIGIN = "origin"
        const val STATE_URL = "url"
        const val EXTRA_HANDLED = "io.github.ivanerricis.easysend.HANDLED"
    }
}
