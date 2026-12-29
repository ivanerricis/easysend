package io.github.ivanerricis.easysend.engine

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

private const val CONCURRENCY = 3
private const val MAX_FINALIZE_ATTEMPTS = 20
private const val MAX_POLL_ATTEMPTS = 8
private const val MAX_RECREATIONS = 3

/** Ends the run with an error on the page. */
private class Failure(val error: JSONObject, val index: Int?) : Exception()

private val NOT_LETTER_OR_DIGIT = Regex("[^\\p{L}\\p{N}]")

/** Letters and digits only: equal for a name and the version of it cleaned by the server. */
private fun looseKey(path: String, name: String): String =
    Normalizer.normalize("$path/$name", Normalizer.Form.NFC).replace(NOT_LETTER_OR_DIGIT, "")

/** A file as the server knows it. */
private class Remote(val id: String, val name: String, val path: String, val size: Long, val status: String)

private fun JSONObject.remotes(key: String, name: String, size: String): List<Remote> {
    val list = optJSONArray(key) ?: JSONArray()
    return (0 until list.length()).map {
        val item = list.optJSONObject(it)
        Remote(
            item.optString("id"),
            item.optString(name),
            item.optString("path"),
            item.optString(size).toLong(),
            item.optString("status"),
        )
    }
}

/**
 * Which of the files in [indexes] each of [remotes] is: exact names first, then cleaned ones.
 * A remote that matches nothing is left out, because a wrong file would be a duplicate.
 */
private fun match(remotes: List<Remote>, indexes: List<Int>, files: List<UploadFile>): Map<Int, Remote> {
    val found = LinkedHashMap<Int, Remote>()
    // Looked up by key: there can be thousands of files.
    fun <K> take(candidates: List<Remote>, fileKey: (UploadFile) -> K, remoteKey: (Remote) -> K): List<Remote> {
        val free = HashMap<K, ArrayDeque<Int>>()
        for (index in indexes) {
            if (index !in found) free.getOrPut(fileKey(files[index])) { ArrayDeque() }.addLast(index)
        }
        return candidates.filter { remote ->
            val index = free[remoteKey(remote)]?.removeFirstOrNull()
            if (index != null) found[index] = remote
            index == null
        }
    }
    if (remotes.isEmpty() || indexes.isEmpty()) return found
    val renamed = take(remotes, { Triple(it.size, it.path, it.name) }, { Triple(it.size, it.path, it.name) })
    if (renamed.isNotEmpty()) {
        take(renamed, { it.size to looseKey(it.path, it.name) }, { it.size to looseKey(it.path, it.name) })
    }
    return found
}

/**
 * One run over an upload: create the draft, send the files three at a time, wait for the
 * encryption, finalize. Same order and rules as `runner.ts`.
 */
