package xyz.cdr.builderlauncher.videos

import android.content.Context
import xyz.cdr.builderlauncher.media.ActiveMediaRegistry
import xyz.cdr.builderlauncher.media.BuilderMediaSessionService
import xyz.cdr.builderlauncher.media.MediaKind

object VideoPlaybackService {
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
