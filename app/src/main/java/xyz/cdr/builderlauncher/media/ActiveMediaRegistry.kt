package xyz.cdr.builderlauncher.media

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class MediaKind {
    PODCAST,
    ARTICLE,
    VIDEO,
}

enum class MediaControlCommand {
    PLAY_PAUSE,
    SEEK_BACK,
    SEEK_FORWARD,
    SEEK_TO_POSITION,
    SEEK_NEXT_AS_SKIP,
    SEEK_PREV_AS_SKIP,
    STOP,
}

data class ActiveMediaMetadata(
    val kind: MediaKind,
    val title: String,
    val subtitle: String = "",
    val artworkUrl: String = "",
    val durationMs: Long = 0L,
)

data class ResolvedMediaMetadata(
    val title: String,
    val subtitle: String,
    val artworkUrl: String,
    val durationMs: Long,
)

object ActiveMediaRegistry {
    const val SKIP_INCREMENT_MS = 15_000L

    private val _active = MutableStateFlow<ActiveMediaMetadata?>(null)
    val active: StateFlow<ActiveMediaMetadata?> = _active.asStateFlow()

    val activeKind: MediaKind?
        get() = _active.value?.kind

    fun defaultLabel(kind: MediaKind): String = when (kind) {
        MediaKind.PODCAST -> "Podcast"
        MediaKind.ARTICLE -> "Saved Articles"
        MediaKind.VIDEO -> "Saved Videos"
    }

    fun activate(metadata: ActiveMediaMetadata) {
        val fallback = defaultLabel(metadata.kind)
        _active.value = ActiveMediaMetadata(
            kind = metadata.kind,
            title = metadata.title.trim().ifBlank { fallback },
            subtitle = metadata.subtitle.trim().ifBlank { fallback },
            artworkUrl = metadata.artworkUrl.trim(),
            durationMs = metadata.durationMs.coerceAtLeast(0L),
        )
    }

    fun activate(
        kind: MediaKind,
        title: String,
        subtitle: String = "",
        artworkUrl: String = "",
        durationMs: Long = 0L,
    ) {
        activate(
            ActiveMediaMetadata(
                kind = kind,
                title = title,
                subtitle = subtitle,
                artworkUrl = artworkUrl,
                durationMs = durationMs,
            ),
        )
    }

    fun updateMetadata(
        kind: MediaKind,
        title: String? = null,
        subtitle: String? = null,
        artworkUrl: String? = null,
        durationMs: Long? = null,
    ): Boolean {
        val current = _active.value ?: return false
        if (current.kind != kind) return false
        val fallback = defaultLabel(kind)
        _active.value = current.copy(
            title = title?.trim()?.ifBlank { current.title } ?: current.title.ifBlank { fallback },
            subtitle = subtitle?.trim()?.ifBlank { current.subtitle } ?: current.subtitle.ifBlank { fallback },
            artworkUrl = artworkUrl?.trim() ?: current.artworkUrl,
            durationMs = durationMs?.coerceAtLeast(0L) ?: current.durationMs,
        )
        return true
    }

    fun clearIfActive(kind: MediaKind): Boolean {
        if (_active.value?.kind != kind) return false
        _active.value = null
        return true
    }

    fun clear() {
        _active.value = null
    }

    fun resolveMetadata(
        primaryTitle: String? = null,
        primarySubtitle: String? = null,
        primaryArtworkUrl: String? = null,
        primaryDurationMs: Long = 0L,
        fallback: ActiveMediaMetadata? = _active.value,
    ): ResolvedMediaMetadata {
        val defaultTitle = fallback?.let { defaultLabel(it.kind) }.orEmpty()
        val resolvedTitle = primaryTitle?.trim().orEmpty()
            .ifBlank { fallback?.title?.trim().orEmpty() }
            .ifBlank { defaultTitle }
        val resolvedSubtitle = primarySubtitle?.trim().orEmpty()
            .ifBlank { fallback?.subtitle?.trim().orEmpty() }
            .ifBlank { defaultTitle }
        val resolvedArtwork = primaryArtworkUrl?.trim().orEmpty()
            .ifBlank { fallback?.artworkUrl?.trim().orEmpty() }
        val resolvedDuration = when {
            primaryDurationMs > 0L -> primaryDurationMs
            fallback != null && fallback.durationMs > 0L -> fallback.durationMs
            else -> 0L
        }
        return ResolvedMediaMetadata(
            title = resolvedTitle,
            subtitle = resolvedSubtitle,
            artworkUrl = resolvedArtwork,
            durationMs = resolvedDuration,
        )
    }

    fun skipDeltaMs(forward: Boolean, incrementMs: Long = SKIP_INCREMENT_MS): Long {
        val step = incrementMs.coerceAtLeast(0L)
        return if (forward) step else -step
    }

    fun clampedSeekTarget(currentMs: Long, deltaMs: Long, durationMs: Long): Long {
        val raw = currentMs + deltaMs
        return if (durationMs > 0L) raw.coerceIn(0L, durationMs) else raw.coerceAtLeast(0L)
    }

    fun commandSkipDeltaMs(
        command: MediaControlCommand,
        incrementMs: Long = SKIP_INCREMENT_MS,
    ): Long? = when (command) {
        MediaControlCommand.SEEK_BACK,
        MediaControlCommand.SEEK_PREV_AS_SKIP,
        -> skipDeltaMs(forward = false, incrementMs = incrementMs)

        MediaControlCommand.SEEK_FORWARD,
        MediaControlCommand.SEEK_NEXT_AS_SKIP,
        -> skipDeltaMs(forward = true, incrementMs = incrementMs)

        MediaControlCommand.PLAY_PAUSE,
        MediaControlCommand.SEEK_TO_POSITION,
        MediaControlCommand.STOP,
        -> null
    }

    fun supportedControlCommands(hasActiveMedia: Boolean): Set<MediaControlCommand> {
        if (!hasActiveMedia) return emptySet()
        return setOf(
            MediaControlCommand.PLAY_PAUSE,
            MediaControlCommand.SEEK_BACK,
            MediaControlCommand.SEEK_FORWARD,
            MediaControlCommand.SEEK_TO_POSITION,
            MediaControlCommand.SEEK_NEXT_AS_SKIP,
            MediaControlCommand.SEEK_PREV_AS_SKIP,
            MediaControlCommand.STOP,
        )
    }

    fun shouldKeepRunningOnTaskRemoved(isPlaying: Boolean, playWhenReady: Boolean): Boolean =
        isPlaying || playWhenReady
}
