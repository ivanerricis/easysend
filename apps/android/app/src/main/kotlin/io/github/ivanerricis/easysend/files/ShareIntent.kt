package io.github.ivanerricis.easysend.files

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat

/** Reads the files of an intent of the Share menu. */
object ShareIntent {
    fun isShare(intent: Intent): Boolean =
        intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE

    /** Only content of other apps: a share must not make the app send its own files. */
    fun uris(intent: Intent, ownPackage: String): List<Uri> {
        val all = if (intent.action == Intent.ACTION_SEND_MULTIPLE) streams(intent) else listOfNotNull(stream(intent))
        return all.filter { uri ->
            val authority = uri.authority?.substringAfterLast('@') ?: return@filter false
            uri.scheme == ContentResolver.SCHEME_CONTENT &&
                authority != ownPackage && !authority.startsWith("$ownPackage.")
        }
    }

    private fun stream(intent: Intent): Uri? =
        IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)

    private fun streams(intent: Intent): List<Uri> =
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            .orEmpty()
            .filterNotNull()
}
