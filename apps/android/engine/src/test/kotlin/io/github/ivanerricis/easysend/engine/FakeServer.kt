package io.github.ivanerricis.easysend.engine

import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.Base64

internal class FakeUpload(
    val id: String,
    val name: String,
    val path: String,
    val size: Long,
    var status: String = "in_progress",
) {
    val data = ByteArrayOutputStream()
}

internal class FakeTransfer(val id: String) {
    var status = "uploading"
    val uploads = LinkedHashMap<String, FakeUpload>()
    val files = mutableListOf<FakeUpload>()
}

/** Transfers and tus in memory, with the behaviour of the real server and injected failures. */
internal class FakeServer : Dispatcher() {
    val transfers = LinkedHashMap<String, FakeTransfer>()
    val log = mutableListOf<String>()
    var csrf = "token-1"
    var loggedIn = true

    /** Token of the upload request served, and the code it answers when it is closed. */
    val request = "req-1"
    var requestClosed: String? = null

    /** Reads of the draft an upload stays `processing` for. */
    var processingPolls = 0
    private val polls = HashMap<String, Int>()

    /** Ids of files whose encryption fails, once each. */
    val failEncryption = mutableSetOf<String>()
    private var next = 0

    /** The first that answers wins; the request is otherwise served normally. */
    val hooks = mutableListOf<(RecordedRequest) -> MockResponse?>()

    fun requests(prefix: String): List<String> = synchronized(this) { log.filter { it.startsWith(prefix) } }

    val transfer: FakeTransfer get() = synchronized(this) { transfers.values.single() }

    override fun dispatch(request: RecordedRequest): MockResponse {
        synchronized(this) { log.add("${request.method} ${request.url.encodedPath}") }
        for (hook in synchronized(this) { hooks.toList() }) hook(request)?.let { return it }
        return serve(request)
    }

    fun answer(code: Int, body: String = "", vararg headers: Pair<String, String>): MockResponse {
        val builder = MockResponse.Builder().code(code).body(body)
        headers.forEach { builder.addHeader(it.first, it.second) }
        return builder.build()
    }

    fun error(code: Int, name: String, vararg headers: Pair<String, String>): MockResponse =
        answer(code, """{"error":{"code":"$name","message":"$name","requestId":"r"}}""", *headers)

    /** The connection drops instead of the answer. */
    fun drop(): MockResponse = MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build()

    fun serve(request: RecordedRequest): MockResponse = synchronized(this) {
        val path = request.url.encodedPath
        val method = request.method
        if (request.headers["Origin"] != null) return error(403, "CSRF_INVALID")
        if (path == "/api/auth/csrf") return answer(200, """{"csrfToken":"$csrf"}""")
        val submission = request.headers["X-Submission-Token"]
        if (!loggedIn && submission == null && !path.startsWith("/api/r/")) return error(401, "UNAUTHENTICATED")
        if (method != "GET" && request.headers["X-CSRF-Token"] != csrf) return error(403, "CSRF_INVALID")
        val parts = path.removePrefix("/api/").split("/")
        when {
            parts[0] == "r" -> submission(method, parts, submission)
            // As the real server: a token is good for its own draft only.
            submission != null && parts[0] == "uploads" && submission !in transfers.keys.map { "sub-$it" } ->
                error(404, "TRANSFER_NOT_FOUND")
            submission != null && parts[0] == "uploads" && requestClosed != null -> error(410, requestClosed!!)
            submission == null && parts[0] == "uploads" && !loggedIn -> error(401, "UNAUTHENTICATED")
            parts[0] == "transfers" && parts.size == 1 && method == "POST" -> {
                val transfer = FakeTransfer("t${++next}")
                transfers[transfer.id] = transfer
                answer(201, """{"id":"${transfer.id}"}""")
            }
            parts[0] == "transfers" -> draft(method, parts)
            parts[0] == "uploads" && parts.size == 1 && method == "POST" -> createUpload(request)
            parts[0] == "uploads" -> upload(method, parts[1], request)
            else -> error(404, "NOT_FOUND")
        }
    }

    private fun submission(method: String, parts: List<String>, token: String?): MockResponse {
        if (parts[1] != request) return error(404, "REQUEST_NOT_FOUND")
        if (parts.size == 3) {
            requestClosed?.let { return error(410, it) }
            val transfer = FakeTransfer("t${++next}")
            transfers[transfer.id] = transfer
            val body = JSONObject().put("transferId", transfer.id).put("submissionToken", "sub-${transfer.id}")
            return answer(201, body.toString())
        }
        val id = parts[3]
        val transfer = transfers[id]
        if (transfer == null || token != "sub-$id") return error(404, "TRANSFER_NOT_FOUND")
        if (parts.size == 4) return draft(method, listOf("transfers", id))
        requestClosed?.let { return error(410, it) }
        if (transfer.status != "uploading") return error(409, "TRANSFER_NOT_UPLOADABLE")
        val answer = draft(method, listOf("transfers", id, "finalize"))
        if (transfer.status != "active") return answer
        val result = JSONObject().put("transferId", id).put("fileCount", transfer.files.size)
            .put("totalBytes", transfer.files.sumOf { it.size })
        return answer(200, result.toString())
    }

