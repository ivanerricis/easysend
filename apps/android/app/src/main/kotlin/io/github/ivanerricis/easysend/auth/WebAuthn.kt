package io.github.ivanerricis.easysend.auth

import org.json.JSONObject
import java.net.URI
import java.security.MessageDigest
import java.security.PublicKey
import java.security.interfaces.ECPublicKey
import java.util.Base64

/**
 * The answers of a WebAuthn authenticator (ES256, no attestation), as the server checks them. The key
 * and the person are the business of [Passkeys]. No Android types: unit tested.
 */
object WebAuthn {
    private const val USER_PRESENT = 0x01
    private const val USER_VERIFIED = 0x04
    private const val ATTESTED_DATA = 0x40
    private const val ES256 = -7

    private val base64url = Regex("^[A-Za-z0-9_-]{1,1400}$")

    /** What the page asks for; null fields never get here. */
    class CreateOptions(
        val challenge: String,
        val rpId: String,
        val userHandle: String,
        val userName: String,
        /** Credentials the account already has. */
        val exclude: Set<String>,
    )

    class GetOptions(val challenge: String, val rpId: String)

    fun parseCreate(json: JSONObject): CreateOptions? {
        val user = json.optJSONObject("user") ?: return null
        val algorithms = json.optJSONArray("pubKeyCredParams") ?: return null
        if ((0 until algorithms.length()).none { algorithms.optJSONObject(it)?.optInt("alg") == ES256 }) return null
        val exclude = json.optJSONArray("excludeCredentials")
        return CreateOptions(
            challenge = json.encoded("challenge") ?: return null,
            rpId = json.optJSONObject("rp")?.opt("id") as? String ?: return null,
            userHandle = user.encoded("id") ?: return null,
            userName = user.optString("name"),
            exclude = (0 until (exclude?.length() ?: 0)).mapNotNull { exclude?.optJSONObject(it)?.encoded("id") }.toSet(),
        )
    }

    fun parseGet(json: JSONObject): GetOptions? =
        GetOptions(json.encoded("challenge") ?: return null, json.opt("rpId") as? String ?: return null)

    /** The page may only ask about its own server: the origin is the one the app loaded. */
    fun isOwn(rpId: String, origin: String): Boolean = rpId.isNotEmpty() && rpId == URI(origin).host

    /** Answer of `navigator.credentials.create()`. */
    fun created(options: CreateOptions, origin: String, id: ByteArray, key: PublicKey): JSONObject {
        val attested = ByteArray(16) + byteArrayOf((id.size shr 8).toByte(), id.size.toByte()) + id + cose(key as ECPublicKey)
        val authData = authData(options.rpId, attested)
        // {"fmt": "none", "attStmt": {}, "authData": …}
        val attestation = byteArrayOf(0xa3.toByte()) +
            text("fmt") + text("none") +
            text("attStmt") + 0xa0.toByte() +
            text("authData") + byteArrayOf(0x59, (authData.size shr 8).toByte(), authData.size.toByte()) + authData
        return credential(id) {
            put("clientDataJSON", encode(clientData("webauthn.create", options.challenge, origin)))
            put("attestationObject", encode(attestation))
        }
    }

    /** Answer of `navigator.credentials.get()`; [sign] is SHA256withECDSA. */
    fun signed(
        options: GetOptions,
        origin: String,
        id: ByteArray,
        userHandle: String,
        sign: (ByteArray) -> ByteArray,
    ): JSONObject {
        val clientData = clientData("webauthn.get", options.challenge, origin)
        val authData = authData(options.rpId, ByteArray(0))
        val signature = sign(authData + sha256(clientData))
        return credential(id) {
            put("clientDataJSON", encode(clientData))
            put("authenticatorData", encode(authData))
            put("signature", encode(signature))
            put("userHandle", userHandle)
        }
    }

    fun encode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun decode(text: String): ByteArray = Base64.getUrlDecoder().decode(text)

    private fun JSONObject.encoded(name: String): String? = (opt(name) as? String)?.takeIf(base64url::matches)

    private fun credential(id: ByteArray, response: JSONObject.() -> Unit): JSONObject = JSONObject()
        .put("id", encode(id))
        .put("rawId", encode(id))
        .put("type", "public-key")
        .put("response", JSONObject().apply(response))

    /** Neither value needs escaping: base64url and a web origin. */
    private fun clientData(type: String, challenge: String, origin: String): ByteArray =
        """{"type":"$type","challenge":"$challenge","origin":"$origin","crossOrigin":false}""".toByteArray()

    /** The signature counter stays 0, "not supported": the key cannot be copied out of the phone. */
    private fun authData(rpId: String, attested: ByteArray): ByteArray {
        val flags = USER_PRESENT or USER_VERIFIED or (if (attested.isEmpty()) 0 else ATTESTED_DATA)
        return sha256(rpId.toByteArray()) + flags.toByte() + ByteArray(4) + attested
    }

    /** COSE key: {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}. */
    private fun cose(key: ECPublicKey): ByteArray =
        byteArrayOf(0xa5.toByte(), 0x01, 0x02, 0x03, 0x26, 0x20, 0x01) +
            byteArrayOf(0x21, 0x58, 0x20) + coordinate(key.w.affineX.toByteArray()) +
            byteArrayOf(0x22, 0x58, 0x20) + coordinate(key.w.affineY.toByteArray())

    /** 32 bytes: a `BigInteger` adds a sign byte or drops the zeros in front. */
    private fun coordinate(bytes: ByteArray): ByteArray {
        val digits = if (bytes.size > 32) bytes.copyOfRange(bytes.size - 32, bytes.size) else bytes
        return ByteArray(32 - digits.size) + digits
    }

    /** CBOR text of at most 23 bytes. */
    private fun text(value: String): ByteArray = byteArrayOf((0x60 + value.length).toByte()) + value.toByteArray()

    private fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)
}
