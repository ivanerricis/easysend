package io.github.ivanerricis.easysend.auth

/**
 * Whether the pages are behind the fingerprint. It lives as long as the process: a new one starts
 * locked, a recreated activity does not ask again. [now] is a clock in milliseconds that never goes back.
 */
class AppLock(private val enabled: () -> Boolean, private val now: () -> Long) {
    private var unlocked = false
    private var leftAt: Long? = null

    val isLocked get() = enabled() && !unlocked

    fun unlock() {
        unlocked = true
        // The time spent on the PIN screen is not an absence.
        leftAt = null
    }

    /** The app is not on screen any more. */
    fun left() {
        leftAt = now()
    }

    /** Back on screen. A short absence is forgiven: the file picker and the share sheet are one too. */
    fun returned() {
        val since = leftAt ?: return
        leftAt = null
        if (now() - since >= GRACE) unlocked = false
    }

    private companion object {
        const val GRACE = 60_000L
    }
}
