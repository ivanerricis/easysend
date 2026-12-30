package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.bridge.PageMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PageMessageTest {
    @Test
    fun readsTheMessages() {
        assertEquals(PageMessage.Hello("u1"), PageMessage.parse("""{"type":"hello","v":1,"user":"u1"}"""))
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
    fun readsThePasskeysAndTheLock() {
        val create = PageMessage.parse("""{"type":"passkeyCreate","request":"1","options":{"challenge":"YQ"}}""")
        assertEquals("YQ", (create as PageMessage.PasskeyCreate).options.getString("challenge"))
        assertEquals(PageMessage.PasskeyForget("a"), PageMessage.parse("""{"type":"passkeyForget","credentialId":"a"}"""))
        assertNull(PageMessage.parse("""{"type":"passkeyGet","request":"1"}"""))
        assertEquals(PageMessage.Wifi(false), PageMessage.parse("""{"type":"wifi","enable":false}"""))
        assertEquals(PageMessage.Update, PageMessage.parse("""{"type":"update","url":"https://evil.example"}"""))
        assertEquals(PageMessage.Lock(null), PageMessage.parse("""{"type":"lock"}"""))
        assertEquals(PageMessage.Lock(true), PageMessage.parse("""{"type":"lock","enable":true}"""))
    }

    @Test
    fun readsTheMessagesOfAnUploadRequest() {
        assertEquals(PageMessage.HelloRequest("a_B-1"), PageMessage.parse("""{"type":"hello","v":2,"request":"a_B-1"}"""))
        val start = PageMessage.parse(
            """{"type":"start","submission":{"request":"a_B-1","body":{"name":"Ada"}},"files":["a"],"chunkSize":1}""",
        ) as PageMessage.Start
        assertEquals("a_B-1", start.request)
        assertEquals("Ada", start.create.getString("name"))
        for (data in listOf(
            """{"type":"hello","v":2,"request":"../transfers"}""",
            """{"type":"start","submission":{"request":"a/b","body":{}},"files":["a"],"chunkSize":1}""",
            """{"type":"start","submission":{"request":"a"},"files":["a"],"chunkSize":1}""",
        )) {
            assertNull(data, PageMessage.parse(data))
        }
    }

    @Test
    fun readsATextToSave() {
        val message = PageMessage.parse("""{"type":"saveText","name":"../codes.txt","text":"a\nb"}""")
        assertEquals("_codes.txt", (message as PageMessage.SaveText).name)
        assertEquals("a\nb", message.text)
        val long = "a".repeat(100 * 1024 + 1)
        assertNull(PageMessage.parse("""{"type":"saveText","name":"a.txt","text":"$long"}"""))
        assertNull(PageMessage.parse("""{"type":"saveText","name":"..","text":"a"}"""))
        assertNull(PageMessage.parse("""{"type":"saveText","name":"a.txt"}"""))
    }

    @Test
    fun ignoresWhatIsMalformed() {
        for (data in listOf(
            "",
            "[]",
            "\"hello\"",
            """{"type":"unknown"}""",
            """{"type":"hello","v":2,"user":"u1"}""",
            """{"type":"hello","v":1}""",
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
