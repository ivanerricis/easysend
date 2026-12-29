package io.github.ivanerricis.easysend.engine

import okhttp3.OkHttpClient
import org.json.JSONArray
import java.io.File
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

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
    /** See [UploadRequest.request]. */
    val request: String? = null,
)

/**
 * The one upload of the app. Its state is on disk in [directory], so that a new process finds it
 * where the last one left it. Every method can be called from any thread; only [run] and [cancel]
 * use the network, and must not be called on the main thread.
 *
 * [client] has the cookies of the server and its own timeouts.
 *
 * [events] and [setSink] belong together: call them from the same place, one after the other.
 * [events] removes the sink; what happens until [setSink] is kept and handed to the new one.
 */
class UploadManager internal constructor(
    directory: File,
    private val client: OkHttpClient,
    private val source: FileSource,
    private val timing: Timing,
) {
    constructor(directory: File, client: OkHttpClient, source: FileSource) :
        this(directory, client, source, Timing())

    private val hub = Hub(directory, timing)
    private val runLock = ReentrantLock()

    /** Guarded by the lock of the hub. */
    private var interrupts = 0

    /** Null when there is no upload. */
    fun status(): UploadStatus? = hub.locked { hub.status() }

    /** Files not sent yet: the app needs the permission to read them when [run] starts. */
    fun pendingFiles(): List<UploadFile> = hub.locked { session ->
        session?.files?.filter { !it.uploaded }?.map { it.file }.orEmpty()
    }

    /** `events` of the message `state`: applied in order they give the upload as it is now. */
    fun events(): JSONArray = hub.locked { hub.events() }

    /** The page that gets the events from now on; null when there is none. */
    fun setSink(sink: EventSink?): Unit = hub.locked { hub.setSink(sink) }

    /** Called (from any thread, at most twice a second for progress) when [status] changes. */
    fun setStatusListener(listener: ((UploadStatus?) -> Unit)?): Unit = hub.locked { hub.setListener(listener) }

    /** Saves a new upload; [run] sends it. False when there is already one. */
    fun create(request: UploadRequest): Boolean = hub.locked { session ->
        if (session != null) return@locked false
        hub.start(request)
        true
    }

    /** Sends what is missing. Blocks until the end or a stop; a second call at the same time waits for the first. */
    fun run(): RunOutcome {
        val seen = hub.locked { interrupts }
        return runLock.withLock {
            var outcome = RunOutcome.IDLE
            var run: Pair<Session, RunToken>? = null
            hub.locked { session ->
                when {
                    session == null -> Unit
                    interrupts != seen -> outcome = RunOutcome.INTERRUPTED
                    session.phase == "done" -> outcome = RunOutcome.DONE
                    session.phase == "error" -> outcome = RunOutcome.ERROR
                    session.phase == "paused" -> Unit
                    else -> run = session to RunToken().also { session.token = it }
                }
            }
            val (session, token) = run ?: return@withLock outcome
            val api = ServerApi(client, session.origin, timing) { hub.locked { hub.setWaiting(false) } }
            api.submissionToken = session.submissionToken
            UploadRun(hub, session, token, api, source, timing).execute()
        }
    }

    /** The system wants the work to stop: [run] returns [RunOutcome.INTERRUPTED] soon. */
    fun interrupt(): Unit = hub.locked { session ->
        interrupts += 1
        session?.token?.stop(Stop.INTERRUPT)
        hub.setWaiting(false)
    }

    fun pause(): Unit = hub.locked { session ->
        if (session == null || session.token?.failed == true) return@locked
        if (session.phase != "creating" && session.phase != "uploading") return@locked
        session.token?.stop(Stop.PAUSE)
        hub.setWaiting(false)
        hub.setPhase(session, "paused")
    }

    /** True when [run] has to be called. */
    fun resume(): Boolean = hub.locked { session ->
        if (session == null || session.phase != "paused") return@locked false
        hub.setPhase(session, "uploading")
        true
    }

    /** After an error. [replacements] take, in order, the place of the files that cannot be read. True when [run] has to be called. */
    fun retry(replacements: List<UploadFile>): Boolean = hub.locked { session ->
        if (session == null || session.phase != "error") return@locked false
        val missing = session.files.indices.filter { session.files[it].needsPick && !session.files[it].uploaded }
        for ((index, file) in missing.zip(replacements)) {
            // The picker knows nothing of folders: the file keeps its place in the transfer.
            val moved = file.copy(path = session.files[index].file.path)
            hub.record(session, entry("replace").put("i", index).put("file", moved.toJson()))
        }
        hub.record(session, entry("retry"), sync = true)
        // The stop signal of the run that failed says nothing about the next one.
        session.token = null
        hub.emit(session.filesEvent())
        session.transferId?.let { hub.emit(transferEvent(it)) }
        hub.emit(phaseEvent("uploading"))
        hub.phaseChanged()
        true
    }

    /** Stops, deletes the draft from the server (best effort) and forgets the upload. */
    fun cancel() {
        val cancelled = hub.locked { session ->
            if (session == null) return@locked null
            session.token?.stop(Stop.CANCEL)
            hub.emit(event("reset"))
            hub.forget()
            session
        } ?: return
        val id = cancelled.transferId ?: return
        if (cancelled.phase == "done") return
        val api = ServerApi(client, cancelled.origin, timing.copy(maxRetryAfter = 0)) {}
        api.submissionToken = cancelled.submissionToken
        deleteDraft(api, RunToken(), cancelled.paths.draft(id))
    }

    /** Forgets an upload that is over, or whose error was seen. Does nothing while it runs. */
    fun dismiss(): Unit = hub.locked { session ->
        if (session?.phase == "done" || session?.phase == "error") hub.forget()
    }

    /** Logout or another server: stops and forgets everything, without using the network. */
    fun clear(): Unit = hub.locked { session ->
        if (session != null) {
            session.token?.stop(Stop.CLEAR)
            hub.emit(event("reset"))
        }
        hub.forget()
    }

    private fun entry(type: String) = org.json.JSONObject().put("t", type)
}
