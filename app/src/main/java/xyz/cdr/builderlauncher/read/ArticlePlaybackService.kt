package xyz.cdr.builderlauncher.read

import android.content.Context
import xyz.cdr.builderlauncher.media.ActiveMediaRegistry
import xyz.cdr.builderlauncher.media.BuilderMediaSessionService
import xyz.cdr.builderlauncher.media.MediaKind

object ArticlePlaybackService {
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
