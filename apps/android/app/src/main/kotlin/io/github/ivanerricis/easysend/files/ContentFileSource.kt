package io.github.ivanerricis.easysend.files

import android.content.ContentResolver
import android.content.res.AssetFileDescriptor
import androidx.core.net.toUri
import io.github.ivanerricis.easysend.engine.FileSource
import io.github.ivanerricis.easysend.engine.FileUnavailableException
import io.github.ivanerricis.easysend.engine.UploadFile
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream

class ContentFileSource(private val resolver: ContentResolver) : FileSource {
    override fun open(file: UploadFile, offset: Long): InputStream {
        var descriptor: AssetFileDescriptor? = null
        var opened = false
        try {
            descriptor = resolver.openAssetFileDescriptor(file.uri.toUri(), "r")
                ?: throw FileUnavailableException("The file cannot be opened")
            // -1 for pipes: then it is not a real file and its size is not known.
            val onDisk = descriptor.parcelFileDescriptor.statSize
            val size = descriptor.length.takeIf { it >= 0 } ?: onDisk
            if (size >= 0 && size != file.size) throw FileUnavailableException("The file has changed")
            val stream = FileInputStream(descriptor.fileDescriptor)
            val start = descriptor.startOffset + offset
            if (onDisk >= 0) stream.channel.position(start) else skip(stream, start)
            opened = true
            return DescriptorStream(stream, descriptor, file.size - offset)
        } catch (error: FileUnavailableException) {
            throw error
        } catch (error: IOException) {
            throw FileUnavailableException("The file cannot be read", error)
        } catch (error: RuntimeException) {
            // SecurityException when the permission is over; providers throw others too.
            throw FileUnavailableException("The file cannot be read", error)
        } finally {
            if (!opened) descriptor?.close()
        }
    }

    /** `skip` does not work on pipes: reads and throws away. */
    private fun skip(stream: InputStream, count: Long) {
        val buffer = ByteArray(64 * 1024)
        var left = count
        while (left > 0) {
            val read = stream.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt())
            if (read < 0) throw FileUnavailableException("The file is shorter than expected")
            left -= read
        }
    }

    /** Ends where the file ends (assets are slices of a bigger one) and closes the descriptor. */
    private class DescriptorStream(
        stream: InputStream,
        private val descriptor: AssetFileDescriptor,
        private var left: Long,
    ) : FilterInputStream(stream) {
        override fun read(): Int {
            if (left <= 0) return -1
            return super.read().also { if (it >= 0) left-- }
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (left <= 0) return -1
            val read = super.read(buffer, offset, minOf(left, length.toLong()).toInt())
            if (read > 0) left -= read
            return read
        }

        override fun skip(count: Long): Long =
            super.skip(minOf(count, left.coerceAtLeast(0))).also { left -= it }

        override fun available(): Int = minOf(super.available().toLong(), left.coerceAtLeast(0)).toInt()

        override fun markSupported(): Boolean = false

        override fun close() {
            try {
                super.close()
            } finally {
                descriptor.close()
            }
        }
    }
}
