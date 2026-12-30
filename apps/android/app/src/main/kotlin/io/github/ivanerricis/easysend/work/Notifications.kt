package io.github.ivanerricis.easysend.work

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import io.github.ivanerricis.easysend.MainActivity
import io.github.ivanerricis.easysend.R
import io.github.ivanerricis.easysend.engine.UploadStatus

/** Every notification of the app. */
class Notifications(private val context: Context, private val wifi: WifiGate) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    init {
        manager.createNotificationChannels(
            listOf(
                NotificationChannel(PROGRESS, context.getString(R.string.channel_upload), NotificationManager.IMPORTANCE_LOW),
                NotificationChannel(RESULT, context.getString(R.string.channel_result), NotificationManager.IMPORTANCE_DEFAULT),
            ),
        )
    }

    /** The one attached to the job or to the foreground service. */
    fun progress(status: UploadStatus?): Notification {
        val builder = builder(PROGRESS)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentTitle(context.getString(R.string.notification_uploading))
        if (status == null) return builder.setProgress(0, 0, true).build()
        val files = context.resources.getQuantityString(R.plurals.files, status.fileCount, status.fileCount)
        val percent = percent(status.sentBytes, status.totalBytes)
        val finishing = status.phase == "processing" || status.phase == "finalizing"
        val text = when {
            wifi.isClosed && !finishing -> context.getString(R.string.notification_waiting_wifi)
            status.waitingForNetwork -> context.getString(R.string.notification_waiting)
            finishing -> context.getString(R.string.notification_finishing, files)
            else -> context.getString(R.string.notification_progress, files, percent)
        }
        return builder.setContentText(text).setProgress(100, percent, finishing || status.phase == "creating").build()
    }

    fun updateProgress(status: UploadStatus) = manager.notify(PROGRESS_ID, progress(status))

    fun sent(fileCount: Int) = outcome(
        R.string.notification_sent,
        context.resources.getQuantityString(R.plurals.files, fileCount, fileCount),
    )

    fun failed(errorCode: String?) {
        val title = if (errorCode == "UNAUTHENTICATED") R.string.notification_sign_in else R.string.notification_stopped
        outcome(title, context.getString(R.string.notification_open))
    }

    /** The job was stopped, or not started, for want of a network it can use: the system starts it. */
    fun waitingForNetwork() {
        val notification = builder(PROGRESS)
            .setContentTitle(context.getString(R.string.notification_uploading))
            .setContentText(
                context.getString(if (wifi.isClosed) R.string.notification_waiting_wifi else R.string.notification_waiting),
            )
            .build()
        manager.notify(OUTCOME_ID, notification)
    }

    fun cancelOutcome() = manager.cancel(OUTCOME_ID)

    fun cancelAll() = manager.cancelAll()

    private fun outcome(title: Int, text: String) {
        val notification = builder(RESULT)
            .setContentTitle(context.getString(title))
            .setContentText(text)
            .setAutoCancel(true)
            .build()
        manager.notify(OUTCOME_ID, notification)
    }

    private fun builder(channel: String): Notification.Builder {
        val open = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        return Notification.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, flags))
    }

    companion object {
        const val PROGRESS_ID = 1
        private const val OUTCOME_ID = 2
        private const val PROGRESS = "upload"
        private const val RESULT = "result"

        private fun percent(sent: Long, total: Long): Int =
            if (total <= 0) 0 else (sent.toDouble() * 100 / total).toInt().coerceIn(0, 100)
    }
}
