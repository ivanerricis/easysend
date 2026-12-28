package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.server.CheckResult
import io.github.ivanerricis.easysend.server.ServerAddress
import io.github.ivanerricis.easysend.server.ServerCheck
import org.junit.Assert.assertEquals
import org.junit.Test

class ServerAddressTest {
    private fun origin(input: String, local: Boolean = false) =
        (ServerAddress.parse(input, local) as? ServerAddress.Ok)?.origin

    @Test
    fun addsHttpsAndDropsThePath() {
        assertEquals("https://example.com", origin("example.com"))
        assertEquals("https://example.com", origin("  HTTPS://Example.COM:443/anything?x=1#y "))
        assertEquals("https://example.com:8443", origin("example.com:8443/login"))
        assertEquals("https://[::1]:9000", origin("https://[::1]:9000/"))
        assertEquals("https://xn--bcher-kva.example", origin("bücher.example"))
    }

    @Test
    fun refusesWhatIsNotAnAddress() {
        for (input in listOf("", "  ", "ftp://example.com", "https://", "exa mple.com", "user@example.com", "example.com:99999", "a..b")) {
            assertEquals(input, ServerAddress.Invalid, ServerAddress.parse(input, false))
        }
    }

    @Test
    fun allowsHttpOnlyForLocalhostInDebug() {
        assertEquals("http://localhost:8080", origin("http://localhost:8080", local = true))
        assertEquals(ServerAddress.HttpNotAllowed, ServerAddress.parse("http://localhost:8080", false))
        assertEquals(ServerAddress.HttpNotAllowed, ServerAddress.parse("http://example.com", true))
    }

    @Test
    fun recognisesAServerFromItsHealth() {
        assertEquals(CheckResult.OK, ServerCheck.classify(200, """{"status":"ok","version":"1.0.0","db":"ok"}"""))
        assertEquals(CheckResult.NOT_EASYSEND, ServerCheck.classify(200, """{"status":"ok"}"""))
        assertEquals(CheckResult.NOT_EASYSEND, ServerCheck.classify(200, "<html></html>"))
        assertEquals(CheckResult.NOT_EASYSEND, ServerCheck.classify(301, ""))
        assertEquals(CheckResult.NO_ANSWER, ServerCheck.classify(530, ""))
    }
}
