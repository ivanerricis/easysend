package io.github.ivanerricis.easysend.engine

import mockwebserver3.RecordedRequest
import org.json.JSONArray
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

private val RecordedRequest.path get() = url.encodedPath
private fun RecordedRequest.isTus(verb: String) = method == verb && path.startsWith("/api/uploads")

class UploadManagerTest {
    @get:Rule
    internal val harness = Harness()

    private val server get() = harness.server
    private val phone get() = harness.phone

    private fun list(events: JSONArray) = (0 until events.length()).map { describe(events.getJSONObject(it)) }

    /** Holds the `nth` request that matches until released, then does `answer`. */
    private inner class Gate(
        private val nth: Int = 1,
        private val drop: Boolean = false,
        matches: (RecordedRequest) -> Boolean,
    ) {
        val reached = CountDownLatch(1)
        val release = CountDownLatch(1)
        private val seen = AtomicInteger()

        init {
            server.hooks.add { request ->
                if (!matches(request) || seen.incrementAndGet() != nth) {
                    null
                } else {
                    reached.countDown()
                    release.await(10, TimeUnit.SECONDS)
                    if (drop) server.drop() else server.serve(request)
                }
            }
        }

        fun waitReached() = check(reached.await(10, TimeUnit.SECONDS)) { "request never came" }
    }

    /** Runs `action` instead of serving the first request that matches. */
    private fun once(matches: (RecordedRequest) -> Boolean, action: (RecordedRequest) -> mockwebserver3.MockResponse) {
        val used = AtomicInteger()
        server.hooks.add { if (matches(it) && used.getAndIncrement() == 0) action(it) else null }
    }

    @Test
    fun `sends every file and finalizes with the events of the web runner`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        assertTrue(manager.create(harness.request(a)))
        assertFalse(manager.create(harness.request(a)))
        assertEquals("creating", manager.status()!!.phase)

        assertEquals(RunOutcome.DONE, manager.run())

        harness.assertStored(a)
        val summary = harness.summary().filterNot { it.startsWith("progress") }
        assertEquals(
            listOf(
                "files", "phase:creating", "transfer", "phase:uploading", "fileStatus:0:uploading",
                "fileStatus:0:uploaded", "phase:processing", "phase:finalizing", "done",
            ),
            summary,
        )
        assertEquals("progress:0:2500", harness.summary().last { it.startsWith("progress") })
        assertEquals("done", manager.status()!!.phase)
        assertEquals(2500L, manager.status()!!.sentBytes)
        assertTrue(manager.pendingFiles().isEmpty())
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(listOf("files", "transfer", "phase:finalizing", "done"), list(harness.manager(false).events()))

