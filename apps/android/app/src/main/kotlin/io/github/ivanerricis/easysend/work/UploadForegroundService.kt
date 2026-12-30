package io.github.ivanerricis.easysend.work

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import io.github.ivanerricis.easysend.App

/** Android 10 to 13: a foreground service with the CPU and the Wi-Fi kept awake. */
class UploadForegroundService : Service() {
    private val uploads get() = (application as App).uploads
    private var run: Uploads.Run? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var lastStartId = 0

    /** Waiting for Wi-Fi can last all day: the phone may sleep. The network wakes it. */
    private val onWifi: () -> Unit = {
        if (uploads.isActive(run)) {
            if (uploads.wifi.isClosed) releaseLocks() else if (wakeLock == null) acquireLocks()
            uploads.refreshProgress()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    // Already here, so that stopping the service before its first command does not crash the app.
    override fun onCreate() {
        super.onCreate()
        goForeground()
        uploads.wifi.addListener(onWifi)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        if (!goForeground()) {
            // Taken up again when the app is on screen.
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (!uploads.isActive(run)) {
            if (!uploads.wifi.isClosed) acquireLocks()
            var started: Uploads.Run? = null
            started = uploads.startRun {
                if (run === started) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    // Not when a newer start is on its way: it has to reach the service.
                    stopSelf(lastStartId)
                }
            }
            run = started
        }
        // Started again with the same clip, and so with the same permissions.
        return START_REDELIVER_INTENT
    }

    override fun onDestroy() {
        uploads.wifi.removeListener(onWifi)
        uploads.stop(run)
        releaseLocks()
        super.onDestroy()
    }

    private fun goForeground(): Boolean = try {
        startForeground(
            Notifications.PROGRESS_ID,
            uploads.notifications.progress(uploads.manager.status()),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
        )
        true
    } catch (error: IllegalStateException) {
        // Android 12: a service restarted in the background may not be allowed in the foreground.
        Log.w("UploadService", "Foreground refused", error)
        false
    }

    private fun acquireLocks() {
        releaseLocks()
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "easysend:upload")
            .apply {
                setReferenceCounted(false)
                // Longer than any upload, so that a bug cannot keep the phone awake for ever.
                acquire(MAX_AWAKE_MS)
            }
        wifiLock = applicationContext.getSystemService(WifiManager::class.java)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "easysend:upload")
            .apply {
                setReferenceCounted(false)
                acquire()
            }
    }

    private fun releaseLocks() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wifiLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        wifiLock = null
    }

    companion object {
        private const val MAX_AWAKE_MS = 12 * 60 * 60 * 1000L

        fun start(context: Context, uris: List<Uri>) {
            val intent = Intent(context, UploadForegroundService::class.java)
            GrantedFiles.clip(uris)?.let {
                intent.clipData = it
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            try {
                context.startForegroundService(intent)
            } catch (error: IllegalStateException) {
                // Not allowed in the background (Android 12): started again when the app is on screen.
                Log.w("UploadService", "The system refused the service", error)
            } catch (error: SecurityException) {
                Log.w("UploadService", "Read permission lost", error)
                context.startForegroundService(Intent(context, UploadForegroundService::class.java))
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, UploadForegroundService::class.java))
        }
    }
}
