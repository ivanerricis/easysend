package io.github.ivanerricis.easysend.bridge

import io.github.ivanerricis.easysend.web.ContentDisposition
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A message from the page, see PROTOCOL.md. */
sealed interface PageMessage {
    data class Hello(val user: String) : PageMessage

    /** The page of the upload request [request] is on screen. */
    data class HelloRequest(val request: String) : PageMessage
    data object Bye : PageMessage
    data class Pick(val request: String, val folder: Boolean) : PageMessage
    data class Start(
        val create: JSONObject,
        val files: List<String>,
        val chunkSize: Long,
        /** Token of the upload request, or null for a transfer. */
        val request: String? = null,
    ) : PageMessage
    data object Pause : PageMessage
    data object Resume : PageMessage
    data class Retry(val files: List<String>) : PageMessage
    data object Cancel : PageMessage
    data object Dismiss : PageMessage
    data class Share(val url: String, val title: String?) : PageMessage

    /** [background] is an opaque ARGB colour. */
    data class Theme(val background: Int, val dark: Boolean) : PageMessage
    data object Logout : PageMessage
    data object ChangeServer : PageMessage

    /** A text to save as a file; [name] is safe. Not a data class: the text must never be printed. */
    class SaveText(val name: String, val text: String) : PageMessage

    /** `options` of WebAuthn, in their JSON form. */
    class PasskeyCreate(val request: String, val options: JSONObject) : PageMessage
    class PasskeyGet(val request: String, val options: JSONObject) : PageMessage
    data class PasskeyForget(val credentialId: String) : PageMessage

    /** Asks for the state of the lock; [enable] changes it first. */
    data class Lock(val enable: Boolean?) : PageMessage

    /** Asks for the state of "only over Wi-Fi", now and at every change; [enable] changes it first. */
    data class Wifi(val enable: Boolean?) : PageMessage

    /** Installs the latest release. */
    data object Update : PageMessage

    companion object {
        private const val MAX_TEXT_BYTES = 100 * 1024
        private val requestToken = Regex("^[A-Za-z0-9_-]{1,200}$")
        private val colour = Regex("^#[0-9a-fA-F]{6}$")

        /** Null for anything unknown or malformed. */
        fun parse(data: String): PageMessage? {
            val json = try {
                JSONObject(data)
            } catch (_: JSONException) {
                return null
            }
            return when (json.opt("type")) {
                "hello" -> hello(json)
                "bye" -> Bye
                "pick" -> pick(json)
                "start" -> start(json)
                "pause" -> Pause
                "resume" -> Resume
                "retry" -> retry(json)
                "cancel" -> Cancel
                "dismiss" -> Dismiss
                "share" -> (json.opt("url") as? String)?.let { Share(it, json.opt("title") as? String) }
                "theme" -> theme(json)
                "logout" -> Logout
                "changeServer" -> ChangeServer
                "saveText" -> saveText(json)
                "passkeyCreate" -> passkey(json, ::PasskeyCreate)
                "passkeyGet" -> passkey(json, ::PasskeyGet)
                "passkeyForget" -> (json.opt("credentialId") as? String)?.let(::PasskeyForget)
                "wifi" -> Wifi(json.opt("enable") as? Boolean)
                "update" -> Update
                "lock" -> Lock(json.opt("enable") as? Boolean)
                else -> null
            }
        }

        private fun hello(json: JSONObject): PageMessage? = when ((json.opt("v") as? Number)?.toInt()) {
            1 -> (json.opt("user") as? String)?.let(::Hello)
            2 -> request(json)?.let(::HelloRequest)
            else -> null
        }

        /** It becomes part of an address. */
        private fun request(json: JSONObject): String? =
            (json.opt("request") as? String)?.takeIf(requestToken::matches)

        private fun pick(json: JSONObject): Pick? {
            val request = json.opt("request") as? String ?: return null
            return when (json.opt("kind")) {
                "files" -> Pick(request, folder = false)
                "folder" -> Pick(request, folder = true)
                else -> null
            }
        }

        private fun start(json: JSONObject): Start? {
            val submission = json.opt("submission") as? JSONObject
            val request = submission?.let { request(it) ?: return null }
            val create = (submission?.opt("body") ?: json.opt("create")) as? JSONObject ?: return null
            val files = ids(json.opt("files")) ?: return null
            val chunkSize = (json.opt("chunkSize") as? Number)?.toLong() ?: return null
            if (files.isEmpty() || chunkSize <= 0) return null
            return Start(create, files, chunkSize, request)
        }

        private fun retry(json: JSONObject): Retry? {
            if (!json.has("files")) return Retry(emptyList())
            return ids(json.opt("files"))?.let(::Retry)
        }

        private fun theme(json: JSONObject): Theme? {
            val background = (json.opt("background") as? String)?.takeIf(colour::matches) ?: return null
            val dark = json.opt("dark") as? Boolean ?: return null
            return Theme(background.substring(1).toInt(16) or (0xFF shl 24), dark)
        }

        private fun saveText(json: JSONObject): SaveText? {
            val name = (json.opt("name") as? String)?.let(ContentDisposition::sanitize) ?: return null
            val text = json.opt("text") as? String ?: return null
            if (text.length > MAX_TEXT_BYTES || text.toByteArray().size > MAX_TEXT_BYTES) return null
            return SaveText(name, text)
        }

        private fun passkey(json: JSONObject, create: (String, JSONObject) -> PageMessage): PageMessage? {
            val request = json.opt("request") as? String ?: return null
            return create(request, json.optJSONObject("options") ?: return null)
        }

        private fun ids(value: Any?): List<String>? {
            val array = value as? JSONArray ?: return null
            return List(array.length()) { array.opt(it) as? String ?: return null }
        }
    }
}
