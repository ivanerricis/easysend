package io.github.ivanerricis.easysend.server

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException

enum class CheckResult { OK, NO_ANSWER, NOT_EASYSEND, CERTIFICATE }

/** Asks `/api/health` whether there is an EasySend server at an origin. */
object ServerCheck {
    private const val MAX_BODY = 64L * 1024
    private val unavailable = setOf(502, 503, 504, 530)

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .followRedirects(false)
            .followSslRedirects(false)
            .connectTimeout(10, TimeUnit.SECONDS)
            .callTimeout(20, TimeUnit.SECONDS)
            .build()
    }

    /** Blocks. */
    fun check(origin: String, userAgent: String): CheckResult = try {
        val request = Request.Builder().url("$origin/api/health").header("User-Agent", userAgent).build()
        client.newCall(request).execute().use { classify(it.code, it.peekBody(MAX_BODY).string()) }
    } catch (_: SSLHandshakeException) {
        CheckResult.CERTIFICATE
    } catch (_: SSLPeerUnverifiedException) {
        CheckResult.CERTIFICATE
    } catch (_: IOException) {
        CheckResult.NO_ANSWER
    } catch (_: IllegalArgumentException) {
        CheckResult.NO_ANSWER
    }

    fun classify(code: Int, body: String): CheckResult {
        if (code in unavailable) return CheckResult.NO_ANSWER
        if (code != 200) return CheckResult.NOT_EASYSEND
        val health = try {
            JSONObject(body)
        } catch (_: JSONException) {
            return CheckResult.NOT_EASYSEND
        }
        val isServer = health.opt("status") == "ok" && health.opt("version") is String
        return if (isServer) CheckResult.OK else CheckResult.NOT_EASYSEND
    }
}
