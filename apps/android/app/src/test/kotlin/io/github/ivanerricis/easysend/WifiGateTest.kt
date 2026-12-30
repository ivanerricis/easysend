package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.work.WifiGate
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException

class WifiGateTest {
    @Volatile
    private var closed = false
    private val client = OkHttpClient.Builder().addInterceptor(WifiGate.gate { closed }).build()

    private fun withServer(block: (MockWebServer, Request.Builder) -> Unit) = MockWebServer().use { server ->
        server.start()
        repeat(4) { server.enqueue(MockResponse(code = 204)) }
        block(server, Request.Builder().url(server.url("/api/uploads/1")))
    }

    private fun Request.Builder.send() = client.newCall(build()).execute().use { it.code }

    @Test
    fun holdsOnlyTheBytesOfTheFiles() = withServer { server, request ->
        closed = true
        assertThrows(IOException::class.java) { request.patch(ByteArray(10).toRequestBody()).send() }
        assertEquals(204, request.head().send())
        assertEquals(204, request.delete().send())
        // The last request of a file, empty.
        assertEquals(204, request.patch(ByteArray(0).toRequestBody()).send())
        closed = false
        assertEquals(204, request.patch(ByteArray(10).toRequestBody()).send())
        assertEquals(4, server.requestCount)
        repeat(3) { server.takeRequest() }
        assertEquals(10L, server.takeRequest().bodySize)
    }

    @Test
    fun stopsHalfwayWithoutCancelling() = withServer { _, request ->
        var written = 0
        val body = object : RequestBody() {
            override fun contentType() = null

            override fun contentLength() = 10L * PIECE

            override fun isOneShot() = true

            override fun writeTo(sink: BufferedSink) = repeat(10) {
                if (it == 3) closed = true
                sink.write(ByteArray(PIECE))
                written++
            }
        }
        val call = client.newCall(request.patch(body).build())
        assertThrows(IOException::class.java) { call.execute() }
        // The engine takes a cancelled call for a stop.
        assertFalse(call.isCanceled())
        assertEquals(3, written)
    }

    private companion object {
        const val PIECE = 64 * 1024
    }
}
