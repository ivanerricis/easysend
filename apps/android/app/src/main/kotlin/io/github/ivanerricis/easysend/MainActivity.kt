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
import io.github.ivanerricis.easysend.web.CheckedDownloads
import io.github.ivanerricis.easysend.web.ChromeClient
import io.github.ivanerricis.easysend.web.Downloads
import io.github.ivanerricis.easysend.web.FileChooser
import io.github.ivanerricis.easysend.web.PageClient
import io.github.ivanerricis.easysend.web.PageEvents
import io.github.ivanerricis.easysend.web.PagePolicy
import io.github.ivanerricis.easysend.web.Target
import org.json.JSONArray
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

    private var web: WebView? = null
    private var origin: String? = null
    private var lastUrl: String? = null

    /** Address of a link to open, until the server is known. */
    private var pendingLink: String? = null
    private var errorMessage = R.string.error_unreachable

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
        addErrorPanel()
        padForSystemBars(root)
        showTheme()
        bridge = Bridge(app, this)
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
        val visibility = errorPanel.visibility
        root.removeView(errorPanel)
        addErrorPanel()
        errorPanel.visibility = visibility
        showTheme()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handle(intent)
    }

    override fun onStart() {
        super.onStart()
        app.isOnScreen = true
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
    }

    override fun onPause() {
        // The WebView writes cookies late: a killed process would lose the session.
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onStop() {
        app.isOnScreen = false
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web?.saveState(outState)
        outState.putString(STATE_ORIGIN, origin)
        outState.putString(STATE_URL, lastUrl)
    }

    override fun onDestroy() {
        chooser.cancel()
        picker.close()
        downloads.close()
        reader.shutdown()
        destroyWebView()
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
        val url = pendingLink ?: return
        val server = origin ?: return
        pendingLink = null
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

    private fun addErrorPanel() {
        errorPanel = layoutInflater.inflate(R.layout.view_error, root, false)
        errorPanel.findViewById<TextView>(R.id.error_message).setText(errorMessage)
        errorPanel.findViewById<View>(R.id.error_retry).setOnClickListener { retry() }
        errorPanel.findViewById<View>(R.id.error_change_server).setOnClickListener { changeServer() }
        root.addView(errorPanel)
    }

    /** The panel takes the place of the page, which is not drawn under it. */
    private fun showError(shown: Boolean) {
        errorPanel.visibility = if (shown) View.VISIBLE else View.GONE
        container.visibility = if (shown) View.INVISIBLE else View.VISIBLE
        showTheme()
    }

    /** The colours of the page; those of the system until it says them and under the error panel. */
    private fun showTheme() {
        val page = pageTheme?.takeIf { errorPanel.visibility != View.VISIBLE }
        root.setBackgroundColor(page?.first ?: getColor(R.color.background))
        styleSystemBars(page?.second ?: isNight())
    }

    private companion object {
        const val STATE_ORIGIN = "origin"
        const val STATE_URL = "url"
        const val EXTRA_HANDLED = "io.github.ivanerricis.easysend.HANDLED"
    }
}
