package io.github.ivanerricis.easysend.engine

import org.json.JSONArray
import org.json.JSONObject

internal class FileState(var file: UploadFile) {
    /** tus upload of this file, once known. */
    var url: String? = null
    var sent = 0L
    /** `FileStatus` of the web app. */
    var status = "queued"
    var uploaded = false
    var needsPick = false

    /** Not saved: time of the last progress event. */
    var lastProgress = -1_000_000L
}

/**
 * One upload in memory. It changes only through [apply], fed with the lines of the log, so that a
 * new process rebuilds the same state. Guarded by the lock of the [Hub].
 */
internal class Session(request: UploadRequest) {
    val origin = request.origin
    val create: JSONObject = request.create
    val request: String? = request.request
    val paths = DraftPaths(request.request)

    /** Authorizes everything about a submission, which has no account. */
    var submissionToken: String? = null
    val chunkSize = if (request.chunkSize > 0) request.chunkSize else 25L * 1024 * 1024
    val files = request.files.map { FileState(it) }
    var transferId: String? = null
    var phase = "creating"
    /** Phase before `error`. */
    var failedPhase = "uploading"
    var error: JSONObject? = null
    var errorIndex: Int? = null
    var result: JSONObject? = null

    /** Stop signal of the last run. */
    var token: RunToken? = null

    /** Uploads of replaced files, to delete from the server. */
    val trash = LinkedHashSet<String>()
    var sentBytes = 0L
        private set
    var totalBytes = request.files.sumOf { it.size }
        private set

    fun setSent(state: FileState, bytes: Long) {
        sentBytes += bytes - state.sent
        state.sent = bytes
    }

    fun apply(entry: JSONObject) {
        val state = files.getOrNull(entry.optInt("i", -1))
        when (entry.optString("t")) {
            "phase" -> phase = entry.optString("p")
            "transfer" -> {
                transferId = entry.optString("id")
                submissionToken = entry.optString("token").ifEmpty { null }
            }
            "url" -> state?.let {
                it.url = if (entry.isNull("url")) null else entry.optString("url")
                setSent(it, 0)
            }
            "offset" -> state?.let { setSent(it, entry.optString("n").toLong()) }
            "sent" -> state?.let {
                it.uploaded = true
                it.needsPick = false
                it.status = "uploaded"
                setSent(it, it.file.size)
            }
            "unsent" -> state?.let {
                it.uploaded = false
                it.url = null
                it.status = "error"
                setSent(it, 0)
            }
            "missing" -> state?.let {
                it.needsPick = true
                it.status = "error"
            }
            "replace" -> state?.let { replace(it, uploadFileFrom(entry.optJSONObject("file")!!)) }
            "trashed" -> trash.remove(entry.optString("url"))
            "error" -> {
                if (phase != "error") failedPhase = phase
                phase = "error"
                error = entry.optJSONObject("error")
                errorIndex = if (entry.isNull("i")) null else entry.optInt("i")
                for (file in files) if (file.status == "uploading") file.status = "queued"
                state?.status = "error"
            }
            "retry" -> {
                phase = "uploading"
                error = null
                errorIndex = null
                for (file in files) {
                    file.needsPick = false
                    if (file.status == "error") file.status = "queued"
                }
            }
            "done" -> {
                phase = "done"
                result = entry.optJSONObject("result")
            }
        }
    }

    private fun replace(state: FileState, file: UploadFile) {
        val old = state.file
        // Only the very same file goes on from its offset: two contents must never be mixed. Seconds,
        // because the picker and the Share menu give the date with a different precision.
        val same = old.name == file.name && old.size == file.size && old.lastModified > 0 &&
            old.lastModified / 1000 == file.lastModified / 1000
        if (!same) {
            state.url?.let { trash.add(it) }
            state.url = null
            setSent(state, 0)
        }
        totalBytes += file.size - old.size
        state.file = file
        state.needsPick = false
    }

    fun filesEvent(): JSONObject {
        val list = JSONArray()
        for (state in files) {
            list.put(
                JSONObject()
                    .put("name", state.file.name)
                    .put("size", state.file.size)
                    .put("path", state.file.path)
                    .put("uploaded", state.uploaded)
                    .put("needsPick", state.needsPick),
            )
        }
        return event("files").put("files", list)
    }

    /** The events that, applied to the initial state of the page, give this upload. */
    fun replay(): List<JSONObject> {
        val events = mutableListOf(filesEvent())
        transferId?.let { events.add(transferEvent(it)) }
        // The page takes the phase of the error from the one before it.
        events.add(
            phaseEvent(
                when (phase) {
                    "error" -> failedPhase
                    "done" -> "finalizing"
                    else -> phase
                },
            ),
        )
        files.forEachIndexed { index, state ->
            val partial = !state.uploaded && state.sent > 0
            if (state.status == "error") {
                events.add(fileStatusEvent(index, "error"))
            } else if (partial) {
                events.add(fileStatusEvent(index, "uploading"))
            }
            if (partial) events.add(progressEvent(index, state.sent, 0.0))
        }
        if (phase == "error") events.add(errorEvent(error, errorIndex))
        if (phase == "done") events.add(doneEvent(result))
        return events
    }
}

internal fun event(type: String): JSONObject = JSONObject().put("type", type)

internal fun phaseEvent(phase: String): JSONObject = event("phase").put("phase", phase)

internal fun transferEvent(id: String): JSONObject = event("transfer").put("transferId", id)

internal fun fileStatusEvent(index: Int, status: String): JSONObject =
    event("fileStatus").put("index", index).put("status", status)

internal fun progressEvent(index: Int, sent: Long, speed: Double): JSONObject =
    event("progress").put("index", index).put("sent", sent).put("speed", speed)

internal fun doneEvent(result: JSONObject?): JSONObject = event("done").put("result", result)

internal fun errorEvent(error: JSONObject?, index: Int?): JSONObject {
    val event = event("error").put("error", error)
    if (index != null) event.put("index", index)
    return event
}
