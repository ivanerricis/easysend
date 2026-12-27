package io.github.ivanerricis.easysend.files

import android.content.ActivityNotFoundException
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import io.github.ivanerricis.easysend.App
import org.json.JSONArray
import java.util.concurrent.Executors

/** The system pickers. Create it with the activity, before it is started. */
class FilePicker(private val activity: ComponentActivity) {
    private val app get() = activity.application as App
    private val main = Handler(Looper.getMainLooper())
    private val reader = Executors.newSingleThreadExecutor()

    /** Set while a picker is open or its files are read; lost with the activity, like the page. */
    private var pending: ((JSONArray, List<String>) -> Unit)? = null

    private val documents = activity.registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        read(uris.isEmpty()) {
            app.uploads.permissions.persist(uris)
            Documents(it.contentResolver).describe(uris)
        }
    }

    private val tree = activity.registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri: Uri? ->
        read(uri == null) {
            val folder = uri ?: return@read Picked(emptyList(), emptyList())
            app.uploads.permissions.persist(listOf(folder))
            Documents(it.contentResolver).walk(folder)
        }
    }

    fun pick(folder: Boolean, onPicked: (JSONArray, List<String>) -> Unit) {
        // One at a time: a second request gets nothing.
        if (pending != null) return onPicked(JSONArray(), emptyList())
        pending = onPicked
        try {
            if (folder) tree.launch(null) else documents.launch(arrayOf("*/*"))
        } catch (_: ActivityNotFoundException) {
            deliver(JSONArray(), emptyList())
        }
    }

    fun close() {
        pending = null
        reader.shutdown()
    }

    private fun read(cancelled: Boolean, block: (App) -> Picked) {
        if (pending == null) return
        if (cancelled) return deliver(JSONArray(), emptyList())
        val application = app
        reader.execute {
            val picked = block(application)
            main.post {
                if (pending != null) deliver(application.files.add(picked.files), picked.unreadable)
            }
        }
    }

    private fun deliver(files: JSONArray, unreadable: List<String>) {
        val callback = pending
        pending = null
        callback?.invoke(files, unreadable)
    }
}
