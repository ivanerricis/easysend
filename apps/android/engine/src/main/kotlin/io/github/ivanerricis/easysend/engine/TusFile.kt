package io.github.ivanerricis.easysend.engine

import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import java.io.InputStream
import java.util.Base64

private val TUS = mapOf("Tus-Resumable" to "1.0.0")
private val CHUNK_TYPE = "application/offset+octet-stream".toMediaType()
private const val BUFFER_SIZE = 64 * 1024

/**
 * The content of one file, read in order. A stream stays open from a chunk to the next: opening it
 * again in the middle can be slow. Every failure of the phone is a [FileUnavailableException],
 * kept in [failure] so that it is never taken for a failure of the network.
 */
internal class FileReader(private val source: FileSource, private val file: UploadFile) {
    private var stream: InputStream? = null
    private var position = 0L
    var failure: FileUnavailableException? = null
        private set

    private fun <T> guard(block: () -> T): T = try {
        block()
    } catch (e: Exception) {
        close()
        val error = e as? FileUnavailableException ?: FileUnavailableException("Cannot read the file", e)
        failure = error
        throw error
    }

    private fun streamAt(offset: Long): InputStream {
        stream?.let { if (position == offset) return it }
        close()
        return source.open(file, offset).also {
            stream = it
            position = offset
        }
    }

    fun open(offset: Long) {
        guard { streamAt(offset) }
    }

    fun read(offset: Long, buffer: ByteArray, max: Int): Int = guard {
        val read = streamAt(offset).read(buffer, 0, max)
        if (read < 0) throw FileUnavailableException("The file became shorter")
        position += read
        read
    }

    /** The file must end at [offset]. */
    fun expectEnd(offset: Long) = guard {
        if (streamAt(offset).read() >= 0) throw FileUnavailableException("The file became longer")
    }

    fun close() {
        try {
            stream?.close()
        } catch (e: Exception) {
            // Nothing left to read from it.
        }
        stream = null
    }
}

/** The tus requests for one file. */
internal class TusFile(private val api: ServerApi, private val token: RunToken) {
    /** Creates the upload and returns its URL. */
    fun create(transferId: String, file: UploadFile): String {
        fun encode(value: String) = Base64.getEncoder().encodeToString(value.toByteArray())
        val metadata = buildList {
            add("transferId " + encode(transferId))
            add("filename " + encode(file.name))
            if (file.path.isNotEmpty()) add("relativePath " + encode(file.path))
            if (file.type.isNotEmpty()) add("filetype " + encode(file.type))
        }.joinToString(",")
        token.check()
        val answer = api.send(
            token,
            "POST",
            api.url("/api/uploads"),
            TUS + mapOf("Upload-Length" to file.size.toString(), "Upload-Metadata" to metadata),
            Keep.UPLOAD_CREATION,
        ) { OneShotBody(null, 0) {} }
        if (answer.status != 201) throw answer.error()
        return api.uploadUrl(answer.header("Location"))
    }

    /** The bytes the server has; null when the upload is gone. */
    fun offset(url: String, size: Long): Long? {
        val answer = api.send(token, "HEAD", url.toHttpUrl(), TUS)
        if (answer.status == 404 || answer.status == 410) return null
        if (!answer.ok) throw answer.error()
        val offset = answer.header("Upload-Offset")?.toLongOrNull()
        if (offset == null || offset < 0 || offset > size) {
            throw ApiException(answer.status, "INTERNAL_ERROR", "Wrong upload offset")
        }
        return offset
    }

    /** Sends the bytes from [offset], at most [chunk] of them, and returns the new offset. */
    fun patch(
        url: String,
        reader: FileReader,
        offset: Long,
        size: Long,
        chunk: Long,
        sent: (Long) -> Unit,
    ): Long {
        val length = minOf(chunk, size - offset)
        val answer = try {
            api.send(token, "PATCH", url.toHttpUrl(), TUS + ("Upload-Offset" to offset.toString())) {
                OneShotBody(CHUNK_TYPE, length) { sink ->
                    val buffer = ByteArray(BUFFER_SIZE)
                    var position = offset
                    val end = offset + length
                    while (position < end) {
                        val read = reader.read(position, buffer, minOf(end - position, BUFFER_SIZE.toLong()).toInt())
                        position += read
                        // Before the last bytes: the server must not take a longer file as complete.
                        if (position == size) reader.expectEnd(position)
                        sink.write(buffer, 0, read)
                        sent(position)
                    }
                }
            }
        } catch (e: Exception) {
            throw reader.failure?.takeIf { e !is Stopped } ?: e
        }
        reader.failure?.let { throw it }
        if (answer.status != 204) throw answer.error()
        val next = answer.header("Upload-Offset")?.toLongOrNull()
        if (next == null || next <= offset || next > offset + length) {
            throw ApiException(answer.status, "INTERNAL_ERROR", "Wrong upload offset")
        }
        return next
    }

    /**
     * An empty chunk at the end: if the last one was cut after its bytes were written, the server
     * only now counts the upload as received. Refused when it already did.
     */
    fun finish(url: String, size: Long) {
        val answer = api.send(token, "PATCH", url.toHttpUrl(), TUS + ("Upload-Offset" to size.toString())) {
            OneShotBody(CHUNK_TYPE, 0) {}
        }
        if (answer.status == 401) throw answer.error()
    }

    /** True when the upload is not there any more, or cannot be deleted because it is complete. */
    fun delete(url: String): Boolean {
        val answer = api.send(token, "DELETE", url.toHttpUrl(), TUS)
        if (answer.status == 401) throw answer.error()
        return answer.ok || answer.status == 404 || answer.status == 409 || answer.status == 410
    }
}
