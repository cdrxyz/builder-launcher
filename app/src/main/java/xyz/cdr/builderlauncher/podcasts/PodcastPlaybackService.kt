package xyz.cdr.builderlauncher.podcasts

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import xyz.cdr.builderlauncher.MainActivity
import xyz.cdr.builderlauncher.backup.AccountSync
import xyz.cdr.builderlauncher.media.ActiveMediaRegistry
import xyz.cdr.builderlauncher.media.BuilderMediaSessionService
import xyz.cdr.builderlauncher.media.MediaKind

class PodcastPlaybackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        PodcastPlayer.attach(this)
        when (intent?.action) {
            ACTION_PAUSE -> pause(this)
            ACTION_PLAY -> {
                PodcastPlayer.resume()
                BuilderMediaSessionService.sync(this)
            }
            ACTION_STOP -> {
                PodcastPlayer.stop()
                AccountSync.pulse()
                stop(this)
            }
            ACTION_REWIND -> {
                PodcastPlayer.skip(Podcasts.mediaSkipMs(forward = false))
                AccountSync.pulse()
            }
            ACTION_FORWARD -> {
                PodcastPlayer.skip(Podcasts.mediaSkipMs(forward = true))
                AccountSync.pulse()
            }
            else -> {
                val showTitle = intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "Podcast" }
                val episodeTitle = intent?.getStringExtra(EXTRA_BODY).orEmpty()
                val artworkUrl = intent?.getStringExtra(EXTRA_ART).orEmpty()
                start(this, showTitle, episodeTitle, artworkUrl)
            }
        }
        stopSelf(startId)
        return START_NOT_STICKY
    }

    companion object {
        const val ACTION_PAUSE = "xyz.cdr.builderlauncher.podcasts.PAUSE"
        const val ACTION_PLAY = "xyz.cdr.builderlauncher.podcasts.PLAY"
        const val ACTION_STOP = "xyz.cdr.builderlauncher.podcasts.STOP"
        const val ACTION_REWIND = "xyz.cdr.builderlauncher.podcasts.REWIND"
        const val ACTION_FORWARD = "xyz.cdr.builderlauncher.podcasts.FORWARD"
        const val EXTRA_TITLE = "title"
        const val EXTRA_BODY = "body"
        const val EXTRA_ART = "art"

        fun start(context: Context, title: String, body: String, artworkUrl: String = "") {
            val showTitle = title.ifBlank { "Podcast" }
            val episodeTitle = body.ifBlank { showTitle }
            ActiveMediaRegistry.activate(
                kind = MediaKind.PODCAST,
                title = episodeTitle,
                subtitle = showTitle,
                artworkUrl = artworkUrl,
                durationMs = PodcastPlayer.state.value.durationMs,
            )
            BuilderMediaSessionService.start(context)
        }

        fun pause(context: Context) {
            PodcastPlayer.pause()
            AccountSync.pulse()
            if (ActiveMediaRegistry.activeKind == MediaKind.PODCAST) {
                BuilderMediaSessionService.sync(context)
            }
        }

        fun stop(context: Context) {
            if (ActiveMediaRegistry.clearIfActive(MediaKind.PODCAST)) {
                BuilderMediaSessionService.stop(context)
            }
        }

        fun nowPlayingIntent(context: Context): PendingIntent {
            return PendingIntent.getActivity(
                context,
                0,
                Intent(context, MainActivity::class.java)
                    .setAction(Podcasts.ACTION_NOW_PLAYING)
                    .putExtra(Podcasts.EXTRA_OPEN_NOW_PLAYING, true)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
