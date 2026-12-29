package io.github.ivanerricis.easysend.auth

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject
import java.security.GeneralSecurityException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.PublicKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/** A passkey of this phone. The private key is in the Android Keystore, under the same [id]. */
data class Passkey(
    /** Credential id, base64url. */
    val id: String,
    val origin: String,
    val userHandle: String,
    val userName: String,
)

/** The list of the passkeys and their keys, which never leave the secure hardware of the phone. */
class PasskeyStore(context: Context) {
    private val preferences = context.getSharedPreferences("passkeys", Context.MODE_PRIVATE)
    private val keys: KeyStore by lazy { KeyStore.getInstance(KEYSTORE).apply { load(null) } }

    fun of(origin: String): List<Passkey> = all().filter { it.origin == origin }

    /**
     * A key that signs once for each fingerprint, face or (from Android 11) PIN of the phone. Throws
     * without a screen lock, and on Android 10 without a fingerprint or a face.
     */
    fun createKey(id: String): PublicKey {
        val spec = KeyGenParameterSpec.Builder(alias(id), KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val either = KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
            spec.setUserAuthenticationParameters(0, either)
        }
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE)
        generator.initialize(spec.build())
        return generator.generateKeyPair().public
    }

    /** Ready for the prompt, or null when Android has thrown the key away (new fingerprint, lock removed). */
    fun signature(id: String): Signature? = try {
        (keys.getKey(alias(id), null) as? PrivateKey)?.let { key ->
            Signature.getInstance("SHA256withECDSA").apply { initSign(key) }
        }
    } catch (_: GeneralSecurityException) {
        null
    }

    /** One for each account of a server: the new one takes the place of the old one. */
    fun add(passkey: Passkey) {
        val (old, others) = all().partition { it.origin == passkey.origin && it.userHandle == passkey.userHandle }
        save(others + passkey)
        old.forEach { deleteKey(it.id) }
    }

    fun remove(id: String) {
        save(all().filter { it.id != id })
        deleteKey(id)
    }

    fun clear() = all().forEach { remove(it.id) }

    fun deleteKey(id: String) {
        try {
            keys.deleteEntry(alias(id))
        } catch (_: GeneralSecurityException) {
            // Nothing left to delete.
        }
    }

    private fun all(): List<Passkey> {
        val array = JSONArray(preferences.getString(LIST, null) ?: return emptyList())
        return List(array.length()) {
            val item = array.getJSONObject(it)
            Passkey(item.getString("id"), item.getString("origin"), item.getString("user"), item.getString("name"))
        }
    }

    private fun save(passkeys: List<Passkey>) {
        val array = JSONArray()
        for (it in passkeys) {
            array.put(
                JSONObject().put("id", it.id).put("origin", it.origin).put("user", it.userHandle).put("name", it.userName),
            )
        }
        preferences.edit { putString(LIST, array.toString()) }
    }

    private fun alias(id: String) = "passkey:$id"

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val LIST = "list"
    }
}
