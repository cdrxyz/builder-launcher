package xyz.cdr.builderlauncher.clock

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import xyz.cdr.builderlauncher.R
import xyz.cdr.builderlauncher.backup.AccountSync

class ClockAlertService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP, ACTION_DISMISS -> {
                promoteForeground(minimalNotification(this))
                acknowledgeShowingAlarm()
                finishAlert()
                ClockScheduler.reconcile(this, ClockStore.get(this))
                return START_NOT_STICKY
            }
            ACTION_RUN_AGAIN -> {
                promoteForeground(minimalNotification(this))
                val store = ClockStore.get(this)
                val alert = store.snapshot().alert
                if (alert != null && alert.kind == ClockAlertKind.TIMER) {
                    store.setTimer(Clock.runAgain(alert, System.currentTimeMillis()))
                }
                finishAlert()
                ClockScheduler.reconcile(this, ClockStore.get(this))
                return START_NOT_STICKY
            }
            ACTION_SNOOZE -> {
                promoteForeground(minimalNotification(this))
                val store = ClockStore.get(this)
                val alert = store.snapshot().alert
                val alarm = alert?.alarmId?.let { id -> store.snapshot().alarms.find { it.id == id } }
                if (alarm != null) {
                    store.replaceAlarm(Clock.snooze(alarm, System.currentTimeMillis()))
                }
                finishAlert()
                ClockScheduler.reconcile(this, ClockStore.get(this))
                return START_NOT_STICKY
            }
        }
        val alert = ClockStore.get(this).snapshot().alert
        if (alert == null) {
            promoteForeground(minimalNotification(this))
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        promoteForeground(notification(this, alert))
        if (!ClockSoundPlayer.alerting) startTone()
        if (ClockAlertLock.shouldLaunch(true, ClockAlertLock.keyguardLocked(this))) {
            ClockAlertLock.tryLaunch(this)
        }
        return START_STICKY
    }

    private fun promoteForeground(notification: Notification) {
        if (Build.VERSION.SDK_INT >= 34) {
            ServiceCompat.startForeground(
                this,
                NOTIFY,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
        } else {
            startForeground(NOTIFY, notification)
        }
    }

    override fun onDestroy() {
        ClockSoundPlayer.stop()
        super.onDestroy()
    }

    private fun acknowledgeShowingAlarm() {
        val store = ClockStore.get(this)
        val alert = store.snapshot().alert ?: return
        if (alert.kind != ClockAlertKind.ALARM) return
        val alarm = store.snapshot().alarms.find { it.id == alert.alarmId } ?: return
        store.replaceAlarm(Clock.acknowledge(alarm, System.currentTimeMillis()))
    }

    private fun finishAlert() {
        ClockStore.get(this).setAlert(null)
        ClockSoundPlayer.stop()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun startTone() {
        ClockSoundPlayer.startAlert(this, AccountSync.stores(this).settings.settings.value.clockSound)
    }

    companion object {
        const val CHANNEL = "clock"
        const val NOTIFY = 7103
        const val ACTION_STOP = "xyz.cdr.builderlauncher.clock.STOP_ALERT"
        const val ACTION_DISMISS = "xyz.cdr.builderlauncher.clock.DISMISS_ALERT"
        const val ACTION_RUN_AGAIN = "xyz.cdr.builderlauncher.clock.RUN_AGAIN"
        const val ACTION_SNOOZE = "xyz.cdr.builderlauncher.clock.SNOOZE"
        const val EXTRA_ALERT = "clock_alert"

        fun start(context: Context) {
            ContextCompat.startForegroundService(
                context.applicationContext,
                Intent(context.applicationContext, ClockAlertService::class.java),
            )
        }

        fun stop(context: Context) {
            val app = context.applicationContext
            val intent = Intent(app, ClockAlertService::class.java).setAction(ACTION_STOP)
            runCatching { app.startService(intent) }
                .onFailure { ContextCompat.startForegroundService(app, intent) }
        }

        private fun minimalNotification(context: Context): Notification {
            ensureChannel(context)
            return NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_fg)
                .setContentTitle("Clock")
                .setSilent(true)
                .build()
        }

        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = context.getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(CHANNEL, "Clock", NotificationManager.IMPORTANCE_HIGH)
            channel.setSound(null, null)
            channel.enableVibration(true)
            channel.setBypassDnd(true)
            channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            nm.createNotificationChannel(channel)
        }

        fun notification(context: Context, alert: ClockAlert): Notification {
            ensureChannel(context)
            val open = activityIntent(context)
            val title = when (alert.kind) {
                ClockAlertKind.TIMER -> alert.label.ifBlank { "Time is up" }
                ClockAlertKind.ALARM -> alert.label.ifBlank { "Alarm" }
            }
            val body = when (alert.kind) {
                ClockAlertKind.TIMER -> Clock.formatTimer(alert.durationMs)
                ClockAlertKind.ALARM -> Clock.formatAlarm(alert.hour, alert.minute)
            }
            val builder = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_fg)
                .setContentTitle(title)
                .setContentText(body)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(open)
                .setFullScreenIntent(open, true)
                .setSound(null)
            if (alert.kind == ClockAlertKind.TIMER) {
                builder.addAction(0, "stop", serviceIntent(context, ACTION_STOP, 11))
                builder.addAction(0, "run again", serviceIntent(context, ACTION_RUN_AGAIN, 12))
            } else {
                builder.addAction(0, "dismiss", serviceIntent(context, ACTION_DISMISS, 13))
                builder.addAction(0, "snooze 8 min", serviceIntent(context, ACTION_SNOOZE, 14))
            }
            return builder.build()
        }

        private fun activityIntent(context: Context): PendingIntent {
            return PendingIntent.getActivity(
                context,
                0,
                ClockAlertLock.activityIntent(context),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun serviceIntent(context: Context, action: String, code: Int): PendingIntent {
            val intent = Intent(context, ClockAlertService::class.java).setAction(action)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(context, code, intent, flags)
            } else {
                PendingIntent.getService(context, code, intent, flags)
            }
        }
    }
}
