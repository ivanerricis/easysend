package io.github.ivanerricis.easysend.auth

import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import java.security.Signature

/** Whether the phone has a PIN, a pattern or a password: without one nothing can be asked. */
fun Context.hasScreenLock(): Boolean = getSystemService(KeyguardManager::class.java).isDeviceSecure

/** How a request to the person ended. */
sealed interface Answer {
    /** [signature] is the one given, now able to sign once. */
    class Yes(val signature: Signature?) : Answer
    data object Cancelled : Answer

    /** Nothing to ask with, for example no fingerprint on Android 10. */
    data object Impossible : Answer
}

/**
 * The system dialog for fingerprint, face or PIN of the phone. With a [signature] only the strong
 * ones count, and Android 10 cannot take the PIN.
 */
class Prompt(private val context: Context) {
    fun ask(title: CharSequence, text: CharSequence?, signature: Signature?, onAnswer: (Answer) -> Unit) {
        val executor = context.mainExecutor
        val builder = BiometricPrompt.Builder(context).setTitle(title)
        if (text != null) builder.setDescription(text)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val biometric = if (signature != null) Authenticators.BIOMETRIC_STRONG else Authenticators.BIOMETRIC_WEAK
            builder.setAllowedAuthenticators(biometric or Authenticators.DEVICE_CREDENTIAL)
        } else if (signature != null) {
            builder.setNegativeButton(context.getText(android.R.string.cancel), executor) { _, _ ->
                onAnswer(Answer.Cancelled)
            }
        } else {
            @Suppress("DEPRECATION")
            builder.setDeviceCredentialAllowed(true)
        }
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) =
                onAnswer(Answer.Yes(result.cryptoObject?.signature))

            override fun onAuthenticationError(code: Int, message: CharSequence?) = onAnswer(
                when (code) {
                    BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS,
                    BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT,
                    BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL,
                    -> Answer.Impossible
                    else -> Answer.Cancelled
                },
            )
        }
        val prompt = builder.build()
        if (signature == null) {
            prompt.authenticate(CancellationSignal(), executor, callback)
        } else {
            prompt.authenticate(BiometricPrompt.CryptoObject(signature), CancellationSignal(), executor, callback)
        }
    }
}
