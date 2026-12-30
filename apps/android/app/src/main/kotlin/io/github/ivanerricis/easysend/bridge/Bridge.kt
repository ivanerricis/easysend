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
import io.github.ivanerricis.easysend.auth.PasskeyAnswer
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

    fun createPasskey(options: JSONObject, origin: String, onAnswer: (PasskeyAnswer) -> Unit)

    fun getPasskey(options: JSONObject, origin: String, onAnswer: (PasskeyAnswer) -> Unit)

    fun forgetPasskey(credentialId: String, origin: String)

    /** [onState] is called more than once, with the codes of PROTOCOL.md. */
    fun update(onState: (String) -> Unit)

    /** Null only asks. [onState] tells whether the phone can lock the app and whether it does. */
    fun lock(enable: Boolean?, onState: (available: Boolean, enabled: Boolean) -> Unit)
}

/** The messages of PROTOCOL.md. Everything here runs on the main thread. */
class Bridge(private val app: App, private val host: BridgeHost) {
    private val main = Handler(Looper.getMainLooper())
    private val uploads get() = app.uploads

    /** Grows when the page is replaced: answers for an old one are dropped. */
    private var page = 0

    /** The page that wants to know about the Wi-Fi. */
    private var wifiListener: JavaScriptReplyProxy? = null
    private val onWifi: () -> Unit = { wifiListener?.let(::sendWifi) }

    /** Set between `hello` and `bye`. */
    private var listener: JavaScriptReplyProxy? = null
    private var origin = ""

    /** The upload request of the page, or null for the send page. There is one upload for both. */
    private var scope: String? = null

    /** The upload that exists is of the other page: this one only waits for it to be over. */
    private var busy = false

    /** Before the first load. Without the feature the pages work as in a browser. */
    fun attach(webView: WebView, serverOrigin: String) {
        origin = serverOrigin
        app.wifi.addListener(onWifi)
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
        wifiListener = null
        detach()
    }

    /** Hands the files of the Share menu to the send page, if it is waiting and nothing is going on. */
    fun flushShares() {
        val reply = listener ?: return
        if (scope != null || busy) return
        val status = uploads.manager.status()
        if (status?.phase == "done" && status.request == null) return sendState(reply)
        if (status != null && status.phase != "done") return
        val files = app.shares.take()
        if (files.isNotEmpty()) reply.send(message("shared").put("files", app.files.add(files)))
    }

    private fun handle(message: PageMessage, reply: JavaScriptReplyProxy) {
        when (message) {
            is PageMessage.Hello -> hello(message.user, reply)
            is PageMessage.HelloRequest -> {
                scope = message.request
                sendState(reply)
            }
            PageMessage.Bye -> {
                detach()
                // As in the browser: once seen, a result is gone with the page.
                own { forgetDone() }
            }
            is PageMessage.Pick -> pick(message, reply)
            is PageMessage.Start -> start(message)
            PageMessage.Pause -> own {
                pause()
                main.post(uploads::showWaiting)
            }
            PageMessage.Resume -> own { if (resume()) uploads.start() }
            is PageMessage.Retry -> retry(message)
            PageMessage.Cancel -> forget { cancel() }
            PageMessage.Dismiss -> forget { dismiss() }
            PageMessage.Logout -> {
                app.shares.clear()
                app.files.clear()
                uploads.command { if (clearTransfer()) uploads.notifications.cancelAll() }
            }
            is PageMessage.Share -> if (PagePolicy.isWebUrl(message.url)) host.share(message.url, message.title)
            is PageMessage.Theme -> host.applyTheme(message.background, message.dark)
            PageMessage.ChangeServer -> host.changeServer()
            is PageMessage.SaveText -> host.saveText(message.name, message.text)
            is PageMessage.PasskeyCreate -> host.createPasskey(message.options, origin, answer(message.request, reply))
            is PageMessage.PasskeyGet -> host.getPasskey(message.options, origin, answer(message.request, reply))
            is PageMessage.PasskeyForget -> host.forgetPasskey(message.credentialId, origin)
            is PageMessage.Wifi -> {
                wifiListener = reply
                val changed = message.enable != null && message.enable != app.wifi.isEnabled
                if (changed) {
                    // Tells the page too.
                    app.wifi.isEnabled = message.enable == true
                    uploads.wifiChanged()
                } else {
                    sendWifi(reply)
                }
            }
            PageMessage.Update -> {
                val current = page
                host.update { state -> if (current == page) reply.send(message("update").put("state", state)) }
            }
            is PageMessage.Lock -> {
                val current = page
                host.lock(message.enable) { available, enabled ->
                    if (current == page) reply.send(message("lock").put("available", available).put("enabled", enabled))
                }
            }
        }
    }

