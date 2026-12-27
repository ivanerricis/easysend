package io.github.ivanerricis.easysend.web

/** Where an address may be opened. */
enum class Target { INSIDE, OUTSIDE, REFUSE }

/** Decides about the addresses the page wants to open. No Android types: unit tested. */
object PagePolicy {
    private val scheme = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*):")
    private val web = Regex("^(https?)://([^/?#\\\\]*)(.*)$", RegexOption.IGNORE_CASE)

    /** `scheme://host[:port]` in lower case without the default port, or null. */
    fun originOf(url: String): String? {
        val match = web.find(url) ?: return null
        val name = match.groupValues[1].lowercase()
        val authority = match.groupValues[2].lowercase()
        // `https://server@other.example` is not the server.
        if (authority.isEmpty() || '@' in authority) return null
        return "$name://" + authority.removeSuffix(if (name == "https") ":443" else ":80")
    }

    fun target(url: String, origin: String): Target {
        if (originOf(url) == origin) return Target.INSIDE
        return when (scheme.find(url)?.groupValues?.get(1)?.lowercase()) {
            "http", "https", "mailto", "tel" -> Target.OUTSIDE
            else -> Target.REFUSE
        }
    }

    /** True for the page that uploads, the root of the site. */
    fun isSendPage(url: String, origin: String): Boolean {
        if (originOf(url) != origin) return false
        val rest = web.find(url)?.groupValues?.get(3).orEmpty()
        return rest.substringBefore('?').substringBefore('#').let { it.isEmpty() || it == "/" }
    }

    /** True for an address that may be handed to the share sheet. */
    fun isWebUrl(url: String): Boolean = originOf(url) != null
}
