package io.github.ivanerricis.easysend.files

import io.github.ivanerricis.easysend.engine.UploadFile
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** The files the page knows by an opaque id. The page never gives or gets an address. */
class FileRegistry {
    private val files = ConcurrentHashMap<String, UploadFile>()

    /** Registers [added] and describes them as `AppFile`s. */
    fun add(added: List<UploadFile>): JSONArray {
        val array = JSONArray()
        for (file in added) {
            val id = UUID.randomUUID().toString()
            files[id] = file
            array.put(
                JSONObject()
                    .put("id", id)
                    .put("name", file.name)
                    .put("size", file.size)
                    .put("type", file.type)
                    .put("lastModified", file.lastModified)
                    .put("path", file.path),
            )
        }
        return array
    }

    /** Null when any id is unknown. */
    fun resolve(ids: List<String>): List<UploadFile>? = ids.map { files[it] ?: return null }

    fun isEmpty(): Boolean = files.isEmpty()

    fun clear() = files.clear()
}
