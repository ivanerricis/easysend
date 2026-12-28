package io.github.ivanerricis.easysend.web

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.WebSettings
import io.github.ivanerricis.easysend.App
import io.github.ivanerricis.easysend.R
import io.github.ivanerricis.easysend.ui.toast
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.Executors

/**
 * Public downloads: a HEAD, which the server does not count, gives the name and tells whether the
 * file can be had; then the system does the one GET. [onRefused] is called when it cannot.
 */
class CheckedDownloads(private val app: App, private val onRefused: () -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val checker = Executors.newSingleThreadExecutor()

    /** When each address was last asked for. Main thread only. */
    private val recent = mutableMapOf<String, Long>()

    /** From any thread. */
    fun request(url: String) {
        main.post {
            val now = SystemClock.elapsedRealtime()
            recent.values.removeAll { now - it >= REPEAT_MS }
            if (checker.isShutdown || url in recent) return@post
            recent[url] = now
            val userAgent = WebSettings.getDefaultUserAgent(app)
            checker.execute { check(url, userAgent) }
        }
    }

    fun close() = checker.shutdown()

    private fun check(url: String, userAgent: String) {
        try {
            app.uploads.client.newCall(Request.Builder().url(url).head().build()).execute().use { response ->
                if (response.isSuccessful) {
                    val disposition = response.header("Content-Disposition")
                    val type = response.header("Content-Type")?.substringBefore(';')
                    main.post { Downloads.start(app, url, userAgent, disposition, type) }
                } else {
                    main.post {
                        app.toast(R.string.download_failed)
                        onRefused()
                    }
                }
            }
        } catch (_: IOException) {
            main.post { app.toast(R.string.download_failed) }
        } catch (_: IllegalArgumentException) {
            main.post { app.toast(R.string.download_failed) }
        }
    }

    private companion object {
        const val REPEAT_MS = 1_500L
    }
}