internal class UploadRun(
    private val hub: Hub,
    private val session: Session,
    private val token: RunToken,
    private val api: ServerApi,
    private val source: FileSource,
    private val timing: Timing,
) {
    private val tus = TusFile(api, token)

    /** One creation at a time among files the server cannot tell apart. */
    private val creating = ConcurrentHashMap<String, ReentrantLock>()

    /** Upload ids that answered "gone": never adopted again. */
    private val gone = ConcurrentHashMap.newKeySet<String>()

    fun execute(): RunOutcome {
        try {
            steps()
            return RunOutcome.DONE
        } catch (e: Stopped) {
            return stopped()
        } catch (e: Throwable) {
            if (token.stop != null) return stopped()
            val failure = e as? Failure ?: Failure(describe(e), null)
            val entry = JSONObject().put("t", "error").put("error", failure.error)
            failure.index?.let { entry.put("i", it) }
            return hub.locked {
                if (token.stop != null || !hub.record(session, entry, sync = true)) {
                    stopped()
                } else {
                    hub.emit(errorEvent(failure.error, failure.index))
                    hub.setWaiting(false)
                    hub.phaseChanged()
                    RunOutcome.ERROR
                }
            }
        }
    }

    private fun stopped() = if (token.stop == Stop.INTERRUPT) RunOutcome.INTERRUPTED else RunOutcome.IDLE

    private fun describe(error: Throwable): JSONObject {
        val api = error as? ApiException
            ?: ApiException(0, "INTERNAL_ERROR", error.message ?: error.javaClass.simpleName)
        return api.toJson()
    }

    /** Tries [block] until the server answers, waiting longer each time. */
    private fun <T> online(block: () -> T): T {
        var wait = timing.networkFirstWait
        while (true) {
            try {
                return block()
            } catch (e: NoAnswer) {
                waitForNetwork(wait)
                wait = minOf(wait * 2, timing.networkMaxWait)
            }
        }
    }

    private fun waitForNetwork(ms: Long) {
        token.check()
        hub.locked { if (!token.isStopped) hub.setWaiting(true) }
        token.sleep(ms)
    }

    private fun steps() {
        val resumed = hub.locked { session.transferId != null }
        val transferId = session.transferId ?: createTransfer()
        val pending = hub.locked {
            val missing = session.files.indices.filter { !session.files[it].uploaded }
            // A new process that has nothing left to send does not go back to "uploading".
            if (!token.isStopped && (missing.isNotEmpty() || session.phase == "creating")) {
                hub.setPhase(session, "uploading")
            }
            missing
        }
        token.check()
        emptyTrash()
        if (pending.isNotEmpty()) {
            // A creation may have reached the server without its answer being saved.
            if (resumed && hub.locked { pending.any { session.files[it].url == null } }) {
                val detail = online { readTransfer(transferId) }
                hub.locked { adopt(detail, null) }
            }
            uploadFiles(transferId)
        }
        complete(transferId)
    }

    private fun createTransfer(): String {
        hub.locked { if (!token.isStopped) hub.setPhase(session, "creating") }
        val id = online {
            token.check()
            val body = session.create.toString().toByteArray()
            val answer = api.send(token, "POST", api.url(session.paths.create), keep = Keep.TRANSFER_CREATION) {
                OneShotBody(JSON_TYPE, body.size.toLong()) { it.write(body) }
            }
            if (answer.status != 201) throw answer.error()
            val created = answer.json()
            api.submissionToken = created.optString("submissionToken").ifEmpty { null }
            created.optString(session.paths.idField).ifEmpty {
                throw ApiException(answer.status, "INTERNAL_ERROR", "Missing transfer id")
            }
        }
        // In one line: a draft without its token could not be used.
        val entry = JSONObject().put("t", "transfer").put("id", id).putOpt("token", api.submissionToken)
        hub.locked {
            if (hub.record(session, entry, sync = true)) {
                hub.emit(transferEvent(id))
            }
        }
        // Cancelled while the answer was on its way: the draft is nobody's.
        if (token.stop == Stop.CANCEL) deleteDraft(api, RunToken(), session.paths.draft(id))
        token.check()
        return id
    }

    private fun readTransfer(id: String): JSONObject {
        val answer = api.send(token, "GET", api.url(session.paths.draft(id)))
        if (!answer.ok) throw answer.error()
        return answer.json()
    }

    /** Deletes the uploads of replaced files. */
    private fun emptyTrash() {
        for (url in hub.locked { session.trash.toList() }) {
            if (online { tus.delete(url) }) {
                hub.locked { hub.record(session, JSONObject().put("t", "trashed").put("url", url)) }
            }
        }
    }

    private fun claimedIds(): Set<String> =
        (session.files.mapNotNull { it.url } + session.trash).mapTo(HashSet()) { it.substringAfterLast('/') }

    /**
     * Gives the files without a known upload the one the server has for them. Called under the lock
     * of the hub, for [only] one file or for all.
     */
    private fun adopt(detail: JSONObject, only: Int?) {
        val files = session.files.map { it.file }
        fun unknown() = session.files.indices.filter {
            (only == null || it == only) && !session.files[it].uploaded && session.files[it].url == null
        }
        val pending = detail.remotes("uploads", "fileName", "totalSize")
        val claimed = claimedIds()
        val free = pending.filter { it.status != "aborted" && it.id !in claimed && it.id !in gone }
        for ((index, remote) in match(free, unknown(), files)) {
            val url = api.url("/api/uploads/${remote.id}").toString()
            hub.record(session, JSONObject().put("t", "url").put("i", index).put("url", url), sync = true)
        }
        // A complete upload is listed only among the files. Set aside the ones already accounted for.
        val pendingIds = pending.mapTo(HashSet()) { it.id }
        val accounted = session.files.indices.filter {
            val state = session.files[it]
            state.uploaded || state.url?.let { url -> url.substringAfterLast('/') !in pendingIds } == true
        }
        val stored = detail.remotes("files", "name", "sizeBytes")
        val ours = match(stored, accounted, files).values.toSet()
        for ((index, _) in match(stored.filter { it !in ours }, unknown(), files)) {
            markSent(index)
        }
    }

    private fun markSent(index: Int) {
        if (hub.record(session, JSONObject().put("t", "sent").put("i", index))) {
            hub.emit(fileStatusEvent(index, "uploaded"))
        }
    }

    // ---- Files --------------------------------------------------------------------------------

    /** Sends every file that is missing, a few at a time; the first failure stops them all. */
    private fun uploadFiles(transferId: String) {
        val queue = hub.locked {
            ArrayDeque(session.files.indices.filter { !session.files[it].uploaded })
        }
        val lanes = Lanes(transferId, queue)
        val threads = List(minOf(CONCURRENCY, queue.size)) { Thread(lanes::lane, "easysend-upload-$it") }
        threads.forEach { it.start() }
        threads.forEach { it.join() }
        if (token.stop != null) throw Stopped()
        lanes.failure?.let { throw failureOf(it.first, it.second) }
    }

    private fun failureOf(error: Throwable, index: Int): Failure {
        if (error !is FileUnavailableException) return Failure(describe(error), index)
        val missing = JSONArray()
        hub.locked {
            session.files.forEachIndexed { i, state -> if (state.needsPick && !state.uploaded) missing.put(i) }
        }
        val json = ApiException(
            0,
            "UPLOAD_FAILED",
            "Some files cannot be read any more",
            details = JSONObject().put("needsPick", missing),
        ).toJson()
        return Failure(json, index)
    }

    private inner class Lanes(private val transferId: String, private val queue: ArrayDeque<Int>) {
        private var active = 0
        private val waitedForSpace = HashSet<Int>()

        @Volatile
        var failure: Pair<Throwable, Int>? = null

        fun lane() {
            var index = -1
            try {
                drain { index = it }
            } catch (e: Stopped) {
                return
            } catch (e: Throwable) {
                // Nothing may end a lane unnoticed.
                fail(e, index)
            }
        }

        private fun drain(started: (Int) -> Unit) {
            while (!token.isStopped) {
                val index = synchronized(this) {
                    queue.removeFirstOrNull()?.also { active += 1 }
                } ?: return
                started(index)
                try {
                    send(transferId, index)
                    synchronized(this) { active -= 1 }
                } catch (e: Stopped) {
                    return
                } catch (e: Throwable) {
                    val full = (e as? ApiException)?.code == "INSUFFICIENT_DISK_SPACE"
                    var alone = false
                    val again = synchronized(this) {
                        active -= 1
                        alone = active == 0
                        // Files sent together need more temporary space than one by one: put this
                        // one back and go on with fewer lanes. The last one waits once for the
                        // encryption to free space.
                        (full && !token.isStopped && (!alone || waitedForSpace.add(index))).also {
                            if (it) queue.addFirst(index)
                        }
                    }
                    if (!again) return fail(e, index)
                    queued(index)
                    if (!alone) return
                    waitForEncryption(transferId)
                }
            }
        }

        private fun fail(error: Throwable, index: Int) {
            synchronized(this) {
                if (failure == null && !token.isStopped) failure = error to index
            }
            // The other lanes stop before the files are looked at, which takes a while.
            token.fail()
            if (error is FileUnavailableException) markMissing(index)
        }
    }

    private fun queued(index: Int) = hub.locked {
        if (token.isStopped) return@locked
        val state = session.files[index]
        session.setSent(state, 0)
        state.status = "queued"
        hub.emit(fileStatusEvent(index, "queued"))
    }

    /** Marks the file that failed, and looks for others gone with it so that all are asked at once. */
    private fun markMissing(index: Int) {
        fun mark(i: Int) = hub.locked {
            if (token.stop == null && hub.record(session, JSONObject().put("t", "missing").put("i", i))) {
                hub.emit(fileStatusEvent(i, "error"))
            }
        }
        mark(index)
        val others = hub.locked {
            session.files.indices
                .filter { it != index && !session.files[it].uploaded && !session.files[it].needsPick }
                .map { it to session.files[it].file }
        }
        for ((i, file) in others) {
            if (token.stop != null) return
            try {
                source.open(file, 0).close()
            } catch (e: Exception) {
                mark(i)
            }
        }
    }

    private fun send(transferId: String, index: Int) {
        val state = session.files[index]
        val file = hub.locked {
            token.check()
            state.status = "uploading"
            hub.emit(fileStatusEvent(index, "uploading"))
            state.file
        }
        val reader = FileReader(source, file)
        try {
            transfer(transferId, index, file, reader)
        } finally {
            reader.close()
        }
        hub.locked {
            // Complete on the server: saved also when a pause arrived meanwhile.
            markSent(index)
        }
    }

    private fun transfer(transferId: String, index: Int, file: UploadFile, reader: FileReader) {
        val state = session.files[index]
        var failures = 0
        var networkWait = timing.networkFirstWait
        var recreated = 0
        var lookFirst = false
        var furthest = 0L
        // An offset further than before: the line works, however slowly.
        fun advanced(offset: Long) {
            if (offset <= furthest) return
            furthest = offset
            failures = 0
            networkWait = timing.networkFirstWait
        }
        while (true) {
            token.check()
            try {
                var url = hub.locked { state.url }
                var offset = 0L
                if (url == null) {
                    // Do not register on the server a file that cannot be read.
                    if (file.size == 0L) reader.expectEnd(0) else reader.open(0)
                    val created = createUpload(transferId, index, file, lookFirst) ?: return
                    url = created.url
                    lookFirst = false
                    // A new upload is empty, and an empty file is complete with its creation.
                    if (created.adopted && file.size > 0) offset = tus.offset(url, file.size) ?: -1
                    if (!created.adopted && file.size == 0L) return
                } else {
                    offset = tus.offset(url, file.size) ?: -1
                }
                if (offset < 0) {
                    gone.add(url.substringAfterLast('/'))
                    recreated += 1
                    if (recreated > MAX_RECREATIONS) {
                        throw ApiException(404, "NOT_FOUND", "Upload not found")
                    }
                    hub.locked { hub.record(session, urlEntry(index, null)) }
                    continue
                }
                advanced(offset)
                hub.locked { if (!token.isStopped) hub.progress(session, index, offset) }
                if (offset == file.size) {
                    if (file.size > 0) tus.finish(url, file.size)
                    return
                }
                while (offset < file.size) {
                    offset = tus.patch(url, reader, offset, file.size, session.chunkSize) { sent ->
                        hub.locked { if (!token.isStopped) hub.progress(session, index, sent) }
                    }
                    hub.locked {
                        if (hub.record(session, JSONObject().put("t", "offset").put("i", index).put("n", offset))) {
                            if (!token.isStopped) hub.progress(session, index, offset)
                        }
                    }
                    advanced(offset)
                    token.check()
                }
                return
            } catch (e: NoAnswer) {
                lookFirst = true
                waitForNetwork(networkWait)
                networkWait = minOf(networkWait * 2, timing.networkMaxWait)
            } catch (e: ApiException) {
                // As tus-file.ts: 4xx are final, but not a wrong offset, a lock or a lost upload.
                val retry = when (e.status) {
                    507 -> failures < 2
                    404, 409, 410, 423 -> !isFinal(e.code) &&
                        failures < timing.retryDelays.size
                    in 400..499 -> false
                    else -> failures < timing.retryDelays.size
                }
                if (!retry) throw e
                if (e.status >= 500) lookFirst = true
                token.sleep(timing.retryDelays.getOrElse(failures) { 0 })
                failures += 1
            }
        }
    }

    /** The draft, or the upload request it is for, does not take files any more. */
    private fun isFinal(code: String) =
        code == "TRANSFER_NOT_FOUND" || code == "TRANSFER_NOT_UPLOADABLE" || code.startsWith("REQUEST_")

    private fun urlEntry(index: Int, url: String?): JSONObject =
        JSONObject().put("t", "url").put("i", index).put("url", url ?: JSONObject.NULL)

    private class Created(val url: String, val adopted: Boolean)

    /** The upload of a file, new or found on the server; null when the server has it all. */
    private fun createUpload(
        transferId: String,
        index: Int,
        file: UploadFile,
        lookFirst: Boolean,
    ): Created? {
        val state = session.files[index]
        val key = "${file.size}/${looseKey(file.path, file.name)}"
        return creating.getOrPut(key) { ReentrantLock() }.withLock {
            if (lookFirst) {
                val detail = readTransfer(transferId)
                hub.locked { adopt(detail, index) }
                if (hub.locked { state.uploaded }) return null
                hub.locked { state.url }?.let { return Created(it, adopted = true) }
            }
            val url = tus.create(transferId, file)
            hub.locked { hub.record(session, urlEntry(index, url), sync = true) }
            token.check()
            Created(url, adopted = false)
        }
    }

    // ---- Encryption and finalize --------------------------------------------------------------

    /** Every answer lists all the files: with more than 500 it is asked for less often. */
    private fun pollInterval(): Long {
        val base = timing.pollInterval
        val scaled = base * maxOf(1.0, session.files.size / 500.0)
        return minOf(scaled.toLong(), maxOf(base, timing.pollMaxInterval))
    }

    /** Reads the draft; a busy server gets some attempts, a silent one all the time it needs. */
    private fun readDraft(transferId: String): JSONObject {
        var attempt = 1
        while (true) {
            try {
                return online { readTransfer(transferId) }
            } catch (e: ApiException) {
                if (attempt >= MAX_POLL_ATTEMPTS || !(e.status == 429 || e.status >= 500)) throw e
                token.sleep(minOf(timing.pollInterval shl (attempt - 1), timing.pollMaxRetryWait))
                attempt += 1
            }
        }
    }

    private fun waitForEncryption(transferId: String) {
        while (true) {
            val detail = readDraft(transferId)
            if (detail.remotes("uploads", "fileName", "totalSize").none { it.status == "processing" }) return
            token.sleep(pollInterval())
        }
    }

    private fun complete(transferId: String) {
        hub.locked { if (!token.isStopped) hub.setPhase(session, "processing") }
        token.check()
        val interval = pollInterval()
        while (true) {
            val uploads = readDraft(transferId).remotes("uploads", "fileName", "totalSize")
            // Without the uploads of replaced files: nobody is going to fill those.
            val claimed = hub.locked { session.files.mapNotNullTo(HashSet()) { it.url?.substringAfterLast('/') } }
            for (upload in uploads.filter { it.status == "in_progress" }) {
                val url = api.url("/api/uploads/${upload.id}").toString()
                if (upload.id !in claimed) {
                    // No file will ever fill it, and it would block `finalize`.
                    online { tus.delete(url) }
                } else {
                    online { tus.finish(url, upload.size) }
                }
            }
            val busy = uploads.any { it.status == "processing" || (it.status == "in_progress" && it.id in claimed) }
            if (!busy) {
                val aborted = uploads.filter { it.status == "aborted" }
                if (aborted.isEmpty()) break
                storingFailed(aborted)
            }
            token.sleep(interval)
        }
        finalize(transferId, interval)
    }

    /** The server could not store some files: they are sent again, as new uploads, at the retry. */
    private fun storingFailed(aborted: List<Remote>): Nothing {
        hub.locked {
            val byId = aborted.associateBy { it.id }
            val known = session.files.indices.filter {
                session.files[it].url?.substringAfterLast('/') in byId
            }
            val ids = known.map { session.files[it].url!!.substringAfterLast('/') }.toSet()
            val others = session.files.indices.filter { it !in known }
            val matched = match(aborted.filter { it.id !in ids }, others, session.files.map { it.file })
            for (index in known + matched.keys) {
                if (hub.record(session, JSONObject().put("t", "unsent").put("i", index))) {
                    hub.emit(fileStatusEvent(index, "error"))
                }
            }
        }
        throw Failure(ApiException(409, "UPLOAD_FAILED", "Some files could not be stored").toJson(), null)
    }

    /**
     * A submission is finalized only once: when the first answer was lost, the second is an error
     * although the files arrived. Null when they did not.
     */
    private fun submissionResult(transferId: String, error: ApiException): JSONObject? {
        if (session.request == null || error.code != "TRANSFER_NOT_UPLOADABLE") return null
        if (readTransfer(transferId).optString("status") != "active") return null
        return JSONObject()
            .put("transferId", transferId)
            .put("fileCount", session.files.size)
            .put("totalBytes", hub.locked { session.totalBytes })
    }

    private fun finalize(transferId: String, interval: Long) {
        hub.locked { if (!token.isStopped) hub.setPhase(session, "finalizing") }
        token.check()
        var attempt = 1
        while (true) {
            try {
                val result = online {
                    val answer = api.send(token, "POST", api.url(session.paths.finalize(transferId))) {
                        OneShotBody(null, 0) {}
                    }
                    if (answer.ok) return@online answer.json()
                    val error = answer.error()
                    submissionResult(transferId, error) ?: throw error
                }
                hub.locked {
                    if (hub.record(session, JSONObject().put("t", "done").put("result", result), sync = true)) {
                        hub.emit(doneEvent(result))
                        hub.setWaiting(false)
                        hub.phaseChanged()
                    }
                }
                return
            } catch (e: ApiException) {
                if (e.code != "UPLOAD_INCOMPLETE" || attempt >= MAX_FINALIZE_ATTEMPTS) throw e
                attempt += 1
                token.sleep(interval)
            }
        }
    }
}

/** Best effort: the cleanup job of the server removes abandoned drafts. */
internal fun deleteDraft(api: ServerApi, token: RunToken, path: String) {
    try {
        api.send(token, "DELETE", api.url(path))
    } catch (e: Exception) {
        // Left to the server.
    }
}
