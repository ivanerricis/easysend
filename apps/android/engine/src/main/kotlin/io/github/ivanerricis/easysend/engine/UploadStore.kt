package io.github.ivanerricis.easysend.engine

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardCopyOption

internal fun UploadFile.toJson(): JSONObject = JSONObject()
    .put("uri", uri)
    .put("name", name)
    .put("size", size)
    .put("type", type)
    .put("lastModified", lastModified)
    .put("path", path)

internal fun uploadFileFrom(json: JSONObject) = UploadFile(
    uri = json.optString("uri"),
    name = json.optString("name"),
    size = json.optString("size").toLong(),
    type = json.optString("type"),
    lastModified = json.optString("lastModified").toLong(),
    path = json.optString("path"),
)

/** `upload.json` (the request, written once) and `upload.log` (one JSON line per step). */
internal class UploadStore(private val directory: File) {
    private val requestFile = File(directory, "upload.json")
    private val logFile = File(directory, "upload.log")
    private var log: FileOutputStream? = null

    fun create(request: UploadRequest) {
        directory.mkdirs()
        delete()
        val files = JSONArray()
        request.files.forEach { files.put(it.toJson()) }
        val json = JSONObject()
            .put("origin", request.origin)
            .put("create", request.create)
            .put("chunkSize", request.chunkSize)
            .put("files", files)
        request.request?.let { json.put("request", it) }
        val temp = File(directory, "upload.json.tmp")
        FileOutputStream(temp).use {
            it.write(json.toString().toByteArray())
            it.fd.sync()
        }
        Files.move(temp.toPath(), requestFile.toPath(), StandardCopyOption.ATOMIC_MOVE)
    }

    /** The request and the steps written so far; null when there is no readable upload. */
    fun load(): Pair<UploadRequest, List<JSONObject>>? {
        if (!requestFile.isFile) return null
        return try {
            val json = JSONObject(requestFile.readText())
            val files = json.optJSONArray("files")!!
            val request = UploadRequest(
                origin = json.optString("origin"),
                create = json.optJSONObject("create")!!,
                files = (0 until files.length()).map { uploadFileFrom(files.optJSONObject(it)) },
                chunkSize = json.optString("chunkSize").toLong(),
                // Not there in the uploads saved by 0.9.0.
                request = json.optString("request").ifEmpty { null },
            )
            request to readLog()
        } catch (e: Exception) {
            delete()
            null
        }
    }

    private fun readLog(): List<JSONObject> {
        if (!logFile.isFile) return emptyList()
        val bytes = logFile.readBytes()
        val end = bytes.lastIndexOf('\n'.code.toByte()) + 1
        // A line cut by the death of the process would swallow the next one.
        if (end < bytes.size) RandomAccessFile(logFile, "rw").use { it.setLength(end.toLong()) }
        return String(bytes, 0, end).lineSequence().mapNotNull {
            try {
                if (it.isEmpty()) null else JSONObject(it)
            } catch (e: Exception) {
                null
            }
        }.toList()
    }

    fun append(entry: JSONObject, sync: Boolean) {
        val out = log ?: FileOutputStream(logFile, true).also { log = it }
        out.write("$entry\n".toByteArray())
        if (sync) out.fd.sync()
    }

    /** The request goes first: without it there is no upload. */
    fun delete() {
        try {
            log?.close()
        } catch (e: IOException) {
            // The file is deleted anyway.
        }
        log = null
        requestFile.delete()
        logFile.delete()
    }
}
