package io.github.ivanerricis.easysend.files

import io.github.ivanerricis.easysend.engine.UploadFile

/** Files from the Share menu that wait for the send page. */
class PendingShares {
    private val files = mutableListOf<UploadFile>()

    @Synchronized
    fun add(added: List<UploadFile>) {
        files += added
    }

    /** Hands them over once. */
    @Synchronized
    fun take(): List<UploadFile> = files.toList().also { files.clear() }

    @Synchronized
    fun isEmpty(): Boolean = files.isEmpty()

    @Synchronized
    fun clear() = files.clear()
}
