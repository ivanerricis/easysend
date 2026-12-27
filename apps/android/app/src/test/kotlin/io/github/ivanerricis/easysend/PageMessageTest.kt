package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.bridge.PageMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PageMessageTest {
    @Test
    fun readsTheMessages() {
        assertEquals(PageMessage.Hello, PageMessage.parse("""{"type":"hello","v":1}"""))
        assertEquals(PageMessage.Pick("7", folder = true), PageMessage.parse("""{"type":"pick","request":"7","kind":"folder"}"""))
        assertEquals(PageMessage.Retry(emptyList()), PageMessage.parse("""{"type":"retry"}"""))
        assertEquals(PageMessage.Retry(listOf("a")), PageMessage.parse("""{"type":"retry","files":["a"]}"""))
        assertEquals(
            PageMessage.Theme(0xFF09090B.toInt(), dark = true),
            PageMessage.parse("""{"type":"theme","background":"#09090b","dark":true}"""),
        )
        val start = PageMessage.parse("""{"type":"start","create":{},"files":["a","b"],"chunkSize":26214400}""")
        assertEquals(listOf("a", "b"), (start as PageMessage.Start).files)
        assertEquals(26214400L, start.chunkSize)
    }

    @Test
    fun ignoresWhatIsMalformed() {
        for (data in listOf(
            "",
            "[]",
            "\"hello\"",
            """{"type":"unknown"}""",
            """{"type":"hello","v":2}""",
            """{"type":"pick","request":1,"kind":"files"}""",
            """{"type":"start","create":{},"files":[],"chunkSize":1}""",
            """{"type":"start","create":{},"files":[1],"chunkSize":1}""",
            """{"type":"start","create":{},"files":["a"],"chunkSize":0}""",
            """{"type":"retry","files":"a"}""",
            """{"type":"theme","background":"red","dark":true}""",
            """{"type":"share"}""",
        )) {
            assertNull(data, PageMessage.parse(data))
        }
    }
}
