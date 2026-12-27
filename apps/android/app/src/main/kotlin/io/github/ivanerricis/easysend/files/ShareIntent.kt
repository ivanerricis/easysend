package io.github.ivanerricis.easysend.files

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Build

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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }

    private fun streams(intent: Intent): List<Uri> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
        }.orEmpty().filterNotNull()
}
