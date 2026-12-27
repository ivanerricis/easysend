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

    var notificationsAsked: Boolean
        get() = preferences.getBoolean("notificationsAsked", false)
        set(value) = preferences.edit { putBoolean("notificationsAsked", value) }
}
