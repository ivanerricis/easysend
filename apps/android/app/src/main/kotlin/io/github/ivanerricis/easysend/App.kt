package io.github.ivanerricis.easysend

import android.app.Application
import io.github.ivanerricis.easysend.files.FileRegistry
import io.github.ivanerricis.easysend.files.PendingShares
import io.github.ivanerricis.easysend.server.Prefs
import io.github.ivanerricis.easysend.work.Uploads

/** What lives as long as the process, which may have been started only for the upload. */
class App : Application() {
    val prefs by lazy { Prefs(this) }
    val uploads by lazy { Uploads(this) }
    val files = FileRegistry()
    val shares = PendingShares()

    @Volatile
    var isOnScreen = false
}
