package xyz.cdr.builderlauncher.videos

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.SurfaceView
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class VideoPlayback(
    val videoId: String? = null,
    val title: String = "",
    val playing: Boolean = false,
    val audioOnly: Boolean = true,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val speed: Float = 1f,
    val qualityLabel: String = "",
    val qualities: List<VideoQuality> = emptyList(),
    val chapters: List<VideoChapter> = emptyList(),
    val description: String = "",
    val hasPicture: Boolean = false,
)

class VideoPlayer(context: Context) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var player: ExoPlayer? = null
    private var surface: SurfaceView? = null
    private var picked: PickedVideo? = null
    private var selectedQuality: VideoQuality? = null
    private var lastCheckpointAtMs: Long = 0L
    private var lastCheckpointVideoId: String? = null
    private var lastCheckpointPosMs: Long = -1L
    private val _state = MutableStateFlow(VideoPlayback())
    val state: StateFlow<VideoPlayback> = _state.asStateFlow()
    var onProgress: ((String, Long, Long) -> Unit)? = null

    private val tick = object : Runnable {
        override fun run() {
            val exo = player ?: return
            val current = _state.value
            if (current.videoId == null) return
            val pos = currentPos(exo, current.positionMs)
            val dur = durationOf(exo, current.durationMs)
            val playingNow = runCatching { exo.isPlaying }.getOrDefault(current.playing)
            _state.value = current.copy(
                playing = playingNow,
                positionMs = pos,
                durationMs = dur,
            )
            if (playingNow && dueForCheckpoint(current.videoId, pos)) {
                checkpoint(current.videoId, pos, dur)
            }
            if (playingNow || exo.playWhenReady) {
                main.postDelayed(this, TICK_MS)
            }
        }
    }

    fun attach(surface: SurfaceView?) {
        this.surface = surface
        val exo = player ?: return
        if (_state.value.audioOnly || surface == null) {
            exo.clearVideoSurface()
        } else {
            exo.setVideoSurfaceView(surface)
        }
    }

    fun detach(surface: SurfaceView?) {
        if (surface == null || this.surface === surface) {
            this.surface = null
            player?.clearVideoSurface()
        }
    }

    fun play(video: SavedVideo, picked: PickedVideo, audioOnly: Boolean, startMs: Long = 0L) {
        val prev = _state.value
        if (prev.videoId != null && prev.videoId != video.id) {
            persist()
        }
        val exo = obtain() ?: return
        val hasPicture = picked.videoUrl.isNotBlank() || picked.qualities.any { it.videoUrl.isNotBlank() }
        val effectiveAudioOnly = audioOnly || !hasPicture
        val start = startMs.coerceAtLeast(0L)
        val source = source(picked, null, effectiveAudioOnly) ?: return
        this.picked = picked
        this.selectedQuality = null
        val speed = _state.value.speed.coerceIn(MIN_SPEED, MAX_SPEED)
        val dur = picked.durationMs.takeIf { it > 0L } ?: video.durationMs.coerceAtLeast(0L)
        exo.setMediaSource(source)
        exo.prepare()
        if (start > 0L) exo.seekTo(start)
        runCatching { exo.setPlaybackSpeed(speed) }
        exo.playWhenReady = true
        exo.play()
        if (!effectiveAudioOnly && surface != null) {
            exo.setVideoSurfaceView(surface)
        } else {
            exo.clearVideoSurface()
        }
        _state.value = VideoPlayback(
            videoId = video.id,
            title = video.title.ifBlank { picked.title },
            playing = true,
            audioOnly = effectiveAudioOnly,
            positionMs = start,
            durationMs = dur,
            speed = speed,
            qualityLabel = if (effectiveAudioOnly) LABEL_AUDIO else LABEL_AUTO,
            qualities = picked.qualities,
            chapters = picked.chapters,
            description = picked.description,
            hasPicture = hasPicture,
        )
        checkpoint(video.id, start, dur)
        scheduleTick()
    }

    fun pause() {
        stopTick()
        player?.pause()
        val current = _state.value
        val id = current.videoId ?: return
        val pos = player?.let { currentPos(it, current.positionMs) } ?: current.positionMs
        val dur = player?.let { durationOf(it, current.durationMs) } ?: current.durationMs
        _state.value = current.copy(playing = false, positionMs = pos, durationMs = dur)
        checkpoint(id, pos, dur)
    }

    fun canResume(): Boolean = player != null && _state.value.videoId != null

    fun resume() {
        val current = _state.value
        val exo = player ?: return
        if (current.videoId == null) return
        if (exo.playbackState == Player.STATE_ENDED) exo.seekTo(0L)
        if (!current.audioOnly && surface != null) {
            exo.setVideoSurfaceView(surface)
        }
        runCatching { exo.setPlaybackSpeed(current.speed.coerceIn(MIN_SPEED, MAX_SPEED)) }
        exo.playWhenReady = true
        exo.play()
        _state.value = current.copy(playing = true)
        scheduleTick()
    }

    fun toggle() {
        if (_state.value.playing) pause() else resume()
    }

    fun seekTo(positionMs: Long) {
        val exo = player ?: return
        val current = _state.value
        val id = current.videoId ?: return
        val dur = durationOf(exo, current.durationMs)
        val target = if (dur > 0L) positionMs.coerceIn(0L, dur) else positionMs.coerceAtLeast(0L)
        exo.seekTo(target)
        _state.value = current.copy(positionMs = target, durationMs = dur)
        checkpoint(id, target, dur)
    }

    fun skip(deltaMs: Long) {
        val current = _state.value
        val base = player?.let { currentPos(it, current.positionMs) } ?: current.positionMs
        seekTo(base + deltaMs)
    }

    fun setSpeed(rate: Float) {
        val clamped = rate.coerceIn(MIN_SPEED, MAX_SPEED)
        _state.value = _state.value.copy(speed = clamped)
        runCatching { player?.setPlaybackSpeed(clamped) }
    }

    fun selectQuality(quality: VideoQuality) {
        val cached = picked ?: return
        switchStream(cached, quality = quality, audioOnly = false, label = quality.label)
    }

    fun selectAutoQuality() {
        val cached = picked ?: return
        switchStream(cached, quality = null, audioOnly = false, label = LABEL_AUTO)
    }

    fun setAudioOnly(audioOnly: Boolean) {
        val cached = picked ?: return
        val current = _state.value
        if (current.videoId == null) return
        if (!audioOnly && !current.hasPicture) return
        if (current.audioOnly == audioOnly) return
        val label = if (audioOnly) LABEL_AUDIO else selectedQuality?.label ?: LABEL_AUTO
        switchStream(cached, quality = selectedQuality, audioOnly = audioOnly, label = label)
    }

    fun persist() {
        val current = _state.value
        val id = current.videoId ?: return
        val pos = player?.let { currentPos(it, current.positionMs) } ?: current.positionMs
        val dur = player?.let { durationOf(it, current.durationMs) } ?: current.durationMs
        checkpoint(id, pos, dur)
    }

    fun stop() {
        persist()
        stopTick()
        picked = null
        selectedQuality = null
        player?.stop()
        _state.value = VideoPlayback(speed = _state.value.speed)
    }

    fun release() {
        persist()
        stopTick()
        surface = null
        picked = null
        selectedQuality = null
        player?.clearVideoSurface()
        player?.release()
        player = null
        _state.value = VideoPlayback()
    }

    private fun switchStream(cached: PickedVideo, quality: VideoQuality?, audioOnly: Boolean, label: String) {
        val exo = player ?: return
        val current = _state.value
        val id = current.videoId ?: return
        val src = source(cached, quality, audioOnly) ?: return
        val pos = currentPos(exo, current.positionMs)
        val dur = durationOf(exo, current.durationMs)
        val wasPlaying = current.playing || exo.playWhenReady
        selectedQuality = quality
        exo.setMediaSource(src)
        exo.prepare()
        if (pos > 0L) exo.seekTo(pos)
        runCatching { exo.setPlaybackSpeed(current.speed.coerceIn(MIN_SPEED, MAX_SPEED)) }
        exo.playWhenReady = wasPlaying
        if (wasPlaying) exo.play() else exo.pause()
        if (!audioOnly && surface != null) {
            exo.setVideoSurfaceView(surface)
        } else {
            exo.clearVideoSurface()
        }
        _state.value = current.copy(
            playing = wasPlaying,
            audioOnly = audioOnly,
            positionMs = pos,
            durationMs = dur,
            qualityLabel = label,
        )
        checkpoint(id, pos, dur)
        if (wasPlaying) scheduleTick() else stopTick()
    }

    private fun source(picked: PickedVideo, quality: VideoQuality?, audioOnly: Boolean): MediaSource? = when {
        audioOnly -> item(quality?.audioUrl?.ifBlank { picked.audioUrl } ?: picked.audioUrl)
        quality != null -> when {
            quality.muxed -> item(quality.videoUrl)
            else -> {
                val picture = item(quality.videoUrl)
                val audio = item(quality.audioUrl.ifBlank { picked.audioUrl })
                if (picture != null && audio != null) MergingMediaSource(picture, audio) else picture ?: audio
            }
        }
        picked.muxed -> item(picked.videoUrl)
        else -> {
            val picture = item(picked.videoUrl)
            val audio = item(picked.audioUrl)
            if (picture != null && audio != null) MergingMediaSource(picture, audio) else picture ?: audio
        }
    }

    private fun item(url: String): ProgressiveMediaSource? {
        if (url.isBlank()) return null
        val factory = DefaultHttpDataSource.Factory().setUserAgent(Videos.PLAYER_UA)
        return ProgressiveMediaSource.Factory(factory).createMediaSource(MediaItem.fromUri(Uri.parse(url)))
    }

    private fun scheduleTick() {
        main.removeCallbacks(tick)
        main.postDelayed(tick, TICK_MS)
    }

    private fun stopTick() {
        main.removeCallbacks(tick)
    }

    private fun dueForCheckpoint(videoId: String, pos: Long): Boolean {
        if (lastCheckpointVideoId != videoId) return true
        val elapsed = SystemClock.elapsedRealtime() - lastCheckpointAtMs
        return elapsed >= CHECKPOINT_INTERVAL_MS && pos != lastCheckpointPosMs
    }

    private fun checkpoint(videoId: String, pos: Long, dur: Long) {
        onProgress?.invoke(videoId, pos.coerceAtLeast(0L), dur.coerceAtLeast(0L))
        lastCheckpointVideoId = videoId
        lastCheckpointPosMs = pos.coerceAtLeast(0L)
        lastCheckpointAtMs = SystemClock.elapsedRealtime()
    }

    private fun currentPos(exo: ExoPlayer, fallback: Long): Long =
        runCatching { exo.currentPosition }.getOrDefault(fallback).coerceAtLeast(0L)

    private fun durationOf(exo: ExoPlayer, fallback: Long): Long {
        val d = runCatching { exo.duration }.getOrDefault(C.TIME_UNSET)
        return if (d == C.TIME_UNSET || d <= 0L) fallback.coerceAtLeast(0L) else d
    }

    private fun obtain(): ExoPlayer? {
        player?.let { return it }
        return runCatching {
            ExoPlayer.Builder(app)
                .setHandleAudioBecomingNoisy(true)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                        .build(),
                    true,
                )
                .build()
                .also { created ->
                    created.addListener(object : Player.Listener {
                        override fun onIsPlayingChanged(isPlaying: Boolean) {
                            if (player !== created) return
                            val current = _state.value
                            val id = current.videoId ?: return
                            val pos = currentPos(created, current.positionMs)
                            val dur = durationOf(created, current.durationMs)
                            _state.value = current.copy(playing = isPlaying, positionMs = pos, durationMs = dur)
                            if (isPlaying) {
                                scheduleTick()
                            } else {
                                stopTick()
                                checkpoint(id, pos, dur)
                            }
                        }

                        override fun onPlaybackStateChanged(playbackState: Int) {
                            if (player !== created) return
                            val current = _state.value
                            val id = current.videoId ?: return
                            if (playbackState == Player.STATE_READY) {
                                val dur = durationOf(created, current.durationMs)
                                if (dur != current.durationMs) {
                                    _state.value = current.copy(durationMs = dur)
                                }
                            } else if (playbackState == Player.STATE_ENDED) {
                                stopTick()
                                val dur = durationOf(created, current.durationMs)
                                val endPos = if (dur > 0L) dur else currentPos(created, current.positionMs)
                                _state.value = current.copy(playing = false, positionMs = endPos, durationMs = dur)
                                checkpoint(id, endPos, dur)
                            }
                        }
                    })
                    player = created
                }
        }.getOrNull()
    }

    companion object {
        private const val TICK_MS = 1_000L
        private const val CHECKPOINT_INTERVAL_MS = 5_000L
        const val MIN_SPEED = 0.8f
        const val MAX_SPEED = 2.0f
        const val LABEL_AUTO = "Auto"
        const val LABEL_AUDIO = "Audio"
    }
}

object VideoMedia {
    var player: VideoPlayer? = null
    var videos: VideosRepository? = null

    fun bind(player: VideoPlayer) {
        this.player = player
    }

    fun stop(context: Context) {
        player?.stop()
        VideoPlaybackService.stop(context)
    }
}
