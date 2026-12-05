package xyz.cdr.builderlauncher.read

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.R
import xyz.cdr.builderlauncher.backup.AccountSync
import xyz.cdr.builderlauncher.podcasts.PodcastPlaybackService
import xyz.cdr.builderlauncher.podcasts.Podcasts
import android.os.SystemClock

class ArticlePlaybackService : Service() {
    private var session: MediaSession? = null
    private var scope: CoroutineScope? = null
    private var title = ""
    private var ready = false
    private var inForeground = false
    private var lastTitle: String? = null
    private var lastPlaying: Boolean? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel(this)
        AccountSync.install(this)
        val created = MediaSession(this, "saved-articles")
        created.setSessionActivity(PodcastPlaybackService.nowPlayingIntent(this))
        created.setCallback(
            object : MediaSession.Callback() {
                override fun onPlay() {
                    ArticleMedia.player?.resume()
                    publish()
                }

                override fun onPause() {
                    ArticleMedia.player?.pause()
                    publish()
                    AccountSync.pulse()
                }

                override fun onStop() {
                    ArticleMedia.player?.pause()
                    AccountSync.pulse()
                    stopForegroundAndSelf()
                }

                override fun onSeekTo(pos: Long) {
                    ArticleMedia.player?.seekSession(pos)
                    publish()
                    AccountSync.pulse()
                }

                override fun onFastForward() = skip(forward = true)

                override fun onRewind() = skip(forward = false)

                override fun onSkipToNext() = skip(forward = true)

                override fun onSkipToPrevious() = skip(forward = false)
            },
        )
        created.isActive = true
        session = created
        val parent = SupervisorJob()
        val sc = CoroutineScope(Dispatchers.Main.immediate + parent)
        scope = sc
        sc.launch {
            ArticleMedia.player?.state?.collect { publish() }
        }
        sc.launch {
            var lastUpload = 0L
            while (isActive) {
                delay(Podcasts.POSITION_SYNC_MS)
                val now = SystemClock.elapsedRealtime()
                val playing = ArticleMedia.player?.state?.value?.playing == true
                if (!Podcasts.shouldUploadPlayback(lastUpload, now, playing)) continue
                lastUpload = now
                AccountSync.pulse()
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == ACTION_STOP) {
            ready = false
            ensureForeground()
            stopForegroundAndSelf()
            return START_NOT_STICKY
        }
        ready = true
        title = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { ArticleMedia.title }
        ensureForeground()
        val playback = ArticleMedia.player?.state?.value
        if (playback == null || playback.articleId.isNullOrBlank()) {
            ready = false
            stopForegroundAndSelf()
            return START_NOT_STICKY
        }
        publish()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        ready = false
        inForeground = false
        lastTitle = null
        lastPlaying = null
        scope?.cancel()
        scope = null
        Podcasts.releaseForegroundPlayback(
            stopForeground = { stopForeground(STOP_FOREGROUND_REMOVE) },
            release = {
                session?.isActive = false
                session?.release()
                session = null
            },
        )
        super.onDestroy()
    }

    private fun publish() {
        if (!ready) return
        val playback = ArticleMedia.player?.state?.value
        if (playback == null) {
            if (inForeground) stopForegroundAndSelf()
            return
        }
        val playing = playback.playing
        val active = !playback.articleId.isNullOrBlank()
        session?.setPlaybackState(
            PlaybackState.Builder()
                .setActions(Podcasts.mediaActions(playing))
                .setState(
                    when {
                        playing -> PlaybackState.STATE_PLAYING
                        active -> PlaybackState.STATE_PAUSED
                        else -> PlaybackState.STATE_STOPPED
                    },
                    playback.positionMs,
                    if (playing) playback.speed else 0f,
                )
                .build(),
        )
        session?.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title.ifBlank { Reads.SAVED_ARTICLES })
                .putString(MediaMetadata.METADATA_KEY_ARTIST, Reads.SAVED_ARTICLES)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, Reads.SAVED_ARTICLES)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, playback.durationMs)
                .build(),
        )
        if (!active) {
            stopForegroundAndSelf()
            return
        }
        updateNotification(playing)
    }

    private fun ensureForeground() {
        if (inForeground) return
        val playing = ArticleMedia.player?.state?.value?.playing == true
        val notif = notification(this, title, session, playing)
        if (Build.VERSION.SDK_INT >= 34) {
            ServiceCompat.startForeground(this, NOTIFY, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIFY, notif)
        }
        inForeground = true
        lastTitle = title
        lastPlaying = playing
    }

    private fun updateNotification(playing: Boolean) {
        if (!inForeground) {
            ensureForeground()
            return
        }
        if (title == lastTitle && playing == lastPlaying) return
        lastTitle = title
        lastPlaying = playing
        val notif = notification(this, title, session, playing)
        getSystemService(NotificationManager::class.java)?.notify(NOTIFY, notif)
    }

    private fun stopForegroundAndSelf() {
        if (!inForeground) ensureForeground()
        stopForeground(STOP_FOREGROUND_REMOVE)
        inForeground = false
        lastTitle = null
        lastPlaying = null
        stopSelf()
    }

    private fun skip(forward: Boolean) {
        ArticleMedia.player?.skipSession(Podcasts.mediaSkipMs(forward))
        publish()
    }

    companion object {
        const val ACTION_STOP = "xyz.cdr.builderlauncher.read.STOP"
        const val EXTRA_TITLE = "title"
        private const val CHANNEL = "saved-articles"
        private const val NOTIFY = 43

        fun start(context: Context, title: String) {
            val intent = Intent(context, ArticlePlaybackService::class.java).putExtra(EXTRA_TITLE, title)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, ArticlePlaybackService::class.java).setAction(ACTION_STOP)
            if (Podcasts.startsForegroundServiceToStop()) {
                ContextCompat.startForegroundService(context, intent)
            } else {
                context.stopService(intent)
            }
        }

        private fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val manager = context.getSystemService(NotificationManager::class.java)
            if (manager.getNotificationChannel(CHANNEL) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(CHANNEL, Reads.SAVED_ARTICLES, NotificationManager.IMPORTANCE_LOW),
                )
            }
        }

        private fun notification(context: Context, title: String, session: MediaSession?, playing: Boolean): Notification {
            ensureChannel(context)
            val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else {
                @Suppress("DEPRECATION")
                Notification.Builder(context)
            }
            val style = Notification.MediaStyle()
            if (session != null) style.setMediaSession(session.sessionToken)
            return builder
                .setSmallIcon(R.drawable.ic_launcher_fg)
                .setContentTitle(title.ifBlank { Reads.SAVED_ARTICLES })
                .setContentText(Reads.SAVED_ARTICLES)
                .setContentIntent(PodcastPlaybackService.nowPlayingIntent(context))
                .setOngoing(playing)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setStyle(style)
                .build()
        }
    }
}
