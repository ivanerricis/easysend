package io.github.ivanerricis.easysend.work

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.annotation.RequiresApi
import io.github.ivanerricis.easysend.App
import io.github.ivanerricis.easysend.engine.RunOutcome

/** Android 14 and later: a user-initiated data transfer job. */
@RequiresApi(34)
class UploadJobService : JobService() {
    private val uploads get() = (application as App).uploads
    private var run: Uploads.Run? = null

    override fun onStartJob(params: JobParameters): Boolean {
        // The system wants the notification at once.
        setNotification(
            params,
            Notifications.PROGRESS_ID,
            uploads.notifications.progress(uploads.manager.status()),
            JOB_END_NOTIFICATION_POLICY_REMOVE,
        )
        run = uploads.startRun { outcome -> jobFinished(params, outcome == RunOutcome.INTERRUPTED) }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        if (!uploads.isActive(run)) return false
        if (params.stopReason == JobParameters.STOP_REASON_USER) {
            // Stopped by the person: paused, not interrupted.
            uploads.detach(run)
            uploads.manager.pause()
            return false
        }
        uploads.stop(run)
        if (params.stopReason == JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY) {
            uploads.notifications.waitingForNetwork()
        }
        return true
    }

    /** Nothing to do: a request that dies with the old network is sent again on the new one. */
    override fun onNetworkChanged(params: JobParameters) = Unit

    companion object {
        const val ID = 1

        fun schedule(context: Context, jobs: JobScheduler, uris: List<Uri>, bytesLeft: Long, wifiOnly: Boolean) {
            val builder = JobInfo.Builder(ID, ComponentName(context, UploadJobService::class.java))
                .setUserInitiated(true)
                .setRequiredNetworkType(if (wifiOnly) JobInfo.NETWORK_TYPE_UNMETERED else JobInfo.NETWORK_TYPE_ANY)
                .setEstimatedNetworkBytes(JobInfo.NETWORK_BYTES_UNKNOWN.toLong(), bytesLeft.coerceAtLeast(1))
            val clip = GrantedFiles.clip(uris)
            if (clip != null) builder.setClipData(clip, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            val scheduled = try {
                jobs.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS
            } catch (error: SecurityException) {
                // A permission is over: run anyway, the files that cannot be read become errors.
                Log.w("UploadJobService", "Read permission lost", error)
                builder.setClipData(null, 0)
                jobs.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS
            }
            // Refused (the app is not on screen): it is scheduled again the next time it is.
            if (!scheduled) Log.w("UploadJobService", "The system refused the job")
        }
    }
}
