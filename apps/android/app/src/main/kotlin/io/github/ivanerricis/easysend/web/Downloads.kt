package io.github.ivanerricis.easysend.web

import android.app.DownloadManager
import android.content.Context
import androidx.core.net.toUri
import android.os.Environment
import android.util.Log
import android.webkit.CookieManager
import android.webkit.URLUtil
import io.github.ivanerricis.easysend.R
import io.github.ivanerricis.easysend.ui.toast

/** Hands the downloads of the server to the system. */
object Downloads {
    fun start(context: Context, url: String, userAgent: String, contentDisposition: String?, mimeType: String?) {
        val name = ContentDisposition.fileName(contentDisposition)
            ?: URLUtil.guessFileName(url, contentDisposition, mimeType)
        try {
            val request = DownloadManager.Request(url.toUri())
                .addRequestHeader("User-Agent", userAgent)
                .setTitle(name)
                .setMimeType(mimeType)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            CookieManager.getInstance().getCookie(url)?.let { request.addRequestHeader("Cookie", it) }
            context.getSystemService(DownloadManager::class.java).enqueue(request)
            context.toast(context.getString(R.string.download_started, name))
        } catch (error: RuntimeException) {
            // Refused by the download provider, or turned off by the person.
            Log.w("Downloads", "Download refused", error)
            context.toast(R.string.download_failed)
        }
    }
}
