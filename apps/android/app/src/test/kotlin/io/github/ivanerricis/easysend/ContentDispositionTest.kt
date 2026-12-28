package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.web.ContentDisposition
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ContentDispositionTest {
    @Test
    fun prefersTheUtf8Name() {
        val header = "attachment; filename=\"perche.pdf\"; filename*=UTF-8''perch%C3%A9%20+1.pdf"
        assertEquals("perché +1.pdf", ContentDisposition.fileName(header))
    }

    @Test
    fun readsThePlainName() {
        assertEquals("a \"b\".txt", ContentDisposition.fileName("attachment; filename=\"a \\\"b\\\".txt\""))
        assertEquals("a.txt", ContentDisposition.fileName("attachment; filename=a.txt"))
        assertNull(ContentDisposition.fileName("attachment"))
        assertNull(ContentDisposition.fileName(null))
    }

    @Test
    fun staysInsideTheFolder() {
        assertEquals("_.._etc", ContentDisposition.sanitize("../../etc"))
        assertNull(ContentDisposition.sanitize(".."))
        assertEquals(200, ContentDisposition.sanitize("a".repeat(300) + ".zip")?.length)
    }
}
