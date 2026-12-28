package io.github.ivanerricis.easysend.web

import android.app.DownloadManager
import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import androidx.core.net.toUri
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import android.webkit.CookieManager
import android.webkit.URLUtil
import io.github.ivanerricis.easysend.R
import io.github.ivanerricis.easysend.ui.toast
import java.io.IOException
import kotlin.concurrent.thread

/** Hands the downloads of the server to the system. */
object Downloads {
    /** A text the page made, written to the Downloads folder. */
    fun saveText(context: Context, name: String, text: String) {
        val main = Handler(Looper.getMainLooper())
        thread(name = "save-text") {
            val saved = write(context.contentResolver, name, text)
            main.post {
                val message = if (saved) context.getString(R.string.save_done, name) else context.getString(R.string.save_failed)
                context.toast(message)
            }
        }
    }

    private fun write(resolver: ContentResolver, name: String, text: String): Boolean {
        var uri: Uri? = null
        return try {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val created = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
            uri = created
            val stream = resolver.openOutputStream(created) ?: throw IOException("No stream")
            stream.use { it.write(text.toByteArray()) }
            resolver.update(created, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            true
        } catch (error: IOException) {
            discard(resolver, uri, error)
        } catch (error: RuntimeException) {
            discard(resolver, uri, error)
        }
    }

    private fun discard(resolver: ContentResolver, uri: Uri?, error: Exception): Boolean {
        // The kind of error only: never the text.
        Log.w("Downloads", "Text not saved: ${error.javaClass.simpleName}")
        if (uri != null) resolver.delete(uri, null, null)
        return false
    }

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
