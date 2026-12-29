package io.github.ivanerricis.easysend.engine

import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.rules.ExternalResource
import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

internal val FAST = Timing(
    retryDelays = listOf(0, 5, 5, 5, 5, 5),
    networkFirstWait = 10,
    networkMaxWait = 40,
    pollInterval = 5,
    pollMaxInterval = 20,
    pollMaxRetryWait = 20,
)

internal class Phone : FileSource {
    val content = ConcurrentHashMap<String, ByteArray>()

    /** Content really there, when it is not what was announced. */
    val opened = ConcurrentHashMap<String, Int>()

    override fun open(file: UploadFile, offset: Long): InputStream {
        opened.merge(file.uri, 1, Int::plus)
        val bytes = content[file.uri] ?: throw FileUnavailableException("gone")
        return bytes.inputStream().also { it.skip(offset) }
    }

    fun add(name: String, size: Int, path: String = "", uri: String = "content://$path/$name"): UploadFile {
        content[uri] = ByteArray(size) { (it * 31 + name.hashCode()).toByte() }
        return UploadFile(uri, name, size.toLong(), "application/octet-stream", 1L, path)
    }
}

internal class Harness : ExternalResource() {
    val server = FakeServer()
    val phone = Phone()
    private val web = MockWebServer()
    lateinit var directory: File
    val events = mutableListOf<JSONObject>()

    override fun before() {
        directory = Files.createTempDirectory("engine").toFile()
        web.dispatcher = server
        web.start()
    }

    override fun after() {
        web.close()
        directory.deleteRecursively()
    }

    val origin: String get() = web.url("/").toString().removeSuffix("/")

    fun manager(listen: Boolean = true): UploadManager {
        val manager = UploadManager(directory, OkHttpClient(), phone, FAST)
        if (listen) manager.setSink { synchronized(events) { events.add(it) } }
        return manager
    }

    fun request(vararg files: UploadFile, chunk: Long = 1000) = UploadRequest(
        origin,
        JSONObject().put("mode", "link").put("expiresIn", "7d"),
        files.toList(),
        chunk,
    )

    fun submission(vararg files: UploadFile) = UploadRequest(
        origin,
        JSONObject().put("name", "Ada"),
        files.toList(),
        1000,
        server.request,
    )

    /** `type` or `type:detail` of every event. */
    fun summary(): List<String> = synchronized(events) { events.map(::describe) }

    fun errors(): List<JSONObject> =
        synchronized(events) { events.filter { it.getString("type") == "error" } }

    fun assertStored(vararg files: UploadFile) {
        val stored = server.transfer.files
        assertEquals(files.map { it.name }.sorted(), stored.map { it.name }.sorted())
        for (file in files) {
            val match = stored.single { it.name == file.name && it.path == file.path }
            assertArrayEquals(phone.content[file.uri], match.data.toByteArray())
        }
        assertEquals("active", server.transfer.status)
        assertTrue(server.transfer.uploads.values.all { it.status == "completed" })
    }

    fun log(): File = File(directory, "upload.log")
}

internal fun describe(event: JSONObject): String = when (val type = event.getString("type")) {
    "phase" -> "phase:" + event.getString("phase")
    "fileStatus" -> "fileStatus:${event.getInt("index")}:${event.getString("status")}"
    "progress" -> "progress:${event.getInt("index")}:${event.getLong("sent")}"
    else -> type
}

internal fun <T> background(block: () -> T): CompletableFuture<T> {
    val future = CompletableFuture<T>()
    Thread {
        try {
            future.complete(block())
        } catch (e: Throwable) {
            future.completeExceptionally(e)
        }
    }.start()
    return future
}

internal fun <T> CompletableFuture<T>.await(): T = get(20, TimeUnit.SECONDS)

internal fun waitFor(what: String, condition: () -> Boolean) {
    val end = System.currentTimeMillis() + 10_000
    while (!condition()) {
        check(System.currentTimeMillis() < end) { "Timed out waiting for $what" }
        Thread.sleep(5)
    }
}
