package io.github.ivanerricis.easysend.engine

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * The state of the upload, its log and what goes out of it. One lock orders changes and events;
 * the sink and the listener are called outside it, in that order, by one thread at a time.
 */
internal class Hub(directory: File, private val timing: Timing) {
    private val lock = Any()
    private val store = UploadStore(directory)
    private val outbox = ArrayDeque<() -> Unit>()
    private var draining = false
    private var sink: EventSink? = null

    /** Events between `events()` and `setSink`, so that none is lost. */
    private var buffer: ArrayList<JSONObject>? = null
    private var listener: ((UploadStatus?) -> Unit)? = null
    private var lastStatus = -1_000_000L
    private val tracker = SpeedTracker()

    private var current: Session? = null

    /** Lanes waiting for the server to answer again. */
    private var waiting = false

    init {
        store.load()?.let { (request, entries) ->
            val session = Session(request)
            for (entry in entries) {
                try {
                    session.apply(entry)
                } catch (e: Exception) {
                    // A line that makes no sense: the rest still counts.
                }
            }
            current = session
        }
    }

    /** Runs [block] under the lock, then delivers what it queued. */
    fun <T> locked(block: (Session?) -> T): T {
        try {
            return synchronized(lock) { block(current) }
        } finally {
            drain()
        }
    }

    private fun drain() {
        synchronized(lock) {
            if (draining) return
            draining = true
        }
        while (true) {
            val next = synchronized(lock) {
                outbox.removeFirstOrNull().also { if (it == null) draining = false }
            } ?: return
            try {
                next()
            } catch (e: Exception) {
                // A broken page or notification must not stop the upload.
            }
        }
    }

    // Everything below is called inside `locked`.

    fun start(request: UploadRequest): Session {
        store.create(request)
        val session = Session(request)
        current = session
        waiting = false
        tracker.reset()
        emit(session.filesEvent())
        record(session, JSONObject().put("t", "phase").put("p", "creating"))
        emit(phaseEvent("creating"))
        statusChanged()
        return session
    }

    fun forget() {
        store.delete()
        current = null
        waiting = false
        tracker.reset()
        statusChanged()
    }

    /** False when [session] was forgotten: nothing of it may be written or shown any more. */
    fun record(session: Session, entry: JSONObject, sync: Boolean = false): Boolean {
        if (current !== session) return false
        try {
            store.append(entry, sync)
        } catch (e: IOException) {
            // A full phone: the upload goes on, and a new process asks the server what it has.
        }
        session.apply(entry)
        return true
    }

    fun setPhase(session: Session, phase: String) {
        if (session.phase == phase) return
        if (!record(session, JSONObject().put("t", "phase").put("p", phase))) return
        if (phase != "uploading") tracker.reset()
        emit(phaseEvent(phase))
        statusChanged()
    }

    fun progress(session: Session, index: Int, sent: Long) {
        if (current !== session) return
        val state = session.files[index]
        session.setSent(state, sent)
        val time = now()
        val speed = tracker.add(time, session.sentBytes)
        if (time - state.lastProgress >= timing.progressInterval || sent >= state.file.size) {
            state.lastProgress = time
            emit(progressEvent(index, sent, speed))
        }
        if (time - lastStatus >= timing.statusInterval) statusChanged()
    }

    /** For a change of phase that has no event of its own (`done`, `error`). */
    fun phaseChanged() {
        tracker.reset()
        statusChanged()
    }

    fun setWaiting(value: Boolean) {
        if (waiting == value) return
        waiting = value
        statusChanged()
    }

    fun emit(event: JSONObject) {
        val target = sink
        if (target != null) {
            outbox.addLast { target.emit(event) }
            return
        }
        val pending = buffer ?: return
        if (pending.size >= MAX_BUFFERED) {
            val progress = pending.indexOfFirst { it.optString("type") == "progress" }
            pending.removeAt(maxOf(progress, 0))
        }
        pending.add(event)
    }

    fun events(): JSONArray {
        val events = JSONArray()
        current?.replay()?.forEach { events.put(it) }
        // Also with a sink already set (the page was loaded again): the new one gets what follows.
        sink = null
        buffer = ArrayList()
        return events
    }

    fun setSink(value: EventSink?) {
        sink = value
        if (value != null) buffer?.forEach { event -> outbox.addLast { value.emit(event) } }
        buffer = null
    }

    fun setListener(value: ((UploadStatus?) -> Unit)?) {
        listener = value
    }

    fun status(): UploadStatus? {
        val session = current ?: return null
        return UploadStatus(
            phase = session.phase,
            fileCount = session.files.size,
            sentBytes = session.sentBytes,
            totalBytes = session.totalBytes,
            waitingForNetwork = waiting,
            errorCode = session.error?.takeIf { session.phase == "error" }?.optString("code"),
            request = session.request,
        )
    }

    private fun statusChanged() {
        lastStatus = now()
        val target = listener ?: return
        val status = status()
        outbox.addLast { target(status) }
    }

    private companion object {
        const val MAX_BUFFERED = 1000
    }
}
