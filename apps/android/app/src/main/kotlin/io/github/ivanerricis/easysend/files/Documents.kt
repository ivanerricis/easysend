package io.github.ivanerricis.easysend.files

import android.content.ContentResolver
import android.database.Cursor
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.MediaStore
import android.provider.OpenableColumns
import io.github.ivanerricis.easysend.engine.UploadFile
import java.io.IOException

/** What a picker or a share gave: the files that can be sent and the names of the others. */
data class Picked(val files: List<UploadFile>, val unreadable: List<String>)

/** Metadata of content addresses. Nothing is copied. Every call blocks. */
class Documents(private val resolver: ContentResolver) {
    fun describe(uris: List<Uri>): Picked {
        val files = mutableListOf<UploadFile>()
        val unreadable = mutableListOf<String>()
        for (uri in uris) {
            var name = uri.lastPathSegment?.substringAfterLast('/') ?: "file"
            val file = try {
                resolver.query(uri, null, null, null, null)?.use { cursor ->
                    if (!cursor.moveToFirst()) return@use null
                    cursor.string(OpenableColumns.DISPLAY_NAME)?.let { name = it }
                    val size = cursor.long(OpenableColumns.SIZE) ?: sizeOf(uri)
                    // The gallery and the like give seconds, in a column of their own.
                    val modified = cursor.long(Document.COLUMN_LAST_MODIFIED)
                        ?: cursor.long(MediaStore.MediaColumns.DATE_MODIFIED)?.times(1000)
                        ?: 0
                    size?.let { UploadFile(uri.toString(), name, it, resolver.getType(uri).orEmpty(), modified, "") }
                }
            } catch (_: IOException) {
                null
            } catch (_: RuntimeException) {
                // Providers of other apps fail in any way they like.
                null
            }
            if (file == null) unreadable += name else files += file
        }
        return Picked(files, unreadable)
    }

    /** Every file under a picked folder; their path starts with the name of the folder. */
    fun walk(tree: Uri): Picked {
        val files = mutableListOf<UploadFile>()
        val unreadable = mutableListOf<String>()
        val rootId = DocumentsContract.getTreeDocumentId(tree)
        val rootName = nameOf(DocumentsContract.buildDocumentUriUsingTree(tree, rootId)) ?: "folder"
        val folders = ArrayDeque(listOf(rootId to rootName))
        val seen = hashSetOf(rootId)
        val columns = arrayOf(
            Document.COLUMN_DOCUMENT_ID,
            Document.COLUMN_DISPLAY_NAME,
            Document.COLUMN_MIME_TYPE,
            Document.COLUMN_SIZE,
            Document.COLUMN_LAST_MODIFIED,
        )
        while (folders.isNotEmpty()) {
            val (folderId, path) = folders.removeFirst()
            try {
                val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folderId)
                val cursor = resolver.query(children, columns, null, null, null)
                if (cursor == null) unreadable += path
                cursor?.use {
                    while (it.moveToNext()) {
                        val id = it.string(Document.COLUMN_DOCUMENT_ID) ?: continue
                        val name = it.string(Document.COLUMN_DISPLAY_NAME) ?: id.substringAfterLast('/')
                        val type = it.string(Document.COLUMN_MIME_TYPE).orEmpty()
                        if (type == Document.MIME_TYPE_DIR) {
                            if (seen.add(id)) folders.add(id to "$path/$name")
                            continue
                        }
                        if (name in SKIPPED) continue
                        val uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)
                        val size = it.long(Document.COLUMN_SIZE) ?: sizeOf(uri)
                        if (size == null) {
                            unreadable += "$path/$name"
                        } else {
                            val modified = it.long(Document.COLUMN_LAST_MODIFIED) ?: 0
                            files += UploadFile(uri.toString(), name, size, type, modified, path)
                        }
                    }
                }
            } catch (_: RuntimeException) {
                unreadable += path
            }
        }
        return Picked(files, unreadable)
    }

    private fun nameOf(uri: Uri): String? = try {
        resolver.query(uri, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.string(Document.COLUMN_DISPLAY_NAME) else null
        }
    } catch (_: RuntimeException) {
        null
    }

    /** For providers that do not say the size. Null when the file cannot be read either. */
    private fun sizeOf(uri: Uri): Long? = try {
        resolver.openAssetFileDescriptor(uri, "r")?.use { descriptor ->
            descriptor.length.takeIf { it >= 0 } ?: descriptor.parcelFileDescriptor.statSize.takeIf { it >= 0 }
        }
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null
    }

    private fun Cursor.string(column: String): String? {
        val index = getColumnIndex(column)
        return if (index < 0 || isNull(index)) null else getString(index)
    }

    private fun Cursor.long(column: String): Long? {
        val index = getColumnIndex(column)
        return if (index < 0 || isNull(index)) null else getLong(index).takeIf { it >= 0 }
    }

    private companion object {
        val SKIPPED = setOf(".DS_Store", "Thumbs.db", "desktop.ini")
    }
}
