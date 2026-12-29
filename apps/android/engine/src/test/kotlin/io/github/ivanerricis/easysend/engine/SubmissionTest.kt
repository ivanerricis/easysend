package io.github.ivanerricis.easysend.engine

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Uploads for an upload request: no account, a token on every call. */
class SubmissionTest {
    @get:Rule
    internal val harness = Harness()

    private val server get() = harness.server
    private val phone get() = harness.phone

    @Before
    fun signedOut() {
        server.loggedIn = false
    }

    private fun result() = synchronized(harness.events) {
        harness.events.last { it.getString("type") == "done" }.getJSONObject("result")
    }

    /** Every request about the draft and its files after the creation. */
    private fun requireToken() = server.hooks.add { request ->
        val path = request.url.encodedPath
        val needed = path.startsWith("/api/uploads") || path.contains("/submissions/")
        if (needed && request.headers["X-Submission-Token"] == null) server.error(500, "INTERNAL_ERROR") else null
    }

    @Test
    fun `sends the files without an account`() {
        requireToken()
        val manager = harness.manager()
        val a = phone.add("a.bin", 2500)
        val b = phone.add("b.bin", 10)
        manager.create(harness.submission(a, b))
        assertEquals(server.request, manager.status()!!.request)
        assertEquals(RunOutcome.DONE, manager.run())
        harness.assertStored(a, b)
        assertEquals(2, result().getInt("fileCount"))
        assertEquals(2510, result().getInt("totalBytes"))
        assertTrue(server.requests("POST /api/transfers").isEmpty())
    }

    @Test
    fun `goes on in a new process with the token it saved`() {
        requireToken()
        val a = phone.add("a.bin", 2500)
        val first = harness.manager()
        first.create(harness.submission(a))
        server.hooks.add { if (it.method == "PATCH") first.interrupt().let { null } else null }
        assertEquals(RunOutcome.INTERRUPTED, first.run())

        server.hooks.clear()
        requireToken()
        val second = harness.manager()
        assertEquals(server.request, second.status()!!.request)
        assertEquals(RunOutcome.DONE, second.run())
        harness.assertStored(a)
        assertEquals(1, server.requests("POST /api/r/").count { it.endsWith("/submissions") })
    }

    @Test
    fun `a lost answer to finalize is not an error`() {
        var lost = false
        server.hooks.add {
            if (it.url.encodedPath.endsWith("/finalize") && !lost) {
                lost = true
                server.serve(it)
                server.drop()
            } else {
                null
            }
        }
        val manager = harness.manager()
        manager.create(harness.submission(phone.add("a.bin", 2500)))
        assertEquals(RunOutcome.DONE, manager.run())
        assertEquals(1, result().getInt("fileCount"))
        assertEquals(2500, result().getInt("totalBytes"))
    }

    @Test
    fun `a closed request stops at once`() {
        val manager = harness.manager()
        server.hooks.add { if (it.method == "PATCH") server.requestClosed = "REQUEST_REVOKED"; null }
        manager.create(harness.submission(phone.add("a.bin", 2500)))
        assertEquals(RunOutcome.ERROR, manager.run())
        assertEquals("REQUEST_REVOKED", manager.status()!!.errorCode)
        assertEquals(1, server.requests("PATCH").size)
    }

    @Test
    fun `a token that is over stops the upload`() {
        val manager = harness.manager()
        server.hooks.add {
            if (it.method == "PATCH") server.error(404, "TRANSFER_NOT_FOUND") else null
        }
        manager.create(harness.submission(phone.add("a.bin", 2500)))
        assertEquals(RunOutcome.ERROR, manager.run())
        assertEquals("TRANSFER_NOT_FOUND", manager.status()!!.errorCode)
    }

    @Test
    fun `cancel deletes the draft with the token`() {
        val manager = harness.manager()
        server.hooks.add { if (it.method == "PATCH") manager.pause().let { null } else null }
        manager.create(harness.submission(phone.add("a.bin", 2500)))
        assertEquals(RunOutcome.IDLE, manager.run())
        assertEquals(1, server.transfers.size)
        manager.cancel()
        assertTrue(server.transfers.isEmpty())
        assertNull(manager.status())
    }

    @Test
    fun `an upload saved by 0 9 0 is a transfer`() {
        server.loggedIn = true
        val a = phone.add("a.bin", 10)
        harness.manager().create(harness.request(a))
        assertFalse(JSONObject(File(harness.directory, "upload.json").readText()).has("request"))
        val manager = harness.manager()
        assertNull(manager.status()!!.request)
        assertEquals(RunOutcome.DONE, manager.run())
    }
}
