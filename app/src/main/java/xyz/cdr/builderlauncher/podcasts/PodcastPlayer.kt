package xyz.cdr.builderlauncher.podcasts

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File

data class PlaybackState(
    val episodeId: String? = null,
    val playing: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val speed: Float = 1.0f,
    val skipSilence: Boolean = Podcasts.DEFAULT_SKIP_SILENCE,
    val error: String? = null,
)

object PodcastPlayer {
    private var app: Context? = null
    private var player: ExoPlayer? = null
    private val _state = MutableStateFlow(PlaybackState())
    val state: StateFlow<PlaybackState> = _state.asStateFlow()
    var onProgress: ((String, Long, Long, Boolean) -> Unit)? = null
    var onCheckpoint: ((String, Long, Long) -> Unit)? = null
    var onError: ((String) -> Unit)? = null
    private val handler = Handler(Looper.getMainLooper())
    private var lastSavedAtElapsedMs = 0L
    private var lastSavedEpisodeId: String? = null
    private var lastSavedPositionMs = 0L
    private val tick = object : Runnable {
        override fun run() {
            val exo = player ?: return
            poll()
            if (player === exo && playing(exo)) handler.postDelayed(this, Podcasts.POSITION_PUBLISH_MS)
        }
    }

    fun attach(context: Context) {
        app = context.applicationContext
    }

    internal fun currentExoPlayer(): ExoPlayer? = player

    fun play(
        episode: PodcastEpisode,
        source: File?,
        startMs: Long = 0L,
        showTitle: String = "",
        artworkUrl: String = "",
    ) {
        val id = episode.id
        val current = _state.value
        if (current.episodeId == id && player != null) {
            if (!current.playing) resume()
            return
        }
        stopInternal(save = true, release = false)
        val exo = obtain() ?: return
        val uri = if (source != null && source.exists()) {
            Uri.fromFile(source)
        } else {
            Uri.parse(episode.enclosureUrl)
        }
        val resolvedTitle = episode.title.ifBlank { "Podcast" }
        val resolvedShow = showTitle.ifBlank { "Podcast" }
        val metadata = MediaMetadata.Builder()
            .setTitle(resolvedTitle)
            .setArtist(resolvedShow)
            .setAlbumTitle(resolvedShow)
            .apply {
                if (artworkUrl.isNotBlank()) setArtworkUri(Uri.parse(artworkUrl))
            }
            .build()
        val mediaItem = MediaItem.Builder()
            .setUri(uri)
            .setMediaMetadata(metadata)
            .build()
        exo.setMediaItem(mediaItem)
        exo.prepare()
        val start = startMs.coerceAtLeast(0L)
        if (start > 0L) runCatching { exo.seekTo(start) }
        applySpeed(exo, _state.value.speed)
        exo.skipSilenceEnabled = _state.value.skipSilence
        exo.playWhenReady = true
        _state.value = PlaybackState(
            episodeId = id,
            playing = false,
            positionMs = start,
            durationMs = episode.durationMs,
            speed = _state.value.speed,
            skipSilence = _state.value.skipSilence,
        )
        checkpoint(id, start, episode.durationMs)
        scheduleTick()
    }

    fun pause() {
        val exo = player ?: return
        stopTick()
        runCatching { exo.pause() }
        snapshot(playing = false, save = true)
    }

    fun resume() {
        val exo = player ?: return
        runCatching { exo.play() }
        snapshot(playing = true, save = false)
        scheduleTick()
    }

    fun toggle(episode: PodcastEpisode, source: File?, startMs: Long = 0L) {
        val current = _state.value
        if (current.episodeId == episode.id && player != null) {
            if (current.playing) pause() else resume()
        } else {
            play(episode, source, startMs)
        }
    }

    fun seek(positionMs: Long) {
        val exo = player ?: return
        val cap = durationOf(exo)
        runCatching { exo.seekTo(positionMs.coerceIn(0L, cap.coerceAtLeast(0L))) }
        snapshot(playing = playing(exo), save = true)
    }

    fun skip(deltaMs: Long) {
        seek(Podcasts.skip(_state.value.positionMs, _state.value.durationMs, deltaMs))
    }

    fun setSpeed(speed: Float) {
        val snapped = Podcasts.snapSpeed(speed)
        _state.value = _state.value.copy(speed = snapped)
        val exo = player ?: return
        applySpeed(exo, snapped)
    }

    fun setSkipSilence(enabled: Boolean) {
        _state.value = _state.value.copy(skipSilence = enabled)
        player?.skipSilenceEnabled = enabled
    }

    fun poll() {
        val exo = player ?: return
        val playingNow = playing(exo)
        snapshot(playing = playingNow, save = playingNow && dueForCheckpoint(exo))
    }

    fun persist() {
        val exo = player
        snapshot(playing = exo != null && playing(exo), save = true)
    }

    fun stop() {
        stopInternal(save = true, release = true)
    }

