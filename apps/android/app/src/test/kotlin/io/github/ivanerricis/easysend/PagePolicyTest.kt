package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.web.PagePolicy
import io.github.ivanerricis.easysend.web.Target
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PagePolicyTest {
    private val origin = "https://send.example.com"

    private fun target(url: String) = PagePolicy.target(url, origin)

    @Test
    fun keepsTheServerInside() {
        assertEquals(Target.INSIDE, target("https://send.example.com/transfers?page=2"))
        assertEquals(Target.INSIDE, target("HTTPS://Send.Example.com:443"))
    }

    @Test
    fun opensTheRestOutside() {
        for (url in listOf(
            "http://send.example.com/",
            "https://send.example.com:8443/",
            "https://send.example.com.other.test/",
            "https://send.example.com@other.test/",
            "https://other.test\\@send.example.com/",
            "mailto:a@example.com",
            "tel:+390000000",
        )) {
            assertEquals(url, Target.OUTSIDE, target(url))
        }
    }

    @Test
    fun refusesOtherSchemes() {
        for (url in listOf("intent://x#Intent;end", "file:///etc/hosts", "javascript:alert(1)", "content://a/b", "about:blank", "x")) {
            assertEquals(url, Target.REFUSE, target(url))
        }
    }

    @Test
    fun knowsTheSendPage() {
        assertTrue(PagePolicy.isSendPage("$origin/", origin))
        assertTrue(PagePolicy.isSendPage("$origin/?shared=1", origin))
        assertFalse(PagePolicy.isSendPage("$origin/login", origin))
        assertFalse(PagePolicy.isSendPage("https://other.test/", origin))
    }
}
