package io.github.ivanerricis.easysend

import android.app.Application
import android.os.SystemClock
import io.github.ivanerricis.easysend.auth.AppLock
import io.github.ivanerricis.easysend.auth.PasskeyStore
import io.github.ivanerricis.easysend.files.FileRegistry
import io.github.ivanerricis.easysend.files.PendingShares
import io.github.ivanerricis.easysend.server.Prefs
import io.github.ivanerricis.easysend.work.Uploads
import io.github.ivanerricis.easysend.work.WifiGate

/** What lives as long as the process, which may have been started only for the upload. */
class App : Application() {
    val prefs by lazy { Prefs(this) }
    val wifi by lazy { WifiGate(this, prefs) }
    val uploads by lazy { Uploads(this) }
    val passkeys by lazy { PasskeyStore(this) }
    val lock by lazy { AppLock({ prefs.lock }, SystemClock::elapsedRealtime) }
    val files = FileRegistry()
    val shares = PendingShares()

    @Volatile
    var isOnScreen = false
}