    /** A command of the page about its own upload, never about the one of the other page. */
    private fun own(block: UploadManager.() -> Unit) {
        val scope = scope
        uploads.command {
            val status = status()
            if (status == null || status.request == scope) block()
        }
    }

    /** Forgets the upload of the account; one for an upload request belongs to nobody. False when there is one. */
    private fun UploadManager.clearTransfer(): Boolean {
        if (status()?.request != null) return false
        clear()
        uploads.forgetIfGone()
        return true
    }

    private fun hello(user: String, reply: JavaScriptReplyProxy) {
        scope = null
        // Someone else signed in after the session ended: the upload is not theirs to see.
        if (app.prefs.user != user) {
            uploads.command { clearTransfer() }
            app.prefs.user = user
        }
        sendState(reply)
    }

    private fun sendState(reply: JavaScriptReplyProxy) {
        val current = page
        val scope = scope
        // After the commands already queued, so that the state includes them.
        uploads.command {
            // New files to send: the last result makes room for them.
            if (scope == null && !app.shares.isEmpty() && status()?.request == null) forgetDone()
            main.post {
                if (current != page) return@post
                listener = reply
                val status = uploads.manager.status()
                val other = status != null && status.request != scope
                // A finished upload of the other page makes room for a new one.
                busy = other && status.phase != "done"
                // Before `setSink`: `events` drops the sink and keeps what happens until the next one.
                val events = if (other) JSONArray() else uploads.manager.events()
                // Events are posted: those emitted from now on arrive after `state`.
                uploads.manager.setSink { event -> main.post { if (current == page) deliver(event) } }
                // Over just before the sink was there: nothing else would tell.
                if (busy && uploads.manager.status().let { it == null || it.phase == "done" }) return@post sendState(reply)
                val free = scope == null && !busy && (other || uploads.manager.status() == null)
                val shared = if (free) app.shares.take() else emptyList()
                val state = message("state").put("v", 1).put("events", events).put("shared", app.files.add(shared))
                if (busy) state.put("busy", JSONObject().put("request", status?.request ?: JSONObject.NULL))
                reply.send(state)
            }
        }
    }

    private fun deliver(event: JSONObject) {
        val reply = listener ?: return
        if (!busy) return reply.send(message("event").put("event", event))
        val type = event.optString("type")
        if (type == "done" || type == "reset") sendState(reply)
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

    private fun sendWifi(reply: JavaScriptReplyProxy) =
        reply.send(message("wifi").put("enabled", app.wifi.isEnabled).put("waiting", app.wifi.isClosed))

    /** The activity is gone. */
    fun close() {
        pageGone()
        app.wifi.removeListener(onWifi)
    }

    private fun answer(request: String, reply: JavaScriptReplyProxy): (PasskeyAnswer) -> Unit {
        val current = page
        return { answer ->
            val message = message("passkey").put("request", request)
            when (answer) {
                is PasskeyAnswer.Credential -> message.put("credential", answer.json)
                is PasskeyAnswer.Failed -> message.put("error", answer.failure.code)
            }
            if (current == page) reply.send(message)
        }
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
        if (message.request != scope || busy) return
        val files = app.files.resolve(message.files) ?: return unknownFiles()
        val request = UploadRequest(origin, message.create, files, message.chunkSize, message.request)
        uploads.command {
            if (status()?.request != request.request) forgetDone()
            if (create(request)) {
                uploads.start()
                main.post { host.uploadStarted() }
            }
        }
    }

    private fun retry(message: PageMessage.Retry) {
        val files = app.files.resolve(message.files) ?: return unknownFiles()
        own { if (retry(files)) uploads.start() }
    }

    private fun forget(stop: UploadManager.() -> Unit) {
        own {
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
