package io.github.ivanerricis.easysend

import io.github.ivanerricis.easysend.auth.WebAuthn
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

class WebAuthnTest {
    private val origin = "https://send.example.com"
    private val keys = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }

    private fun createOptions(algorithm: Int = -7) = JSONObject(
        """{"challenge":"Y2hhbGxlbmdl","rp":{"id":"send.example.com","name":"EasySend"},
        "user":{"id":"dXNlci0x","name":"ada@example.com"},"pubKeyCredParams":[{"alg":$algorithm,"type":"public-key"}],
        "excludeCredentials":[{"id":"b2xk","type":"public-key"}]}""",
    )

    private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)

    @Test
    fun readsTheOptions() {
        val options = WebAuthn.parseCreate(createOptions())!!
        assertEquals("send.example.com", options.rpId)
        assertEquals("ada@example.com", options.userName)
        assertEquals(setOf("b2xk"), options.exclude)
        assertNull("only RSA", WebAuthn.parseCreate(createOptions(-257)))
        assertNull(WebAuthn.parseCreate(createOptions().put("challenge", "a\",\"origin\":\"x")))
        assertNull(WebAuthn.parseGet(JSONObject("""{"challenge":"YQ"}""")))
    }

    @Test
    fun onlyAnswersForItsOwnServer() {
        assertTrue(WebAuthn.isOwn("send.example.com", origin))
        assertTrue(WebAuthn.isOwn("localhost", "http://localhost:8080"))
        for (other in listOf("example.com", "evil.example", "", "send.example.com:443")) {
            assertFalse(other, WebAuthn.isOwn(other, origin))
        }
    }

    @Test
    fun describesTheNewKey() {
        val id = ByteArray(32) { it.toByte() }
        // Many keys: a coordinate can be shorter than 32 bytes or have a sign byte.
        repeat(300) {
            val key = keys.generateKeyPair().public as ECPublicKey
            val answer = WebAuthn.created(WebAuthn.parseCreate(createOptions())!!, origin, id, key)
            assertEquals(WebAuthn.encode(id), answer.getString("id"))
            val response = answer.getJSONObject("response")
            val client = JSONObject(String(WebAuthn.decode(response.getString("clientDataJSON"))))
            assertEquals("webauthn.create", client.getString("type"))
            assertEquals("Y2hhbGxlbmdl", client.getString("challenge"))
            assertEquals(origin, client.getString("origin"))

            val attestation = WebAuthn.decode(response.getString("attestationObject"))
            val authData = attestation.copyOfRange(attestation.size - 164, attestation.size)
            assertArrayEquals(sha256("send.example.com".toByteArray()), authData.copyOf(32))
            assertEquals(0x45, authData[32].toInt())
            assertArrayEquals(id, authData.copyOfRange(55, 87))
            assertEquals(key.w.affineX, java.math.BigInteger(1, authData.copyOfRange(97, 129)))
            assertEquals(key.w.affineY, java.math.BigInteger(1, authData.copyOfRange(132, 164)))
        }
    }

    @Test
    fun signsWhatTheServerChecks() {
        val pair = keys.generateKeyPair()
        val options = WebAuthn.parseGet(JSONObject("""{"challenge":"Y2hhbGxlbmdl","rpId":"send.example.com"}"""))!!
        val answer = WebAuthn.signed(options, origin, byteArrayOf(1), "dXNlci0x") { data ->
            Signature.getInstance("SHA256withECDSA").run {
                initSign(pair.private)
                update(data)
                sign()
            }
        }
        val response = answer.getJSONObject("response")
        val authData = WebAuthn.decode(response.getString("authenticatorData"))
        assertEquals(37, authData.size)
        assertEquals(0x05, authData[32].toInt())
        assertEquals("dXNlci0x", response.getString("userHandle"))
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(pair.public)
        verifier.update(authData + sha256(WebAuthn.decode(response.getString("clientDataJSON"))))
        assertTrue(verifier.verify(WebAuthn.decode(response.getString("signature"))))
    }
}
