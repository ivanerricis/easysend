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
    fun knowsThePublicDownloads() {
        assertTrue(PagePolicy.isDownload("$origin/api/downloads/abc/files/f1", origin))
        assertTrue(PagePolicy.isDownload("$origin/api/downloads/abc/zip", origin))
        assertTrue(PagePolicy.isDownload("$origin/api/downloads/abc/zip?selection=AQ", origin))
        for (url in listOf(
            "$origin/api/downloads/abc",
            "$origin/api/downloads/abc/unlock",
            "$origin/api/downloads/abc/files/",
            "$origin/api/downloads/abc/files/f1/more",
            "$origin/api/transfers/abc/zip",
            "$origin/d/abc?next=/api/downloads/abc/zip",
            "https://other.test/api/downloads/abc/zip",
        )) {
            assertFalse(url, PagePolicy.isDownload(url, origin))
        }
    }

    @Test
    fun opensOnlyPagesFromOutside() {
        for (path in listOf("", "/", "/d/a_B-1", "/r/abc", "/login?returnTo=%2Ftransfers%2F1", "/transfers/1", "/admin/storage")) {
            assertTrue(path, PagePolicy.isLinkable(origin + path, origin))
        }
        for (url in listOf(
            "$origin/api/downloads/abc/zip",
            "$origin/API/downloads/abc/zip",
            "$origin/%61pi/downloads/abc/zip",
            "$origin//api/downloads/abc/zip",
            "$origin/d/../api/downloads/abc/zip",
            "$origin/d\\..\\api",
            "https://other.test/d/abc",
            "javascript:alert(1)",
        )) {
            assertFalse(url, PagePolicy.isLinkable(url, origin))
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
