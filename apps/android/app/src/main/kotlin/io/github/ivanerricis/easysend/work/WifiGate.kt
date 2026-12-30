package io.github.ivanerricis.easysend.work

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import io.github.ivanerricis.easysend.server.Prefs
import okhttp3.Interceptor
import okhttp3.RequestBody
import okhttp3.Response
import okio.Buffer
import okio.ForwardingSink
import okio.buffer
import java.io.IOException
import java.util.concurrent.CopyOnWriteArraySet

/**
 * "Only over Wi-Fi": the bytes of the files wait while the network is metered. Everything else, a
 * few KB, always goes. Called on the main thread, except [isClosed] and [interceptor].
 */
class WifiGate(context: Context, private val prefs: Prefs) {
    private val listeners = CopyOnWriteArraySet<() -> Unit>()

    /** Without a network it is false: that is another kind of wait. */
    @Volatile
    private var metered = false

    init {
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        metered = connectivity.getNetworkCapabilities(connectivity.activeNetwork)?.let(::isMetered) ?: false
        connectivity.registerDefaultNetworkCallback(
            object : ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) =
                    update(isMetered(capabilities))

                override fun onLost(network: Network) = update(false)
            },
            Handler(Looper.getMainLooper()),
        )
    }

    val isClosed get() = metered && prefs.wifiOnly

    var isEnabled: Boolean
        get() = prefs.wifiOnly
        set(value) {
            if (prefs.wifiOnly == value) return
            prefs.wifiOnly = value
            tell()
        }

    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    val interceptor = gate { isClosed }

    private fun update(value: Boolean) {
        if (metered == value) return
        metered = value
        tell()
    }

    private fun tell() = listeners.forEach { it() }

    private fun isMetered(capabilities: NetworkCapabilities) =
        !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)

    companion object {
        /**
         * Stops the bodies of the chunks while [isClosed], also halfway. For the engine it is a broken
         * network: it waits, asks the server how much arrived and goes on from there.
         */
        fun gate(isClosed: () -> Boolean) = object : Interceptor {
            override fun intercept(chain: Interceptor.Chain): Response {
                val request = chain.request()
                val body = request.body
                if (request.method != "PATCH" || body == null || body.contentLength() == 0L) return chain.proceed(request)
                check()
                return chain.proceed(request.newBuilder().patch(Gated(body)).build())
            }

            private fun check() {
                if (isClosed()) throw IOException("Waiting for Wi-Fi")
            }

            private inner class Gated(private val body: RequestBody) : RequestBody() {
                override fun contentType() = body.contentType()

                override fun contentLength() = body.contentLength()

                override fun isOneShot() = body.isOneShot()

                override fun writeTo(sink: okio.BufferedSink) {
                    val gated = object : ForwardingSink(sink) {
                        override fun write(source: Buffer, byteCount: Long) {
                            check()
                            super.write(source, byteCount)
                        }
                    }.buffer()
                    body.writeTo(gated)
                    // Not `close`: the sink belongs to the call.
                    gated.flush()
                }
            }
        }
    }
}
