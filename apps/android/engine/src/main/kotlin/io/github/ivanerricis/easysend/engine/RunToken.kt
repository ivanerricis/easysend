package io.github.ivanerricis.easysend.engine

import okhttp3.Call
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

internal enum class Stop { PAUSE, INTERRUPT, CANCEL, CLEAR }

/** How hard a request is to interrupt: the answer of a creation holds an id that must not be lost. */
internal enum class Keep { NOTHING, UPLOAD_CREATION, TRANSFER_CREATION }

/** The run was stopped on purpose: not an error. */
internal class Stopped : RuntimeException()

/** The stop signal of one run: cancels its calls and wakes its sleeps. Never used again. */
internal class RunToken {
    private val lock = ReentrantLock()
    private val changed = lock.newCondition()
    private val calls = HashMap<Call, Keep>()

    @Volatile
    var stop: Stop? = null
        private set

    /** A file failed: the other lanes stop. */
    @Volatile
    var failed = false
        private set

    val isStopped: Boolean get() = stop != null || failed

    fun stop(reason: Stop) = lock.withLock {
        val current = stop
        if (current == null || reason > current) stop = reason
        cancelCalls()
    }

    fun fail() = lock.withLock {
        failed = true
        cancelCalls()
    }

    private fun cancelCalls() {
        for ((call, keep) in calls) if (interrupts(keep)) call.cancel()
        changed.signalAll()
    }

    private fun interrupts(keep: Keep): Boolean = when (keep) {
        Keep.NOTHING -> isStopped
        Keep.UPLOAD_CREATION -> stop == Stop.CANCEL || stop == Stop.CLEAR
        Keep.TRANSFER_CREATION -> stop == Stop.CLEAR
    }

    fun check() {
        if (isStopped) throw Stopped()
    }

    fun sleep(ms: Long) {
        val end = now() + ms
        lock.withLock {
            while (!isStopped) {
                val left = end - now()
                if (left <= 0) break
                changed.await(left, TimeUnit.MILLISECONDS)
            }
        }
        check()
    }

    fun <T> track(call: Call, keep: Keep, block: () -> T): T {
        lock.withLock {
            if (interrupts(keep)) throw Stopped()
            calls[call] = keep
        }
        try {
            return block()
        } finally {
            lock.withLock { calls.remove(call) }
        }
    }
}
