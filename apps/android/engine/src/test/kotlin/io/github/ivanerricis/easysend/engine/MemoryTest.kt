package io.github.ivanerricis.easysend.engine

import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.InputStream
import java.net.ServerSocket
import java.net.Socket
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlin.concurrent.thread

private const val SIZE = 200L * 1024 * 1024

/** The client hangs up when the test is over. */
private fun quietly(block: () -> Unit) {
    try {
        block()
    } catch (e: Exception) {
        // Nothing to answer.
    }
}

/** Zeros, counting what is taken from them. */
private class Counting(private var left: Long, val taken: AtomicLong, val largest: AtomicLong) : InputStream() {
    override fun read(): Int = if (left == 0L) -1 else 0.also { left -= 1 }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        largest.accumulateAndGet(len.toLong(), ::maxOf)
        if (left == 0L) return -1
        val n = minOf(len.toLong(), left).toInt()
        left -= n
        taken.addAndGet(n.toLong())
        return n
    }
}

/** A server that keeps nothing and can stop reading in the middle of a chunk. */
private class StallingServer : AutoCloseable {
    private val socket = ServerSocket(0)
    val stalled = CountDownLatch(1)
    val drain = CountDownLatch(1)
    val received = AtomicLong()
    val origin = "http://localhost:${socket.localPort}"

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) {
                val client = runCatching { socket.accept() }.getOrNull() ?: break
                thread(isDaemon = true) { quietly { client.use(::serve) } }
            }
        }
    }

    private fun line(input: InputStream): String? {
        val text = StringBuilder()
        while (true) {
            val c = input.read()
            if (c < 0) return null
            if (c == '\n'.code) return text.toString().trimEnd('\r')
            text.append(c.toChar())
        }
    }

    private fun serve(client: Socket) {
        val input = client.getInputStream()
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val request = line(input) ?: return
            var length = 0L
            while (true) {
                val header = line(input) ?: return
                if (header.isEmpty()) break
                if (header.startsWith("Content-Length:", true)) length = header.substringAfter(':').trim().toLong()
            }
            val (method, path) = request.split(' ')
            if (method == "PATCH") {
                stalled.countDown()
                drain.await()
            }
            var left = length
            while (left > 0) {
                val n = input.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
                if (n < 0) return
                left -= n
                if (method == "PATCH") received.addAndGet(n.toLong())
            }
            val (status, headers, body) = when {
                path.endsWith("csrf") -> Triple("200 OK", "", """{"csrfToken":"x"}""")
                path == "/api/transfers" -> Triple("201 Created", "", """{"id":"t"}""")
                path == "/api/uploads" -> Triple("201 Created", "Location: /api/uploads/u\r\n", "")
                method == "HEAD" -> Triple("200 OK", "Upload-Offset: 0\r\n", "")
                method == "PATCH" -> Triple("204 No Content", "Upload-Offset: $SIZE\r\n", "")
                path.endsWith("finalize") -> Triple("200 OK", "", """{"id":"t"}""")
                else -> Triple("200 OK", "", """{"uploads":[],"files":[]}""")
            }
            client.getOutputStream().write(
                "HTTP/1.1 $status\r\n${headers}Content-Length: ${body.length}\r\n\r\n$body".toByteArray(),
            )
        }
    }

    override fun close() {
        drain.countDown()
        socket.close()
    }
}

class MemoryTest {
    @Test
    fun `a large chunk is streamed, not held in memory`() {
        val directory = Files.createTempDirectory("engine").toFile()
        val taken = AtomicLong()
        val largest = AtomicLong()
        val source = FileSource { _, offset -> Counting(SIZE - offset, taken, largest) }
        StallingServer().use { server ->
            val manager = UploadManager(directory, OkHttpClient(), source, FAST)
            val file = UploadFile("u", "big", SIZE, "", 0, "")
            manager.create(UploadRequest(server.origin, JSONObject(), listOf(file), SIZE))
            val run = background { manager.run() }
            assertTrue(server.stalled.await(10, TimeUnit.SECONDS))
            var last = -1L
            while (taken.get() != last) {
                last = taken.get()
                Thread.sleep(300)
            }
            // What fits in the buffers of the sockets, nothing more.
            assertTrue("read ahead: $last", last < 32L * 1024 * 1024)
            server.drain.countDown()
            assertEquals(RunOutcome.DONE, run.await())
            assertEquals(SIZE, server.received.get())
            assertEquals(SIZE, taken.get())
            assertTrue(largest.get() <= 64 * 1024)
        }
        directory.deleteRecursively()
    }
}