    private fun snapshot(playing: Boolean, save: Boolean) {
        val exo = player ?: return
        val id = _state.value.episodeId ?: return
        val pos = runCatching { exo.currentPosition }.getOrDefault(_state.value.positionMs).coerceAtLeast(0L)
        val dur = durationOf(exo).coerceAtLeast(_state.value.durationMs)
        val next = PlaybackState(id, playing, pos, dur, _state.value.speed, _state.value.skipSilence)
        if (!save && !Podcasts.shouldPublishPlayback(_state.value, next)) return
        _state.value = next
        if (save) {
            checkpoint(id, pos, dur)
            if (!playing) onProgress?.invoke(id, pos, dur, false)
        }
    }

    private fun dueForCheckpoint(exo: ExoPlayer): Boolean {
        val id = _state.value.episodeId ?: return false
        val pos = runCatching { exo.currentPosition }.getOrDefault(_state.value.positionMs).coerceAtLeast(0L)
        if (lastSavedEpisodeId != id) return true
        return Podcasts.shouldCheckpointPlayback(
            lastSavedAtElapsedMs = lastSavedAtElapsedMs,
            nowElapsedMs = SystemClock.elapsedRealtime(),
            lastSavedPositionMs = lastSavedPositionMs,
            positionMs = pos,
        )
    }

    private fun checkpoint(id: String, pos: Long, dur: Long) {
        onCheckpoint?.invoke(id, pos, dur)
        lastSavedEpisodeId = id
        lastSavedPositionMs = pos
        lastSavedAtElapsedMs = SystemClock.elapsedRealtime()
    }

    private fun scheduleTick() {
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, Podcasts.POSITION_PUBLISH_MS)
    }

    private fun stopTick() {
        handler.removeCallbacks(tick)
    }

    private fun stopInternal(save: Boolean, release: Boolean) {
        if (save) runCatching { snapshot(playing = false, save = true) }
        val exo = player
        if (release) {
            player = null
            stopTick()
            runCatching { exo?.release() }
        } else {
            runCatching { exo?.stop() }
            runCatching { exo?.clearMediaItems() }
        }
        _state.value = PlaybackState(speed = _state.value.speed, skipSilence = _state.value.skipSilence)
    }

    private fun abandon(exo: ExoPlayer, error: String? = null) {
        if (player === exo) {
            player = null
            stopTick()
        }
        runCatching { exo.release() }
        _state.value = PlaybackState(
            speed = _state.value.speed,
            skipSilence = _state.value.skipSilence,
            error = error,
        )
    }

    private fun playing(exo: ExoPlayer): Boolean =
        runCatching { exo.isPlaying }.getOrDefault(false)

    private fun durationOf(exo: ExoPlayer): Long {
        val d = runCatching { exo.duration }.getOrDefault(C.TIME_UNSET)
        return if (d == C.TIME_UNSET || d < 0L) _state.value.durationMs else d
    }

    private fun applySpeed(exo: ExoPlayer, speed: Float) {
        val applied = runCatching {
            exo.playbackParameters = PlaybackParameters(speed)
            true
        }.getOrDefault(false)
        if (!applied && speed != 1.0f) {
            runCatching { exo.playbackParameters = PlaybackParameters(1.0f) }
            _state.value = _state.value.copy(speed = 1.0f)
        }
    }

    @OptIn(UnstableApi::class)
    private fun obtain(): ExoPlayer? {
        player?.let { return it }
        val ctx = app ?: return null
        val created = ExoPlayer.Builder(ctx)
            .setLooper(Looper.getMainLooper())
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setSeekBackIncrementMs(Podcasts.SKIP_MS)
            .setSeekForwardIncrementMs(Podcasts.SKIP_MS)
            .build()
        created.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build(),
            true,
        )
        created.skipSilenceEnabled = _state.value.skipSilence
        created.playbackParameters = PlaybackParameters(_state.value.speed)
        created.addListener(
            object : Player.Listener {
                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (player !== created) return
                    if (playbackState == Player.STATE_ENDED) {
                        stopTick()
                        val id = _state.value.episodeId ?: return
                        val dur = durationOf(created).coerceAtLeast(1L)
                        _state.value = PlaybackState(
                            id,
                            false,
                            dur,
                            dur,
                            _state.value.speed,
                            _state.value.skipSilence,
                        )
                        checkpoint(id, dur, dur)
                        onProgress?.invoke(id, dur, dur, true)
                    } else {
                        snapshot(playing = playing(created), save = false)
                    }
                }

                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    if (player !== created) return
                    if (isPlaying) scheduleTick() else stopTick()
                    snapshot(playing = isPlaying, save = !isPlaying)
                }

                override fun onPlayerError(error: PlaybackException) {
                    if (player === created) {
                        val reason = error.message?.lineSequence()?.firstOrNull()?.take(80)?.ifBlank { null }
                            ?: "Could not play episode."
                        abandon(created, reason)
                        onError?.invoke(reason)
                    }
                }
            },
        )
        player = created
        return created
    }
}
