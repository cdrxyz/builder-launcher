package xyz.cdr.builderlauncher.read

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import xyz.cdr.builderlauncher.media.ActiveMediaRegistry
import xyz.cdr.builderlauncher.media.BuilderMediaSessionService
import xyz.cdr.builderlauncher.media.MediaKind

class ArticlePlaybackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == ACTION_STOP) {
            stop(this)
        } else {
            val title = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { ArticleMedia.title }
            start(this, title)
        }
        stopSelf(startId)
        return START_NOT_STICKY
    }

    companion object {
        const val ACTION_STOP = "xyz.cdr.builderlauncher.read.STOP"
        const val EXTRA_TITLE = "title"

        fun start(context: Context, title: String) {
            val resolvedTitle = title.ifBlank { ArticleMedia.title.ifBlank { Reads.SAVED_ARTICLES } }
            val durationMs = ArticleMedia.player?.state?.value?.durationMs ?: 0L
            ActiveMediaRegistry.activate(
                kind = MediaKind.ARTICLE,
                title = resolvedTitle,
                subtitle = Reads.SAVED_ARTICLES,
                durationMs = durationMs,
            )
            BuilderMediaSessionService.start(context)
        }

        fun stop(context: Context) {
            if (ActiveMediaRegistry.clearIfActive(MediaKind.ARTICLE)) {
                BuilderMediaSessionService.stop(context)
            }
        }
    }
}
