package xyz.cdr.builderlauncher.videos

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import xyz.cdr.builderlauncher.media.ActiveMediaRegistry
import xyz.cdr.builderlauncher.media.BuilderMediaSessionService
import xyz.cdr.builderlauncher.media.MediaKind

class VideoPlaybackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == ACTION_STOP) {
            stop(this)
        } else {
            val title = intent.getStringExtra(EXTRA_TITLE).orEmpty()
            start(this, title)
        }
        stopSelf(startId)
        return START_NOT_STICKY
    }

    companion object {
        const val ACTION_STOP = "xyz.cdr.builderlauncher.videos.STOP"
        const val EXTRA_TITLE = "title"

        fun start(context: Context, title: String) {
            val playback = VideoMedia.player?.state?.value
            val picked = VideoMedia.player?.currentPicked()
            val resolvedTitle = title.ifBlank { playback?.title.orEmpty().ifBlank { Videos.TITLE } }
            val resolvedAuthor = playback?.author.orEmpty()
                .ifBlank { picked?.author.orEmpty() }
                .ifBlank { Videos.TITLE }
            val artworkUrl = picked?.thumbnailUrl.orEmpty()
            val durationMs = playback?.durationMs?.takeIf { it > 0L }
                ?: picked?.durationMs?.takeIf { it > 0L }
                ?: 0L
            ActiveMediaRegistry.activate(
                kind = MediaKind.VIDEO,
                title = resolvedTitle,
                subtitle = resolvedAuthor,
                artworkUrl = artworkUrl,
                durationMs = durationMs,
            )
            BuilderMediaSessionService.start(context)
        }

        fun stop(context: Context) {
            if (ActiveMediaRegistry.clearIfActive(MediaKind.VIDEO)) {
                BuilderMediaSessionService.stop(context)
            }
        }
    }
}
