package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.update.Release
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReleaseTest {
    private val releases = "https://github.com/ivanerricis/easysend/releases"

    @Test
    fun readsTheVersionFromTheRedirect() {
        val release = Release.of("$releases/tag/v0.12.3", releases)!!
        assertEquals(1203, release.code)
        assertEquals("$releases/download/v0.12.3/easysend-0.12.3.apk", release.apkUrl(releases))
        for (other in listOf(
            null,
            releases,
            "$releases/tag/v0.12",
            "$releases/tag/v0.12.3-beta",
            "$releases/tag/v0.12.3/../../x",
            "https://evil.example/releases/tag/v9.9.9",
        )) {
            assertNull(other, Release.of(other, releases))
        }
    }

    @Test
    fun readsTheChecksum() {
        val sum = "0123456789abcdef".repeat(4)
        assertEquals(sum, Release.sha256("$sum  easysend-1.0.0.apk\n", "easysend-1.0.0.apk"))
        assertNull(Release.sha256("$sum  easysend-1.0.1.apk\n", "easysend-1.0.0.apk"))
        assertNull(Release.sha256("<html>", "easysend-1.0.0.apk"))
    }
}
