package io.github.ivanerricis.easysend.server

import java.net.IDN

/** Turns what the person typed into an origin. */
sealed interface ServerAddress {
    data class Ok(val origin: String) : ServerAddress

    data object Invalid : ServerAddress

    data object HttpNotAllowed : ServerAddress

    companion object {
        private val withScheme = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*)://(.*)$")
        private val hostAndPort = Regex("^(\\[[0-9a-fA-F:.]+]|[^\\[\\]:]+)(?::(\\d{1,5}))?$")
        private val label = Regex("^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$")

        /** [allowLocalHttp]: debug builds may use `http://localhost`. */
        fun parse(input: String, allowLocalHttp: Boolean): ServerAddress {
            val text = input.trim()
            if (text.isEmpty() || text.any { it.isWhitespace() }) return Invalid
            val match = withScheme.find(text)
            val scheme = match?.groupValues?.get(1)?.lowercase() ?: "https"
            if (scheme != "https" && scheme != "http") return Invalid
            val authority = (match?.groupValues?.get(2) ?: text).takeWhile { it !in "/?#\\" }
            if ('@' in authority) return Invalid
            val parts = hostAndPort.find(authority) ?: return Invalid
            val host = normalizeHost(parts.groupValues[1]) ?: return Invalid
            val port = parts.groupValues[2].toIntOrNull()
            if (port != null && port !in 1..65535) return Invalid
            if (scheme == "http" && !(allowLocalHttp && host == "localhost")) return HttpNotAllowed
            val defaultPort = if (scheme == "https") 443 else 80
            val suffix = if (port == null || port == defaultPort) "" else ":$port"
            return Ok("$scheme://$host$suffix")
        }

        private fun normalizeHost(host: String): String? {
            if (host.startsWith("[")) return host.lowercase()
            val ascii = try {
                IDN.toASCII(host.removeSuffix("."))
            } catch (_: IllegalArgumentException) {
                return null
            }.lowercase()
            return ascii.takeIf { name -> name.length <= 253 && name.split('.').all { label.matches(it) } }
        }
    }
}
