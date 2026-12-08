package xyz.cdr.builderlauncher.podcasts

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import xyz.cdr.builderlauncher.MainActivity
import xyz.cdr.builderlauncher.backup.AccountSync
import xyz.cdr.builderlauncher.media.ActiveMediaRegistry
import xyz.cdr.builderlauncher.media.BuilderMediaSessionService
import xyz.cdr.builderlauncher.media.MediaKind

object PodcastPlaybackService {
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
                .putExtra(BuilderMediaSessionService.EXTRA_MEDIA_KIND, MediaKind.PODCAST.name)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
