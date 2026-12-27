package io.github.ivanerricis.easysend.files

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import androidx.core.net.toUri
import android.provider.DocumentsContract

/** The read permissions that outlive the process: the ones of picked documents and folders. */
class ReadPermissions(private val resolver: ContentResolver) {
    fun persist(uris: List<Uri>) {
        // The system keeps a limited number for each app: past it there is nothing to gain.
        for (uri in uris.take(LIMIT)) {
            try {
                resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {
                // Not persistable or over the limit: the temporary permission still works.
            }
        }
    }

    fun releaseAll() {
        for (permission in resolver.persistedUriPermissions) {
            try {
                resolver.releasePersistableUriPermission(permission.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {
                // Already gone.
            }
        }
    }

    /** The ones of [uris] that have to be handed to the background work. */
    fun notPersisted(uris: List<String>): List<Uri> {
        val persisted = resolver.persistedUriPermissions.map { it.uri }
        val trees = persisted.filter(DocumentsContract::isTreeUri)
            .map { it.authority to DocumentsContract.getTreeDocumentId(it) }
            .toSet()
        val single = persisted.toSet()
        return uris.map { it.toUri() }.filter { uri ->
            val inTree = DocumentsContract.isTreeUri(uri) &&
                (uri.authority to DocumentsContract.getTreeDocumentId(uri)) in trees
            !inTree && uri !in single
        }
    }

    private companion object {
        const val LIMIT = 512
    }
}
