package io.github.ivanerricis.easysend.web

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts

/** The normal file inputs of the pages. Create it with the activity, before it is started. */
class FileChooser(activity: ComponentActivity) {
    private var callback: ValueCallback<Array<Uri>>? = null

    private val launcher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data.takeIf { result.resultCode == Activity.RESULT_OK }
        val clip = data?.clipData
        val uris = if (clip != null) {
            List(clip.itemCount) { clip.getItemAt(it).uri }
        } else {
            listOfNotNull(data?.data)
        }
        answer(uris.ifEmpty { null }?.toTypedArray())
    }

    fun show(onChosen: ValueCallback<Array<Uri>>, params: FileChooserParams) {
        // The page waits for an answer to every chooser.
        cancel()
        callback = onChosen
        if (params.mode == FileChooserParams.MODE_OPEN_FOLDER) {
            // The WebView lists the folder itself, from the address of its tree.
            launch(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE))
            return
        }
        val types = mimeTypes(params.acceptTypes)
        val intent = Intent(Intent.ACTION_GET_CONTENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(types.singleOrNull() ?: "*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
        if (types.size > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
        launch(intent)
    }

    private fun launch(intent: Intent) {
        try {
            launcher.launch(intent)
        } catch (_: ActivityNotFoundException) {
            cancel()
        }
    }

    fun cancel() = answer(null)

    private fun answer(uris: Array<Uri>?) {
        val current = callback
        callback = null
        current?.onReceiveValue(uris)
    }

    /** `accept` holds MIME types and extensions; one that is unknown allows every file. */
    private fun mimeTypes(accept: Array<String>): List<String> {
        val entries = accept.flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }
        val types = entries.map { entry ->
            if (entry.startsWith(".")) {
                MimeTypeMap.getSingleton().getMimeTypeFromExtension(entry.drop(1)) ?: return emptyList()
            } else {
                entry
            }
        }
        return types.distinct()
    }
}