    private fun draft(method: String, parts: List<String>): MockResponse {
        val transfer = transfers[parts[1]] ?: return error(404, "TRANSFER_NOT_FOUND")
        if (parts.size == 3) {
            if (transfer.status == "uploading") {
                if (transfer.uploads.values.any { it.status == "in_progress" || it.status == "processing" }) {
                    return error(409, "UPLOAD_INCOMPLETE")
                }
                if (transfer.uploads.values.any { it.status == "aborted" }) return error(409, "UPLOAD_FAILED")
                transfer.status = "active"
            }
            return answer(200, detail(transfer).toString())
        }
        if (method == "DELETE") {
            transfers.remove(transfer.id)
            return answer(204)
        }
        val body = detail(transfer).toString()
        for (upload in transfer.uploads.values.filter { it.status == "processing" }) {
            val seen = polls.merge(upload.id, 1, Int::plus)!!
            if (seen >= processingPolls) encrypt(transfer, upload)
        }
        return answer(200, body)
    }

    private fun encrypt(transfer: FakeTransfer, upload: FakeUpload) {
        if (failEncryption.remove(upload.name)) {
            upload.status = "aborted"
        } else {
            upload.status = "completed"
            transfer.files.add(upload)
        }
    }

    private fun detail(transfer: FakeTransfer): JSONObject {
        val uploads = JSONArray()
        for (u in transfer.uploads.values.filter { it.status != "completed" }) {
            uploads.put(
                JSONObject().put("id", u.id).put("fileName", u.name).put("path", u.path)
                    .put("totalSize", u.size).put("status", u.status),
            )
        }
        val files = JSONArray()
        for (f in transfer.files) {
            files.put(JSONObject().put("name", f.name).put("path", f.path).put("sizeBytes", f.size))
        }
        return JSONObject().put("id", transfer.id).put("status", transfer.status)
            .put("uploads", uploads).put("files", files)
    }

    private fun createUpload(request: RecordedRequest): MockResponse {
        val size = request.headers["Upload-Length"]!!.toLong()
        val metadata = request.headers["Upload-Metadata"]!!.split(",").associate {
            val (key, value) = it.split(" ") + ""
            key to String(Base64.getDecoder().decode(value))
        }
        val transfer = transfers[metadata["transferId"]] ?: return error(404, "TRANSFER_NOT_FOUND")
        // The server cleans names.
        val name = metadata.getValue("filename").replace(':', '_')
        val folder = metadata["relativePath"].orEmpty()
        transfer.uploads.values.removeIf {
            it.status == "aborted" && it.name == name && it.path == folder && it.size == size
        }
        val upload = FakeUpload("u${++next}", name, folder, size)
        transfer.uploads[upload.id] = upload
        if (size == 0L) finished(transfer, upload)
        return answer(201, "", "Location" to "/api/uploads/${upload.id}")
    }

    private fun finished(transfer: FakeTransfer, upload: FakeUpload) {
        upload.status = "processing"
        if (processingPolls == 0) encrypt(transfer, upload)
    }

    private fun upload(method: String, id: String, request: RecordedRequest): MockResponse {
        val transfer = transfers.values.firstOrNull { id in it.uploads }
        val upload = transfer?.uploads?.get(id)
        if (upload == null || upload.status == "aborted") return error(404, "NOT_FOUND")
        val done = upload.status != "in_progress"
        return when (method) {
            "HEAD" -> answer(
                200,
                "",
                "Upload-Offset" to (if (done) upload.size else upload.data.size().toLong()).toString(),
            )
            "DELETE" -> if (done) {
                error(409, "CONFLICT")
            } else {
                transfer.uploads.remove(id)
                answer(204)
            }
            "PATCH" -> {
                if (done) return error(409, "CONFLICT")
                if (request.headers["Upload-Offset"]!!.toLong() != upload.data.size().toLong()) {
                    return error(409, "CONFLICT")
                }
                request.body?.let { upload.data.write(it.toByteArray()) }
                val offset = upload.data.size().toLong()
                if (offset == upload.size) finished(transfer, upload)
                answer(204, "", "Upload-Offset" to offset.toString())
            }
            else -> error(404, "NOT_FOUND")
        }
    }
}
