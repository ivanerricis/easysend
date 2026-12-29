package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.auth.AppLock
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppLockTest {
    private var enabled = true
    private var now = 0L
    private val lock = AppLock({ enabled }, { now })

    @Test
    fun startsLockedAndForgivesAShortAbsence() {
        assertTrue(lock.isLocked)
        lock.unlock()
        lock.left()
        now += 59_000
        lock.returned()
        assertFalse(lock.isLocked)
        lock.left()
        now += 60_000
        lock.returned()
        assertTrue(lock.isLocked)
    }

    @Test
    fun aSlowPinIsNotAnAbsence() {
        lock.left()
        now += 90_000
        lock.unlock()
        lock.returned()
        assertFalse(lock.isLocked)
    }

    @Test
    fun turnedOffNeverLocks() {
        enabled = false
        assertFalse(lock.isLocked)
    }
}
