package io.github.ivanerricis.easysend.auth

import android.app.AlertDialog
import android.content.Context
import io.github.ivanerricis.easysend.R
import org.json.JSONObject
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.security.SecureRandom

/** Codes of PROTOCOL.md: why there is no passkey to answer with. */
enum class PasskeyFailure(val code: String) {
    CANCELLED("cancelled"),
    DUPLICATE("duplicate"),
    ADDRESS("address"),
    NONE("none"),
    UNAVAILABLE("unavailable"),
    OTHER("other"),
}

sealed interface PasskeyAnswer {
    class Credential(val json: JSONObject) : PasskeyAnswer
    class Failed(val failure: PasskeyFailure) : PasskeyAnswer
}

/**
 * The app as the authenticator of its own pages. The passkeys of the system would need every server
 * to be public and known to Google (Digital Asset Links); these work with any server, but only here.
 */
class Passkeys(private val context: Context, private val store: PasskeyStore) {
    private val prompt = Prompt(context)

    fun create(json: JSONObject, origin: String, onAnswer: (PasskeyAnswer) -> Unit) {
        fun fail(failure: PasskeyFailure) = onAnswer(PasskeyAnswer.Failed(failure))
        val options = WebAuthn.parseCreate(json) ?: return fail(PasskeyFailure.OTHER)
        if (!WebAuthn.isOwn(options.rpId, origin)) return fail(PasskeyFailure.ADDRESS)
        val known = store.of(origin).any { it.id in options.exclude && it.userHandle == options.userHandle }
        if (known) return fail(PasskeyFailure.DUPLICATE)
        if (!context.hasScreenLock()) return fail(PasskeyFailure.UNAVAILABLE)

        val rawId = ByteArray(32).also(SecureRandom()::nextBytes)
        val id = WebAuthn.encode(rawId)
        val key = try {
            store.createKey(id)
        } catch (_: GeneralSecurityException) {
            return fail(PasskeyFailure.UNAVAILABLE)
        } catch (_: ProviderException) {
            return fail(PasskeyFailure.UNAVAILABLE)
        }
        val signature = store.signature(id)
        if (signature == null) {
            store.deleteKey(id)
            return fail(PasskeyFailure.UNAVAILABLE)
        }
        ask(R.string.passkey_create, origin, options.userName, signature) { answer ->
            if (answer is Answer.Yes) {
                store.add(Passkey(id, origin, options.userHandle, options.userName))
                onAnswer(PasskeyAnswer.Credential(WebAuthn.created(options, origin, rawId, key)))
            } else {
                store.deleteKey(id)
                fail(failureOf(answer))
            }
        }
    }

    fun get(json: JSONObject, origin: String, onAnswer: (PasskeyAnswer) -> Unit) {
        fun fail(failure: PasskeyFailure) = onAnswer(PasskeyAnswer.Failed(failure))
        val options = WebAuthn.parseGet(json) ?: return fail(PasskeyFailure.OTHER)
        if (!WebAuthn.isOwn(options.rpId, origin)) return fail(PasskeyFailure.ADDRESS)
        val passkeys = store.of(origin)
        if (passkeys.isEmpty()) return fail(PasskeyFailure.NONE)
        choose(passkeys) { passkey ->
            if (passkey == null) return@choose fail(PasskeyFailure.CANCELLED)
            val signature = store.signature(passkey.id)
            if (signature == null) {
                store.remove(passkey.id)
                return@choose fail(PasskeyFailure.NONE)
            }
            ask(R.string.passkey_sign_in, origin, passkey.userName, signature) { answer ->
                val ready = (answer as? Answer.Yes)?.signature ?: return@ask fail(failureOf(answer))
                val credential = try {
                    WebAuthn.signed(options, origin, WebAuthn.decode(passkey.id), passkey.userHandle) { data ->
                        ready.update(data)
                        ready.sign()
                    }
                } catch (_: GeneralSecurityException) {
                    return@ask fail(PasskeyFailure.OTHER)
                }
                onAnswer(PasskeyAnswer.Credential(credential))
            }
        }
    }

    fun forget(id: String, origin: String) {
        if (store.of(origin).any { it.id == id }) store.remove(id)
    }

    private fun failureOf(answer: Answer) = when (answer) {
        Answer.Cancelled -> PasskeyFailure.CANCELLED
        Answer.Impossible -> PasskeyFailure.UNAVAILABLE
        is Answer.Yes -> PasskeyFailure.OTHER
    }

    private fun ask(title: Int, origin: String, user: String, signature: java.security.Signature, onAnswer: (Answer) -> Unit) =
        prompt.ask(context.getText(title), "$user\n${origin.substringAfter("://")}", signature, onAnswer)

    /** Asks for the account when this phone has more than one on the server. */
    private fun choose(passkeys: List<Passkey>, onChoice: (Passkey?) -> Unit) {
        if (passkeys.size == 1) return onChoice(passkeys.single())
        AlertDialog.Builder(context)
            .setTitle(R.string.passkey_choose)
            .setItems(passkeys.map { it.userName }.toTypedArray()) { _, index -> onChoice(passkeys[index]) }
            .setNegativeButton(android.R.string.cancel) { _, _ -> onChoice(null) }
            .setOnCancelListener { onChoice(null) }
            .show()
    }
}
