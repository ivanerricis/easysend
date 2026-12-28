package io.github.ivanerricis.easysend.work

import android.content.ClipData
import android.content.ClipDescription
import android.net.Uri

/** A job or a service keeps the temporary read permissions of the addresses in its clip. */
object GrantedFiles {
    // A clip travels through a binder call, which is limited to 1 MB.
    private const val LIMIT = 500

    fun clip(uris: List<Uri>): ClipData? {
        if (uris.isEmpty()) return null
        val clip = ClipData(ClipDescription("files", arrayOf("*/*")), ClipData.Item(uris.first()))
        for (uri in uris.subList(1, minOf(uris.size, LIMIT))) clip.addItem(ClipData.Item(uri))
        return clip
    }
}
