package io.github.ivanerricis.easysend.engine

import okhttp3.OkHttpClient
import org.json.JSONArray
import java.io.File

/** What the notification shows. */
data class UploadStatus(
    /** `UploadPhase` of the web app: creating, uploading, paused, processing, finalizing, done, error. */
    val phase: String,
    val fileCount: Int,
    val sentBytes: Long,
    val totalBytes: Long,
    /** The server does not answer: trying again until it does. */
    val waitingForNetwork: Boolean,
    /** `ErrorCode` of the error, in the phase `error`. */
    val errorCode: String?,
)

/**
 * The one upload of the app. Its state is on disk in [directory], so that a new process finds it
 * where the last one left it. Every method can be called from any thread; only [run] and [cancel]
 * use the network, and must not be called on the main thread.
 *
 * [client] has the cookies of the server and its own timeouts.
 */
class UploadManager(
    private val directory: File,
    private val client: OkHttpClient,
    private val source: FileSource,
) {
    /** Null when there is no upload. */
    fun status(): UploadStatus? = TODO()

    /** Files not sent yet: the app needs the permission to read them when [run] starts. */
    fun pendingFiles(): List<UploadFile> = TODO()

    /** `events` of the message `state`: applied in order they give the upload as it is now. */
    fun events(): JSONArray = TODO()

    /** The page that gets the events from now on; null when there is none. */
    fun setSink(sink: EventSink?): Unit = TODO()

    /** Called (from any thread, at most twice a second for progress) when [status] changes. */
    fun setStatusListener(listener: ((UploadStatus?) -> Unit)?): Unit = TODO()

    /** Saves a new upload; [run] sends it. False when there is already one. */
    fun create(request: UploadRequest): Boolean = TODO()

    /** Sends what is missing. Blocks until the end or a stop; a second call at the same time waits for the first. */
    fun run(): RunOutcome = TODO()

    /** The system wants the work to stop: [run] returns [RunOutcome.INTERRUPTED] soon. */
    fun interrupt(): Unit = TODO()

    fun pause(): Unit = TODO()

    /** True when [run] has to be called. */
    fun resume(): Boolean = TODO()

    /** After an error. [replacements] take, in order, the place of the files that cannot be read. True when [run] has to be called. */
    fun retry(replacements: List<UploadFile>): Boolean = TODO()

    /** Stops, deletes the draft from the server (best effort) and forgets the upload. */
    fun cancel(): Unit = TODO()

    /** Forgets an upload that is over, or whose error was seen. Does nothing while it runs. */
    fun dismiss(): Unit = TODO()

    /** Logout or another server: stops and forgets everything, without using the network. */
    fun clear(): Unit = TODO()
}
