package io.github.ivanerricis.easysend.server

import android.content.Context
import androidx.core.content.edit

/** The few things the app remembers about itself. */
class Prefs(context: Context) {
    private val preferences = context.getSharedPreferences("app", Context.MODE_PRIVATE)

    /** Origin of the server, null before the first connection. */
    var origin: String?
        get() = preferences.getString("origin", null)
        set(value) = preferences.edit { putString("origin", value) }

    /** Id of the account that last opened the send page: the upload is its own. */
    var user: String?
        get() = preferences.getString("user", null)
        set(value) = preferences.edit { putString("user", value) }

    /** Asks for the fingerprint or the PIN of the phone before showing the pages. */
    var lock: Boolean
        get() = preferences.getBoolean("lock", false)
        set(value) = preferences.edit { putBoolean("lock", value) }

    /** The uploads wait while the network is metered. */
    var wifiOnly: Boolean
        get() = preferences.getBoolean("wifiOnly", false)
        set(value) = preferences.edit { putBoolean("wifiOnly", value) }

    var notificationsAsked: Boolean
        get() = preferences.getBoolean("notificationsAsked", false)
        set(value) = preferences.edit { putBoolean("notificationsAsked", value) }
}
