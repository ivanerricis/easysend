package io.github.ivanerricis.easysend.engine

/** Every wait of the engine, in milliseconds. Tests shorten them. */
internal data class Timing(
    /** Waits before trying a failed tus request again, as in the web version. */
    val retryDelays: List<Long> = listOf(0, 1_000, 3_000, 5_000, 10_000, 20_000),
    val networkFirstWait: Long = 1_000,
    val networkMaxWait: Long = 30_000,
    val pollInterval: Long = 1_500,
    val pollMaxInterval: Long = 10_000,
    val pollMaxRetryWait: Long = 30_000,
    val progressInterval: Long = 100,
    val statusInterval: Long = 500,
    /** A longer `Retry-After` is shown as an error instead of being waited. */
    val maxRetryAfter: Long = 120_000,
)

internal fun now(): Long = System.nanoTime() / 1_000_000
