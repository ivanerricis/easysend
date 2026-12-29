package io.github.ivanerricis.easysend.server

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import io.github.ivanerricis.easysend.App
import io.github.ivanerricis.easysend.BuildConfig
import io.github.ivanerricis.easysend.MainActivity
import io.github.ivanerricis.easysend.R
import io.github.ivanerricis.easysend.ui.isNight
import io.github.ivanerricis.easysend.ui.padForSystemBars
import io.github.ivanerricis.easysend.ui.styleSystemBars
import java.util.concurrent.Executors

/** Asks for the address of the server. */
class ServerActivity : ComponentActivity() {
    private val app get() = application as App
    private val main = Handler(Looper.getMainLooper())
    private val checker = Executors.newSingleThreadExecutor()

    private lateinit var address: EditText
    private lateinit var error: TextView
    private lateinit var progress: View
    private lateinit var connect: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        styleSystemBars(isNight())
        setContentView(R.layout.activity_server)
        padForSystemBars(findViewById(R.id.root))
        address = findViewById(R.id.address)
        error = findViewById(R.id.error)
        progress = findViewById(R.id.progress)
        connect = findViewById(R.id.connect)

        if (savedInstanceState == null) address.setText(app.prefs.origin?.removePrefix("https://").orEmpty())
        connect.setOnClickListener { submit() }
        address.setOnEditorActionListener { _, action, key ->
            // Enter on a real keyboard comes without an action.
            val go = action == EditorInfo.IME_ACTION_GO || (key?.keyCode == KeyEvent.KEYCODE_ENTER && key.action == KeyEvent.ACTION_DOWN)
            if (go) submit()
            go
        }
        // Without a server there is nothing to go back to.
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(app.prefs.origin == null) {
                override fun handleOnBackPressed() = finishAffinity()
            },
        )
    }

    override fun onDestroy() {
        checker.shutdown()
        super.onDestroy()
    }

    private fun submit() {
        if (!connect.isEnabled) return
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(address.windowToken, 0)
        when (val parsed = ServerAddress.parse(address.text.toString(), BuildConfig.DEBUG)) {
            ServerAddress.Invalid -> showError(R.string.server_invalid)
            ServerAddress.HttpNotAllowed -> showError(R.string.server_http)
            is ServerAddress.Ok -> check(parsed.origin)
        }
    }

    private fun check(origin: String) {
        busy(true)
        error.visibility = View.GONE
        val userAgent = WebSettings.getDefaultUserAgent(this)
        checker.execute {
            val result = ServerCheck.check(origin, userAgent)
            main.post {
                if (isDestroyed) return@post
                busy(false)
                when (result) {
                    CheckResult.OK -> confirm(origin)
                    CheckResult.NO_ANSWER -> showError(R.string.server_no_answer)
                    CheckResult.NOT_EASYSEND -> showError(R.string.server_not_easysend)
                    CheckResult.CERTIFICATE -> showError(R.string.server_certificate)
                }
            }
        }
    }

    private fun confirm(origin: String) {
        val old = app.prefs.origin
        when {
            old == null || old == origin -> open(origin)
            app.uploads.manager.status() == null -> switchTo(origin)
            else -> AlertDialog.Builder(this)
                .setTitle(R.string.server_change_title)
                .setMessage(R.string.server_change_message)
                .setPositiveButton(R.string.server_change_confirm) { _, _ -> switchTo(origin) }
                .setNegativeButton(android.R.string.cancel, null)
                .show()
        }
    }

    /** Forgets everything about the old server before saving the new one. */
    private fun switchTo(origin: String) {
        busy(true)
        app.files.clear()
        app.shares.clear()
        app.passkeys.clear()
        app.uploads.command {
            clear()
            app.uploads.forgetIfGone()
            app.uploads.notifications.cancelAll()
            main.post {
                val cookies = CookieManager.getInstance()
                cookies.removeAllCookies {
                    cookies.flush()
                    WebStorage.getInstance().deleteAllData()
                    open(origin)
                }
            }
        }
    }

    private fun open(origin: String) {
        app.prefs.origin = origin
        if (isDestroyed) return
        startActivity(
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        )
        finish()
    }

    private fun busy(busy: Boolean) {
        connect.isEnabled = !busy
        address.isEnabled = !busy
        connect.setText(if (busy) R.string.server_connecting else R.string.server_connect)
        progress.visibility = if (busy) View.VISIBLE else View.INVISIBLE
    }

    private fun showError(message: Int) {
        error.setText(message)
        error.visibility = View.VISIBLE
    }
}
