package io.github.ivanerricis.easysend.engine

/** Moving average of the speed over the last five seconds, as `metrics.ts`. */
internal class SpeedTracker {
    private val samples = ArrayDeque<Pair<Long, Long>>()

    /** Records the bytes sent in all at [time] (ms) and returns bytes per second. */
    fun add(time: Long, total: Long): Double {
        samples.addLast(time to total)
        // One sample older than the window stays, so that the average spans all of it.
        while (samples.size > 2 && samples[1].first <= time - WINDOW) samples.removeAt(0)
        val (start, first) = samples.first()
        if (time <= start) return 0.0
        return maxOf(0L, total - first) * 1000.0 / (time - start)
    }

    fun reset() = samples.clear()

    private companion object {
        const val WINDOW = 5000L
    }
}
