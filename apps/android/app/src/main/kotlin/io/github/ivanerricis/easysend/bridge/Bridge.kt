package io.github.ivanerricis.easysend.bridge

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.github.ivanerricis.easysend.App
import io.github.ivanerricis.easysend.BuildConfig
import io.github.ivanerricis.easysend.engine.UploadManager
import io.github.ivanerricis.easysend.engine.UploadRequest
import io.github.ivanerricis.easysend.web.PagePolicy
import org.json.JSONArray
import org.json.JSONObject

/** What the page can ask that only the activity can do. */
interface BridgeHost {
    fun pick(folder: Boolean, onPicked: (files: JSONArray, unreadable: List<String>) -> Unit)

    fun share(url: String, title: String?)

    fun applyTheme(background: Int, dark: Boolean)

    fun changeServer()

    fun uploadStarted()

    fun saveText(name: String, text: String)
}

/** The messages of PROTOCOL.md. Everything here runs on the main thread. */
class Bridge(private val app: App, private val host: BridgeHost) {
    private val main = Handler(Looper.getMainLooper())
    private val uploads get() = app.uploads

    /** Grows when the page is replaced: answers for an old one are dropped. */
    private var page = 0

    /** Set between `hello` and `bye`. */
    private var listener: JavaScriptReplyProxy? = null
    private var origin = ""

    /** Before the first load. Without the feature the pages work as in a browser. */
    fun attach(webView: WebView, serverOrigin: String) {
        origin = serverOrigin
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(webView, "easysendApp", setOf(serverOrigin)) {
                _: WebView, message: WebMessageCompat, source: Uri, isMainFrame: Boolean, reply: JavaScriptReplyProxy ->
            if (isMainFrame && PagePolicy.originOf(source.toString()) == origin) {
                val parsed = message.data?.let(PageMessage::parse)
                if (parsed != null) handle(parsed, reply)
            }
        }
    }

    /** The page is replaced or gone. */
    fun pageGone() {
        page++
        detach()
    }

    /** Hands the files of the Share menu to the send page, if it is waiting and nothing is going on. */
    fun flushShares() {
        val reply = listener ?: return
        val status = uploads.manager.status()
        if (status?.phase == "done") return sendState(reply)
        if (status != null) return
        val files = app.shares.take()
        if (files.isNotEmpty()) reply.send(message("shared").put("files", app.files.add(files)))
    }

    private fun handle(message: PageMessage, reply: JavaScriptReplyProxy) {
        when (message) {
            is PageMessage.Hello -> hello(message.user, reply)
            PageMessage.Bye -> {
                detach()
                // As in the browser: once seen, a result is gone with the page.
                uploads.command { forgetDone() }
            }
            is PageMessage.Pick -> pick(message, reply)
            is PageMessage.Start -> start(message)
            PageMessage.Pause -> uploads.command { pause() }
            PageMessage.Resume -> uploads.command { if (resume()) uploads.start() }
            is PageMessage.Retry -> retry(message)
            PageMessage.Cancel -> forget { cancel() }
            PageMessage.Dismiss -> forget { dismiss() }
            PageMessage.Logout -> {
                app.shares.clear()
                app.files.clear()
                uploads.command {
                    clear()
                    uploads.forgetIfGone()
                    uploads.notifications.cancelAll()
                }
            }
            is PageMessage.Share -> if (PagePolicy.isWebUrl(message.url)) host.share(message.url, message.title)
            is PageMessage.Theme -> host.applyTheme(message.background, message.dark)
            PageMessage.ChangeServer -> host.changeServer()
            is PageMessage.SaveText -> host.saveText(message.name, message.text)
        }
    }

    private fun hello(user: String, reply: JavaScriptReplyProxy) {
        // Someone else signed in after the session ended: the upload is not theirs to see.
        if (app.prefs.user != user) {
            uploads.command {
                clear()
                uploads.forgetIfGone()
            }
            app.prefs.user = user
        }
        sendState(reply)
    }

    private fun sendState(reply: JavaScriptReplyProxy) {
        val current = page
        // After the commands already queued, so that the state includes them.
        uploads.command {
            // New files to send: the last result makes room for them.
            if (!app.shares.isEmpty()) forgetDone()
            main.post {
                if (current != page) return@post
                listener = reply
                // Before `setSink`: `events` drops the sink and keeps what happens until the next one.
                val events = uploads.manager.events()
                // Events are posted: those emitted from now on arrive after `state`.
                uploads.manager.setSink { event ->
                    main.post {
                        if (current == page) listener?.send(message("event").put("event", event))
                    }
                }
                val shared = if (uploads.manager.status() == null) app.shares.take() else emptyList()
                reply.send(message("state").put("v", 1).put("events", events).put("shared", app.files.add(shared)))
            }
        }
    }

    private fun UploadManager.forgetDone() {
        if (status()?.phase != "done") return
        dismiss()
        uploads.forgetIfGone()
    }

    private fun detach() {
        if (listener == null) return
        listener = null
        uploads.manager.setSink(null)
    }

    private fun pick(message: PageMessage.Pick, reply: JavaScriptReplyProxy) {
        val current = page
        host.pick(message.folder) { files, unreadable ->
            if (current != page) return@pick
            reply.send(
                message("picked")
                    .put("request", message.request)
                    .put("files", files)
                    .put("unreadable", JSONArray(unreadable)),
            )
        }
    }

    private fun start(message: PageMessage.Start) {
        val files = app.files.resolve(message.files) ?: return unknownFiles()
        val request = UploadRequest(origin, message.create, files, message.chunkSize)
        uploads.command {
            if (create(request)) {
                uploads.start()
                main.post { host.uploadStarted() }
            }
        }
    }

    private fun retry(message: PageMessage.Retry) {
        val files = app.files.resolve(message.files) ?: return unknownFiles()
        uploads.command { if (retry(files)) uploads.start() }
    }

    private fun forget(stop: UploadManager.() -> Unit) {
        uploads.command {
            stop()
            uploads.forgetIfGone()
            main.post(::flushShares)
        }
    }

    private fun unknownFiles() {
        if (BuildConfig.DEBUG) Log.d("Bridge", "Unknown file ids")
    }

    private fun message(type: String) = JSONObject().put("type", type)

    private fun JavaScriptReplyProxy.send(message: JSONObject) {
        // A reply proxy only exists with the listener, but the call needs its own check.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) postMessage(message.toString())
    }
}
