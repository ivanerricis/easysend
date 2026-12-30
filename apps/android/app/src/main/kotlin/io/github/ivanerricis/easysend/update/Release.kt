package io.github.ivanerricis.easysend.update

/** A release of the project on GitHub. No Android types: unit tested. */
data class Release(val version: String) {
    /** As `versionCode` in build.gradle.kts. */
    val code: Int = version.split(".").fold(0) { code, part -> code * 100 + part.toInt() }

    val apkName get() = "easysend-$version.apk"

    fun apkUrl(releases: String) = "$releases/download/v$version/$apkName"

    companion object {
        private val number = Regex("^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{1,2})$")
        private val checksum = Regex("^([0-9a-f]{64}) [ *](\\S+)$")

        /** [location] is where `/releases/latest` redirects to: `<releases>/tag/v1.2.3`. */
        fun of(location: String?, releases: String): Release? {
            val version = location?.removePrefix("$releases/tag/v")?.takeIf { it != location } ?: return null
            return if (number.matches(version)) Release(version) else null
        }

        /** The SHA-256 of [name] in a file written by `sha256sum`. */
        fun sha256(file: String, name: String): String? =
            file.lineSequence().mapNotNull { checksum.find(it.trim()) }.firstOrNull { it.groupValues[2] == name }?.groupValues?.get(1)
    }
}
