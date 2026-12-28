package io.github.ivanerricis.easysend.web

import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream

/** What the activity wants to know about the page. */
interface PageEvents {
    fun openOutside(url: Uri)

    /** A public download the WebView was stopped from asking for. Called on a background thread. */
    fun downloadRequested(url: String)

    fun pageStarted()

    fun pageFinished(failed: Boolean)

    fun pageFailed(certificate: Boolean)

    fun historyChanged(url: String)

    fun renderGone()

    fun chooseFiles(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams)
}

class PageClient(private val origin: String, private val events: PageEvents) : WebViewClient() {
    // The callbacks of a failed load come in no fixed order, and may be repeated: the failure is
    // forgotten only when a load starts after one has ended.
    private var failed = false
    private var certificate = false
    private var finished = true

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (!request.isForMainFrame) return false
        return when (PagePolicy.target(request.url.toString(), origin)) {
            Target.INSIDE -> false
            Target.OUTSIDE -> {
                events.openOutside(request.url)
                true
            }
            Target.REFUSE -> true
        }
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url.toString()
        val ranged = request.requestHeaders.keys.any { it.equals("Range", ignoreCase = true) }
        if (request.method != "GET" || ranged || !PagePolicy.isDownload(url, origin)) return null
        events.downloadRequested(url)
        // "No content" leaves the page where it is.
        val nothing = ByteArrayInputStream(ByteArray(0))
        return WebResourceResponse("text/plain", "utf-8", 204, "No Content", emptyMap(), nothing)
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
        if (finished) {
            failed = false
            certificate = false
        }
        finished = false
        events.pageStarted()
    }

    override fun onPageFinished(view: WebView, url: String) {
        finished = true
        events.pageFinished(failed)
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame) fail(certificate = false)
    }

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
        // The proxy or Cloudflare answer for a server that is not there.
        if (request.isForMainFrame && errorResponse.statusCode in UNAVAILABLE) fail(certificate = false)
    }

    override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
        handler.cancel()
        if (PagePolicy.originOf(error.url) == origin) fail(certificate = true)
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) = events.historyChanged(url)

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        events.renderGone()
        return true
    }

    private fun fail(certificate: Boolean) {
        finished = false
        failed = true
        // What follows a certificate error must not hide what was wrong.
        if (this.certificate && !certificate) return
        this.certificate = certificate
        events.pageFailed(certificate)
    }

    private companion object {
        val UNAVAILABLE = setOf(502, 503, 504, 530)
    }
}

class ChromeClient(private val events: PageEvents) : WebChromeClient() {
    override fun onShowFileChooser(
        webView: WebView,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: FileChooserParams,
    ): Boolean {
        events.chooseFiles(filePathCallback, fileChooserParams)
        return true
    }
}