        manager.dismiss()
        assertNull(manager.status())
        assertEquals(0, harness.manager(false).events().length())
    }

    @Test
    fun `sends folders, three files at a time`() {
        val manager = harness.manager()
        val files = (1..6).map { phone.add("f$it.bin", 100 * it, if (it % 2 == 0) "dir/sub" else "") }
        manager.create(harness.request(*files.toTypedArray()))
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(*files.toTypedArray())
    }

    @Test
    fun `an empty file is complete with its creation`() {
        val manager = harness.manager()
        val empty = phone.add("empty", 0)
        manager.create(harness.request(empty))
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(empty)
        assertTrue(server.requests("PATCH").isEmpty())
    }

    @Test
    fun `resumes from the offset after an interrupt and in a new process`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 3500)
        manager.create(harness.request(a))
        val gate = Gate(nth = 2, drop = true) { it.isTus("PATCH") }
        val first = background { manager.run() }
        gate.waitReached()
        manager.interrupt()
        assertEquals(RunOutcome.INTERRUPTED, first.await())
        gate.release.countDown()

        val again = harness.manager(false)
        assertEquals("uploading", again.status()!!.phase)
        assertEquals(1000L, again.status()!!.sentBytes)
        assertEquals(
            listOf("files", "transfer", "phase:uploading", "fileStatus:0:uploading", "progress:0:1000"),
            list(again.events()),
        )
        assertEquals(listOf(a), again.pendingFiles())
        assertEquals(RunOutcome.DONE, again.run())
        harness.assertStored(a)
        assertEquals(1, server.requests("POST /api/uploads").size)
        assertEquals(1, server.requests("POST /api/transfers").count { !it.endsWith("finalize") })
    }

    @Test
    fun `events between events and setSink reach the new sink`() {
        val manager = harness.manager(false)
        manager.create(harness.request(phone.add("a.bin", 10)))
        val replay = list(manager.events())
        assertEquals(RunOutcome.DONE, manager.run())
        val later = mutableListOf<String>()
        manager.setSink { later.add(describe(it)) }
        assertEquals(listOf("files", "phase:creating"), replay)
        assertEquals("transfer", later.first())
        assertEquals("done", later.last())
    }

    @Test
    fun `a page loaded again gets what follows its events`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a.bin", 10)))
        manager.events()
        harness.events.clear()
        assertEquals(RunOutcome.DONE, manager.run())
        assertTrue(harness.events.isEmpty())
        val reloaded = mutableListOf<String>()
        manager.setSink { reloaded.add(describe(it)) }
        assertTrue("fileStatus:0:uploaded" in reloaded)
        assertEquals("done", reloaded.last())
    }

    @Test
    fun `lanes share one request for the CSRF token`() {
        val manager = harness.manager()
        val files = (1..4).map { phone.add("f$it", 2500) }.toTypedArray()
        manager.create(harness.request(*files))
        val patches = AtomicInteger()
        server.hooks.add { if (it.isTus("PATCH") && patches.incrementAndGet() <= 3) server.drop() else null }
        val run = background {
            manager.run()
        }
        waitFor("three lanes sending") { patches.get() >= 3 }
        manager.interrupt()
        run.await()
        var issued = 0
        server.hooks.add {
            if (it.path != "/api/auth/csrf") {
                null
            } else {
                synchronized(server) { server.csrf = "rotated-${++issued}" }
                Thread.sleep(100)
                server.serve(it)
            }
        }
        assertEquals(RunOutcome.DONE, harness.manager().run())
        assertEquals(1, issued)
        harness.assertStored(*files)
    }

    @Test
    fun `an old upload that cannot be deleted does not stop the end`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") && it.headers["Upload-Offset"] == "1000" }) {
            phone.content.remove(a.uri)
            server.error(409, "CONFLICT")
        }
        assertEquals(RunOutcome.ERROR, manager.run())
        once({ it.isTus("DELETE") }) { server.error(500, "INTERNAL_ERROR") }
        val other = phone.add("other.bin", 1200)
        assertTrue(manager.retry(listOf(other)))
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(2, server.requests("DELETE /api/uploads").size)
        harness.assertStored(other)
    }

    @Test
    fun `adopts the upload whose creation answer was lost`() {
        val manager = harness.manager()
        val a = phone.add("a:b.bin", 1500)
        manager.create(harness.request(a))
        once({ it.isTus("POST") }) {
            server.serve(it)
            server.drop()
        }
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(1, server.requests("POST /api/uploads").size)
        assertEquals(1, server.transfer.files.size)
        assertTrue(harness.errors().isEmpty())
    }

    @Test
    fun `an empty file already stored is not sent twice after a lost answer`() {
        val manager = harness.manager()
        val empty = phone.add("empty", 0)
        manager.create(harness.request(empty))
        once({ it.isTus("POST") }) {
            server.serve(it)
            server.drop()
        }
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(1, server.requests("POST /api/uploads").size)
        harness.assertStored(empty)
    }

    @Test
    fun `adopts the upload when the process died before saving its address`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        val gate = Gate(drop = true) { it.isTus("PATCH") }
        val first = background { manager.run() }
        gate.waitReached()
        manager.interrupt()
        first.await()
        gate.release.countDown()
        val kept = harness.log().readLines().filterNot { it.contains("\"url\"") }
        harness.log().writeText(kept.joinToString("") { "$it\n" })

        assertEquals(RunOutcome.DONE, harness.manager().run())
        assertEquals(1, server.requests("POST /api/uploads").size)
        harness.assertStored(a)
    }

    @Test
    fun `ignores a last line of the log cut in half`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        val gate = Gate(nth = 2, drop = true) { it.isTus("PATCH") }
        val first = background { manager.run() }
        gate.waitReached()
        manager.interrupt()
        first.await()
        gate.release.countDown()
        harness.log().appendText("{\"t\":\"off")

        val again = harness.manager()
        assertEquals(1000L, again.status()!!.sentBytes)
        assertEquals(RunOutcome.DONE, again.run())
        assertEquals("done", harness.manager(false).status()!!.phase)
    }

    @Test
    fun `a session over is an error that retry continues`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") && it.headers["Upload-Offset"] == "1000" }) {
            server.loggedIn = false
            server.serve(it)
        }
        assertEquals(RunOutcome.ERROR, manager.run())
        assertEquals("UNAUTHENTICATED", manager.status()!!.errorCode)
        assertEquals(1, harness.errors().size)
        assertEquals(0, harness.errors().single().getInt("index"))
        val replay = list(harness.manager(false).events())
        assertEquals(listOf("files", "transfer", "phase:uploading", "progress:0:1000", "error"), replay.filterNot { it.startsWith("fileStatus") })
        assertEquals(RunOutcome.ERROR, manager.run())

        server.loggedIn = true
        harness.events.clear()
        assertTrue(manager.retry(emptyList()))
        assertEquals("uploading", manager.status()!!.phase)
        assertEquals(listOf("files", "transfer", "phase:uploading"), harness.summary())
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(a)
        assertEquals(1, server.requests("POST /api/uploads").size)
    }

    @Test
    fun `fetches a new CSRF token once`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") }) {
            server.csrf = "token-2"
            server.serve(it)
        }
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(a)
        assertEquals(2, server.requests("GET /api/auth/csrf").size)
    }

    @Test
    fun `reads the offset again after a conflict`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") }) { server.error(409, "CONFLICT") }
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(1, server.requests("HEAD").size)
        harness.assertStored(a)
    }

    @Test
    fun `creates again an upload that expired`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") && it.headers["Upload-Offset"] == "1000" }) {
            server.transfer.uploads.clear()
            server.serve(it)
        }
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(2, server.requests("POST /api/uploads").size)
        harness.assertStored(a)
    }

    @Test
    fun `sends fewer files at a time when the disk is full`() {
        val manager = harness.manager()
        val files = (1..5).map { phone.add("f$it", 500) }
        manager.create(harness.request(*files.toTypedArray()))
        val open = { server.transfer.uploads.values.count { it.status == "in_progress" } }
        val refused = AtomicInteger()
        server.hooks.add {
            if (it.isTus("POST") && synchronized(server) { open() } >= 1) {
                refused.incrementAndGet()
                server.error(507, "INSUFFICIENT_DISK_SPACE")
            } else {
                null
            }
        }
        // Keeps the first upload open while the other lanes are refused.
        val gate = Gate { it.isTus("PATCH") }
        val run = background { manager.run() }
        gate.waitReached()
        waitFor("two files back in the queue") { harness.summary().count { it.endsWith(":queued") } >= 2 }
        gate.release.countDown()
        assertEquals(RunOutcome.DONE, run.await())
        assertTrue(refused.get() >= 6)
        harness.assertStored(*files.toTypedArray())
        assertTrue(harness.errors().isEmpty())
    }

    @Test
    fun `a disk full even for one file is an error`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a", 500)))
        server.hooks.add { if (it.isTus("POST")) server.error(507, "INSUFFICIENT_DISK_SPACE") else null }
        assertEquals(RunOutcome.ERROR, manager.run())
        assertEquals("INSUFFICIENT_DISK_SPACE", manager.status()!!.errorCode)
        // Three tries, then one more after waiting for the encryption.
        assertEquals(6, server.requests("POST /api/uploads").size)
    }

    @Test
    fun `waits for a server that does not answer`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        val statuses = mutableListOf<UploadStatus?>()
        manager.setStatusListener { synchronized(statuses) { statuses.add(it) } }
        val down = java.util.concurrent.atomic.AtomicBoolean(true)
        val failures = AtomicInteger()
        server.hooks.add {
            if (down.get() && it.path.startsWith("/api/uploads")) {
                if (failures.incrementAndGet() % 2 == 0) server.drop() else server.answer(503)
            } else {
                null
            }
        }
        val run = background { manager.run() }
        // The flag drops for a moment when another request, like reading the draft, is answered.
        waitFor("many tries") { failures.get() > 10 && manager.status()!!.waitingForNetwork }
        assertEquals("uploading", manager.status()!!.phase)
        down.set(false)
        assertEquals(RunOutcome.DONE, run.await())
        assertFalse(manager.status()!!.waitingForNetwork)
        assertTrue(synchronized(statuses) { statuses.any { it?.waitingForNetwork == true } })
        assertTrue(harness.errors().isEmpty())
        harness.assertStored(a)
    }

    @Test
    fun `goes on after a chunk cut in the middle`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") }) {
            val upload = server.transfer.uploads.values.single()
            upload.data.write(it.body!!.toByteArray(), 0, 400)
            server.drop()
        }
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(a)
    }

    @Test
    fun `finishes an upload left in progress with all its bytes`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 900)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") }) {
            server.transfer.uploads.values.single().data.write(it.body!!.toByteArray())
            server.drop()
        }
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(a)
    }

    @Test
    fun `asks for every file it cannot read and takes the replacements`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 1500)
        val b = phone.add("b.bin", 700, "dir")
        val c = phone.add("c.bin", 800)
        manager.create(harness.request(a, b, c))
        phone.content.remove(a.uri)
        phone.content.remove(b.uri)
        assertEquals(RunOutcome.ERROR, manager.run())
        val error = harness.errors().single().getJSONObject("error")
        assertEquals("UPLOAD_FAILED", error.getString("code"))
        assertEquals(0, error.getInt("status"))
        assertEquals("[0,1]", error.getJSONObject("details").getJSONArray("needsPick").toString())
        val files = harness.manager(false).events().getJSONObject(0).getJSONArray("files")
        assertTrue(files.getJSONObject(1).getBoolean("needsPick"))

        // Without a replacement it fails again: it is never left out.
        assertTrue(manager.retry(emptyList()))
        assertEquals(RunOutcome.ERROR, manager.run())

        val newA = phone.add("a.bin", 1500, uri = "content://new/a")
        val newB = phone.add("b.bin", 700, uri = "content://new/b")
        assertTrue(manager.retry(listOf(newA, newB)))
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(newA, newB.copy(path = "dir"), c)
    }

    @Test
    fun `a replacement that differs deletes the old upload`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") && it.headers["Upload-Offset"] == "1000" }) {
            phone.content.remove(a.uri)
            server.error(409, "CONFLICT")
        }
        assertEquals(RunOutcome.ERROR, manager.run())
        val other = phone.add("other.bin", 1200)
        assertTrue(manager.retry(listOf(other)))
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(1, server.requests("DELETE /api/uploads").size)
        assertEquals(1200L, manager.status()!!.totalBytes)
        harness.assertStored(other)
    }

    @Test
    fun `the same file picked again goes on only with the same date to the second`() {
        for ((before, after, resumes) in listOf(
            Triple(5_000L, 5_678L, true),
            Triple(5_000L, 6_000L, false),
            Triple(0L, 0L, false),
        )) {
            val manager = harness.manager()
            val deletes = server.requests("DELETE /api/uploads").size
            val a = phone.add("a$before-$after", 2500).copy(lastModified = before)
            manager.create(harness.request(a))
            once({ it.isTus("PATCH") && it.headers["Upload-Offset"] == "1000" }) {
                phone.content.remove(a.uri)
                server.error(409, "CONFLICT")
            }
            assertEquals(RunOutcome.ERROR, manager.run())
            val again = phone.add(a.name, 2500, uri = "content://new/$before-$after").copy(lastModified = after)
            assertTrue(manager.retry(listOf(again)))
            assertEquals(RunOutcome.DONE, manager.run())
            assertEquals(if (resumes) 0 else 1, server.requests("DELETE /api/uploads").size - deletes)
            val stored = server.transfers.values.last().files.single()
            assertArrayEquals(phone.content[again.uri], stored.data.toByteArray())
            manager.dismiss()
        }
    }

    @Test
    fun `a file shorter or longer than announced is unavailable`() {
        for (actual in listOf(1400, 1600)) {
            val manager = harness.manager()
            val a = phone.add("a$actual", 1500)
            phone.content[a.uri] = ByteArray(actual)
            manager.create(harness.request(a))
            assertEquals(RunOutcome.ERROR, manager.run())
            assertEquals("UPLOAD_FAILED", manager.status()!!.errorCode)
            assertFalse(manager.status()!!.waitingForNetwork)
            // The server never gets a file that looks complete.
            assertTrue(server.transfers.values.last().uploads.values.all { it.status == "in_progress" })
            manager.cancel()
        }
    }

    @Test
    fun `a file the server could not store is sent again`() {
        val manager = harness.manager()
        server.processingPolls = 2
        val a = phone.add("a:1", 500)
        val b = phone.add("b", 600)
        server.failEncryption.add("a_1")
        manager.create(harness.request(a, b))
        assertEquals(RunOutcome.ERROR, manager.run())
        assertEquals("UPLOAD_FAILED", manager.status()!!.errorCode)
        assertTrue("fileStatus:0:error" in harness.summary())
        assertTrue("fileStatus:0:error" in list(harness.manager(false).events()))
        assertEquals(listOf(a), manager.pendingFiles())
        manager.retry(emptyList())
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(3, server.requests("POST /api/uploads").size)
        assertEquals(listOf("a_1", "b"), server.transfer.files.map { it.name }.sorted())
    }

    @Test
    fun `deletes an upload nobody claims, which would block finalize`() {
        val manager = harness.manager()
        val a = phone.add("a", 500)
        manager.create(harness.request(a))
        once({ it.isTus("PATCH") }) {
            server.transfer.uploads["orphan"] = FakeUpload("orphan", "x", "", 10)
            server.serve(it)
        }
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(listOf("DELETE /api/uploads/orphan"), server.requests("DELETE"))
    }

    @Test
    fun `tries finalize again while the upload is incomplete`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a", 500)))
        val tries = AtomicInteger()
        server.hooks.add {
            if (it.path.endsWith("/finalize") && tries.incrementAndGet() < 4) {
                server.error(409, "UPLOAD_INCOMPLETE")
            } else {
                null
            }
        }
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(4, tries.get())
    }

    @Test
    fun `waits as long as Retry-After says`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a", 500)))
        once({ it.path == "/api/transfers" }) { server.error(429, "RATE_LIMITED", "Retry-After" to "1") }
        val start = System.currentTimeMillis()
        assertEquals(RunOutcome.DONE, manager.run())
        assertTrue(System.currentTimeMillis() - start >= 1000)
    }

    @Test
    fun `an error creating the transfer is shown and can be dismissed`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a", 5)))
        server.hooks.add { if (it.path == "/api/transfers") server.error(400, "VALIDATION_ERROR") else null }
        assertEquals(RunOutcome.ERROR, manager.run())
        assertEquals("VALIDATION_ERROR", manager.status()!!.errorCode)
        manager.dismiss()
        assertNull(manager.status())
    }

    @Test
    fun `pause stops at once and resume goes on from the offset`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 3500)
        manager.create(harness.request(a))
        val gate = Gate(nth = 2, drop = true) { it.isTus("PATCH") }
        val first = background { manager.run() }
        gate.waitReached()
        manager.dismiss()
        assertFalse(manager.resume())
        manager.pause()
        assertEquals(RunOutcome.IDLE, first.await())
        gate.release.countDown()
        assertEquals("paused", manager.status()!!.phase)
        assertEquals("paused", harness.manager(false).status()!!.phase)
        assertEquals(RunOutcome.IDLE, manager.run())
        harness.events.clear()
        assertTrue(manager.resume())
        assertEquals(listOf("phase:uploading"), harness.summary())
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(a)
    }

    @Test
    fun `pause and cancel work before the first run`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 1500)
        manager.create(harness.request(a))
        manager.pause()
        assertEquals("paused", manager.status()!!.phase)
        assertEquals(RunOutcome.IDLE, manager.run())
        assertTrue(manager.resume())
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(a)
        manager.dismiss()
        manager.create(harness.request(a))
        manager.cancel()
        assertNull(manager.status())
    }

    @Test
    fun `pause during a creation waits for its answer and keeps the address`() {
        val manager = harness.manager()
        val a = phone.add("a.bin", 1500)
        manager.create(harness.request(a))
        val gate = Gate { it.isTus("POST") }
        val first = background { manager.run() }
        gate.waitReached()
        manager.pause()
        assertTrue(manager.resume())
        val second = background { manager.run() }
        Thread.sleep(50)
        assertFalse(first.isDone)
        gate.release.countDown()
        assertEquals(RunOutcome.IDLE, first.await())
        assertEquals(RunOutcome.DONE, second.await())
        assertEquals(1, server.requests("POST /api/uploads").size)
        harness.assertStored(a)
    }

    @Test
    fun `interrupt wakes a wait for the network`() {
        val manager = UploadManager(
            harness.directory,
            okhttp3.OkHttpClient(),
            phone,
            FAST.copy(networkFirstWait = 60_000, networkMaxWait = 60_000),
        )
        manager.create(harness.request(phone.add("a", 5)))
        server.hooks.add { server.answer(502) }
        val run = background { manager.run() }
        waitFor("the wait") { manager.status()!!.waitingForNetwork }
        manager.interrupt()
        assertEquals(RunOutcome.INTERRUPTED, run.await())
        assertFalse(manager.status()!!.waitingForNetwork)
    }

    @Test
    fun `cancel deletes the draft and forgets the upload`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a.bin", 3500)))
        val gate = Gate(nth = 2, drop = true) { it.isTus("PATCH") }
        val run = background { manager.run() }
        gate.waitReached()
        manager.cancel()
        assertEquals(RunOutcome.IDLE, run.await())
        gate.release.countDown()
        assertNull(manager.status())
        assertTrue(server.transfers.isEmpty())
        assertEquals("reset", harness.summary().last())
        assertNull(harness.manager(false).status())
    }

    @Test
    fun `cancel while the draft is being created deletes it`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a.bin", 100)))
        val gate = Gate { it.path == "/api/transfers" }
        val run = background { manager.run() }
        gate.waitReached()
        manager.cancel()
        gate.release.countDown()
        assertEquals(RunOutcome.IDLE, run.await())
        assertTrue(server.transfers.isEmpty())
        assertNull(manager.status())
    }

    @Test
    fun `clear stops without using the network`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a.bin", 3500)))
        val gate = Gate(nth = 2, drop = true) { it.isTus("PATCH") }
        val run = background { manager.run() }
        gate.waitReached()
        val before = server.log.size
        manager.clear()
        assertEquals(RunOutcome.IDLE, run.await())
        assertEquals(before, server.log.size)
        gate.release.countDown()
        assertNull(manager.status())
        assertTrue(harness.directory.list()!!.isEmpty())
        assertTrue(manager.create(harness.request(phone.add("b", 1))))
        assertNotNull(manager.status())
    }

    @Test
    fun `refuses an upload address on another host`() {
        val manager = harness.manager()
        manager.create(harness.request(phone.add("a", 500)))
        server.hooks.add {
            if (it.isTus("POST")) server.answer(201, "", "Location" to "http://example.invalid/api/uploads/x") else null
        }
        assertEquals(RunOutcome.ERROR, manager.run())
        assertEquals("INTERNAL_ERROR", manager.status()!!.errorCode)
        assertTrue(server.requests("HEAD").isEmpty())
    }

    @Test
    fun `sends a thousand small files`() {
        val manager = harness.manager()
        val files = (1..1000).map { phone.add("file-$it.txt", it % 7) }.toTypedArray()
        manager.create(harness.request(*files))
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(1000, server.transfer.files.size)
        assertEquals(manager.status()!!.totalBytes, manager.status()!!.sentBytes)
        assertEquals("done", harness.manager(false).status()!!.phase)
    }
}
