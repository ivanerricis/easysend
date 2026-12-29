package io.github.ivanerricis.easysend.engine

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** An answer of the server that is an error, with the fields of `AppError`. */
internal class ApiException(
    val status: Int,
    val code: String,
    message: String,
    val requestId: String? = null,
    val details: JSONObject? = null,
) : Exception(message) {
    fun toJson(): JSONObject {
        val json = JSONObject().put("status", status).put("code", code).put("message", message)
        if (requestId != null) json.put("requestId", requestId)
        if (details != null) json.put("details", details)
        return json
    }
}

/** No answer from the server (or from the proxy in front of it): worth trying again for ever. */
internal class NoAnswer(cause: Throwable? = null) : IOException("No answer from the server", cause)

internal class Answer(
    val status: Int,
    private val headers: okhttp3.Headers,
    val text: String,
) {
    val ok: Boolean get() = status in 200..299

    fun header(name: String): String? = headers[name]

    fun json(): JSONObject = try {
        JSONObject(text)
    } catch (e: Exception) {
        throw ApiException(status, "INTERNAL_ERROR", "Response is not valid JSON")
    }

    fun error(): ApiException {
        val body = try {
            JSONObject(text).optJSONObject("error")
        } catch (e: Exception) {
            null
        }
        if (body != null && !body.isNull("code")) {
            return ApiException(
                status,
                body.optString("code"),
                body.optString("message"),
                if (body.isNull("requestId")) null else body.optString("requestId"),
                body.optJSONObject("details"),
            )
        }
        val code = when (status) {
            401 -> "UNAUTHENTICATED"
            413 -> "PAYLOAD_TOO_LARGE"
            429 -> "RATE_LIMITED"
            507 -> "INSUFFICIENT_DISK_SPACE"
            else -> "INTERNAL_ERROR"
        }
        return ApiException(status, code, "Unexpected response ($status)")
    }
}

/** A body sent once: OkHttp must not send it again on its own. */
internal class OneShotBody(
    private val type: MediaType?,
    private val length: Long,
    private val write: (BufferedSink) -> Unit,
) : RequestBody() {
    override fun contentType(): MediaType? = type
    override fun contentLength(): Long = length
    override fun isOneShot(): Boolean = true
    override fun writeTo(sink: BufferedSink) = write(sink)
}

internal val JSON_TYPE = "application/json".toMediaType()

/** Requests to one server: CSRF token, `Retry-After` and the difference between "no" and silence. */
internal class ServerApi(
    client: OkHttpClient,
    origin: String,
    private val timing: Timing,
    /** Called at every answer of the server. */
    private val answered: () -> Unit,
) {
    private val client = client.newBuilder().followRedirects(false).followSslRedirects(false).build()
    private val base by lazy { origin.toHttpUrl() }

    /** `X-Submission-Token` of every request, for a submission. */
    @Volatile
    var submissionToken: String? = null

    /** One request for the token at a time, shared by the lanes. Guards [csrf]. */
    private val csrfLock = ReentrantLock()

    @Volatile
    private var csrf: String? = null

    /** Unless another lane already has a newer one. */
    private fun drop(rejected: String?) = csrfLock.withLock {
        if (csrf == rejected) csrf = null
    }

    fun url(path: String): HttpUrl = base.resolve(path)!!

    /** The URL of an upload from a `Location`, only when it stays on the server. */
    fun uploadUrl(location: String?): String {
        val url = location?.let { url("/api/uploads").resolve(it) }
        if (url == null || url.scheme != base.scheme || url.host != base.host || url.port != base.port ||
            !url.encodedPath.startsWith("/api/uploads/")
        ) {
            throw ApiException(201, "INTERNAL_ERROR", "The server answered with a wrong upload address")
        }
        return url.toString()
    }

    fun send(
        token: RunToken,
        method: String,
        url: HttpUrl,
        headers: Map<String, String> = emptyMap(),
        keep: Keep = Keep.NOTHING,
        body: (() -> RequestBody)? = null,
    ): Answer {
        var refreshed = false
        var limited = 0
        while (true) {
            val csrfToken = if (method == "GET") null else csrfToken(token)
            val request = Request.Builder().url(url).header("Accept", "application/json")
            headers.forEach { (name, value) -> request.header(name, value) }
            if (csrfToken != null) request.header("X-CSRF-Token", csrfToken)
            submissionToken?.let { request.header("X-Submission-Token", it) }
            request.method(method, body?.invoke())
            val answer = execute(token, request.build(), keep)
            if (answer.status == 401) drop(csrfToken)
            if (answer.status == 403 && csrfToken != null && !refreshed &&
                (method == "HEAD" || answer.error().code == "CSRF_INVALID")
            ) {
                drop(csrfToken)
                refreshed = true
                continue
            }
            val retryAfter = answer.header("Retry-After")?.toLongOrNull()
            if (answer.status == 429 && retryAfter != null && retryAfter * 1000 <= timing.maxRetryAfter &&
                limited < MAX_LIMITED
            ) {
                limited += 1
                token.sleep(maxOf(retryAfter * 1000, 1))
                continue
            }
            return answer
        }
    }

    private fun csrfToken(token: RunToken): String = csrfLock.withLock {
        csrf?.let { return it }
        val answer = send(token, "GET", url("/api/auth/csrf"))
        if (!answer.ok) throw answer.error()
        val value = answer.json().optString("csrfToken")
        if (value.isEmpty()) throw ApiException(answer.status, "INTERNAL_ERROR", "Missing CSRF token")
        csrf = value
        value
    }

    private fun execute(token: RunToken, request: Request, keep: Keep): Answer {
        val call = client.newCall(request)
        val answer = try {
            token.track(call, keep) {
                call.execute().use { Answer(it.code, it.headers, it.body.string()) }
            }
        } catch (e: IOException) {
            // A cancelled call fails like a broken network.
            if (call.isCanceled()) throw Stopped()
            throw NoAnswer(e)
        }
        if (answer.status in 502..504) throw NoAnswer()
        answered()
        return answer
    }

    private companion object {
        const val MAX_LIMITED = 5
    }
}
