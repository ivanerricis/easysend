package io.github.ivanerricis.easysend.engine

import org.json.JSONObject
import java.io.IOException
import java.io.InputStream

/** A file of an upload. [uri] is where the app reads it: it never leaves the phone. */
data class UploadFile(
    val uri: String,
    val name: String,
    val size: Long,
    val type: String,
    val lastModified: Long,
    /** Folder inside the transfer, "" for the root. */
    val path: String,
)

/** What starts an upload. */
data class UploadRequest(
    /** `https://host[:port]`, without a final slash. */
    val origin: String,
    /** Body of `POST /api/transfers`, or of the submission, sent as it is. */
    val create: JSONObject,
    val files: List<UploadFile>,
    val chunkSize: Long,
    /** Token of the upload request (`/r/<token>`) the files are for; null for a transfer of the account. */
    val request: String? = null,
)

/** The calls about the draft of an upload: a transfer, or a submission to an upload request. */
internal class DraftPaths(private val request: String?) {
    val create = if (request == null) "/api/transfers" else "/api/r/$request/submissions"
    val idField = if (request == null) "id" else "transferId"

    fun draft(id: String) = "$create/$id"

    fun finalize(id: String) = "$create/$id/finalize"
}

/** Reads the files of the phone. */
fun interface FileSource {
    /**
     * The content from [offset] on. Throws [FileUnavailableException] when the file is gone, the
     * permission is over, or it is no longer as long as [UploadFile.size].
     */
    fun open(file: UploadFile, offset: Long): InputStream
}

class FileUnavailableException(message: String, cause: Throwable? = null) : IOException(message, cause)

/** Gets the events for the page (`RunnerEvent`, see PROTOCOL.md). Called from any thread. */
fun interface EventSink {
    fun emit(event: JSONObject)
}

/** How a call to `Uploads.run` ended. */
enum class RunOutcome {
    /** Everything is on the server and the transfer is active. */
    DONE,

    /** Stopped by an error that the person has to see. */
    ERROR,

    /** Stopped by `pause` or `cancel`: nothing to do until the person asks. */
    IDLE,

    /** Stopped by `interrupt` (the system wants the job to end): run it again later. */
    INTERRUPTED,
}
