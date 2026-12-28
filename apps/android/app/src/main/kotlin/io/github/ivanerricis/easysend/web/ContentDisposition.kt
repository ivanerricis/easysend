package io.github.ivanerricis.easysend.web

import java.net.URLDecoder

/** The name of a download. `URLUtil.guessFileName` alone ignores `filename*`. */
object ContentDisposition {
    private const val MAX_LENGTH = 200
    private val extended = Regex("filename\\*\\s*=\\s*UTF-8'[^']*'([^;]+)", RegexOption.IGNORE_CASE)
    private val plain = Regex("filename\\s*=\\s*(?:\"((?:\\\\.|[^\"\\\\])*)\"|([^;]+))", RegexOption.IGNORE_CASE)

    fun fileName(header: String?): String? {
        if (header == null) return null
        extended.find(header)?.let { match ->
            decode(match.groupValues[1].trim())?.let(::sanitize)?.let { return it }
        }
        val match = plain.find(header) ?: return null
        val quoted = match.groupValues[1].replace(Regex("\\\\(.)"), "$1")
        return sanitize(quoted.ifEmpty { match.groupValues[2].trim() })
    }

    /** A name that stays inside the Downloads folder, or null when nothing is left. */
    fun sanitize(name: String): String? {
        val clean = name.map { if (it == '/' || it == '\\' || it.isISOControl()) '_' else it }
            .joinToString("")
            .trim()
            .trimStart('.')
        if (clean.length <= MAX_LENGTH) return clean.ifEmpty { null }
        val extension = clean.substringAfterLast('.', "").takeIf { it.length in 1..16 }
        return if (extension == null) clean.take(MAX_LENGTH) else clean.take(MAX_LENGTH - extension.length - 1) + ".$extension"
    }

    private fun decode(value: String): String? = try {
        // In this syntax a plus is a plus, not a space.
        URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
    } catch (_: IllegalArgumentException) {
        null
    }
}
