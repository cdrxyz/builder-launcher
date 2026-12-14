package xyz.cdr.builderlauncher.videos

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.dash.DashMediaSource
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.podcasts.Podcasts
import java.io.File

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
    val channelId: String = "",
    val author: String = "",
    val offline: Boolean = false,
    val captionTracks: List<CaptionTrack> = emptyList(),
    val activeCaptionTrack: CaptionTrack? = null,
    val captionCues: List<CaptionCue> = emptyList(),
    val captionsEnabled: Boolean = false,
    val activeCaptionText: String = "",
    val lastSkipLabel: String? = null,
    val isLive: Boolean = false,
)

class VideoPlayer(context: Context) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var player: ExoPlayer? = null
    private var surface: View? = null
    private var attachedSurface: View? = null
    private var attachedExo: ExoPlayer? = null
    private var picked: PickedVideo? = null
    private var localFile: File? = null
    private var selectedQuality: VideoQuality? = null
    private var currentMetadata: MediaMetadata = MediaMetadata.EMPTY
    private var sponsorBlockEnabled: Boolean = true
    private var defaultCaptionsEnabled: Boolean = false
    private var skipSegments: List<SkipSegment> = emptyList()
    private val skippedSegmentIndices = HashSet<Int>()
    private var sponsorJob: Job? = null
    private var captionJob: Job? = null
    private var lastCheckpointAtMs: Long = 0L
    private var lastCheckpointVideoId: String? = null
    private var lastCheckpointPosMs: Long = -1L
    private val _state = MutableStateFlow(VideoPlayback())
    val state: StateFlow<VideoPlayback> = _state.asStateFlow()
    var onProgress: ((String, Long, Long) -> Unit)? = null
    var onCaptionsEnabledChanged: ((Boolean) -> Unit)? = null

    private val clearSkipLabel = Runnable {
        val current = _state.value
        if (current.lastSkipLabel != null) {
            _state.value = current.copy(lastSkipLabel = null)
        }
    }

    private val tick = object : Runnable {
        override fun run() {
            val exo = player ?: return
            val current = _state.value
            if (current.videoId == null) return
            val pos = currentPos(exo, current.positionMs)
            val liveNow = current.isLive || runCatching { exo.isCurrentMediaItemLive }.getOrDefault(false)
            val dur = if (liveNow) 0L else durationOf(exo, current.durationMs)
            val playingNow = runCatching { exo.isPlaying }.getOrDefault(current.playing)
            var effectivePos = pos
            var skipLabel = current.lastSkipLabel
            if (sponsorBlockEnabled && !liveNow && playingNow && skipSegments.isNotEmpty()) {
                val hit = SponsorBlock.segmentToSkip(skipSegments, pos, skippedSegmentIndices)
                if (hit != null) {
                    val (idx, seg) = hit
                    skippedSegmentIndices += idx
                    val target = if (dur > 0L) seg.endMs.coerceIn(0L, dur) else seg.endMs
                    exo.seekTo(target)
                    effectivePos = target
                    skipLabel = SponsorBlock.labelFor(seg.category)
                    main.removeCallbacks(clearSkipLabel)
                    main.postDelayed(clearSkipLabel, SKIP_LABEL_MS)
                }
            }
            val cueText = if (current.captionsEnabled) {
                VideoCaptions.activeCueText(current.captionCues, effectivePos)
            } else {
                ""
            }
            _state.value = current.copy(
                playing = playingNow,
                positionMs = effectivePos,
                durationMs = dur,
                activeCaptionText = cueText,
                lastSkipLabel = skipLabel,
                isLive = liveNow,
            )
            if (playingNow && !liveNow && dueForCheckpoint(current.videoId, effectivePos)) {
                checkpoint(current.videoId, effectivePos, dur)
            }
            if (playingNow || exo.playWhenReady) {
                val nextDelay = if (current.captionsEnabled && current.captionCues.isNotEmpty()) {
                    CAPTION_TICK_MS
                } else {
                    TICK_MS
                }
                main.postDelayed(this, nextDelay)
            }
        }
    }

    internal fun currentExoPlayer(): ExoPlayer? = player

    fun currentPicked(): PickedVideo? = picked

    fun setSponsorBlockEnabled(enabled: Boolean) {
        if (sponsorBlockEnabled == enabled) return
        sponsorBlockEnabled = enabled
        if (!enabled) {
            sponsorJob?.cancel()
            sponsorJob = null
            skipSegments = emptyList()
            main.removeCallbacks(clearSkipLabel)
            val current = _state.value
            if (current.lastSkipLabel != null) {
                _state.value = current.copy(lastSkipLabel = null)
            }
        } else {
            val activeId = _state.value.videoId ?: return
            if (skipSegments.isEmpty()) {
                loadSponsorBlock(activeId, VideoDownloads.storageKey(activeId))
            }
        }
    }

    fun setCaptionsEnabled(enabled: Boolean, notify: Boolean = false) {
        defaultCaptionsEnabled = enabled
        val current = _state.value
        val activeText = if (enabled) {
            VideoCaptions.activeCueText(current.captionCues, current.positionMs)
        } else {
            ""
        }
        val chosen = if (enabled && current.videoId != null && current.captionCues.isEmpty() && current.captionTracks.isNotEmpty()) {
            current.activeCaptionTrack ?: VideoCaptions.pickDefaultTrack(current.captionTracks)
        } else {
            null
        }
        _state.value = current.copy(
            captionsEnabled = enabled,
            activeCaptionTrack = chosen ?: current.activeCaptionTrack,
            activeCaptionText = activeText,
        )
        if (chosen != null && current.videoId != null) {
            loadCaptions(current.videoId, chosen)
        }
        if (notify) {
            onCaptionsEnabledChanged?.invoke(enabled)
        }
    }

    fun toggleCaptions() {
        setCaptionsEnabled(!_state.value.captionsEnabled, notify = true)
    }

    fun selectCaptionTrack(track: CaptionTrack?) {
        val current = _state.value
        if (track == null) {
            captionJob?.cancel()
            captionJob = null
            defaultCaptionsEnabled = false
            _state.value = current.copy(
                captionsEnabled = false,
                activeCaptionTrack = null,
                captionCues = emptyList(),
                activeCaptionText = "",
            )
            onCaptionsEnabledChanged?.invoke(false)
            return
        }
        val activeId = current.videoId ?: return
        defaultCaptionsEnabled = true
        onCaptionsEnabledChanged?.invoke(true)
        _state.value = current.copy(
            captionsEnabled = true,
            activeCaptionTrack = track,
            captionCues = emptyList(),
            activeCaptionText = "",
        )
        loadCaptions(activeId, track)
    }

    fun attach(surface: SurfaceView?) {
        attachView(surface)
    }

    fun attachTexture(texture: TextureView?) {
        attachView(texture)
    }

    private fun attachView(view: View?) {
        this.surface = view
        val exo = player ?: return
        applySurface(exo, _state.value.audioOnly)
    }

    fun detach(surface: View?) {
        if (surface == null || this.surface === surface) {
            this.surface = null
            if (attachedSurface != null) {
                player?.clearVideoSurface()
                attachedSurface = null
            }
        }
    }

    private fun applySurface(exo: ExoPlayer, audioOnly: Boolean) {
        val target = if (audioOnly) null else surface
        if (attachedExo === exo && attachedSurface === target) return
        when (target) {
            null -> exo.clearVideoSurface()
            is SurfaceView -> exo.setVideoSurfaceView(target)
            is TextureView -> exo.setVideoTextureView(target)
            else -> exo.clearVideoSurface()
        }
        attachedExo = exo
        attachedSurface = target
    }

    fun play(
        video: SavedVideo,
        picked: PickedVideo,
        audioOnly: Boolean,
        startMs: Long = 0L,
        localFile: File? = null,
    ) {
        val prev = _state.value
        if (prev.videoId != null && prev.videoId != video.id) {
            persist()
        }
        val exo = obtain() ?: return
        val downloaded = localFile ?: VideoMedia.downloads?.localFile(video.id)
        val hasPicture = downloaded != null ||
            picked.videoUrl.isNotBlank() ||
            picked.qualities.any { it.videoUrl.isNotBlank() }
        val effectiveAudioOnly = audioOnly || !hasPicture
        val isLive = downloaded == null && picked.isLive
        val start = if (isLive) 0L else startMs.coerceAtLeast(0L)
        val metadata = buildMediaMetadata(
            title = video.title.ifBlank { picked.title },
            author = video.author.ifBlank { picked.author },
            thumbnailUrl = picked.thumbnailUrl,
        )
        val mediaSource = if (downloaded != null) {
            localSource(downloaded, metadata)
        } else {
            source(picked, null, effectiveAudioOnly, metadata)
        } ?: return

        resetAuxiliaryJobs()
        this.picked = picked
        this.localFile = downloaded
        this.selectedQuality = null
        this.currentMetadata = metadata
        val speed = _state.value.speed.coerceIn(MIN_SPEED, MAX_SPEED)
        val dur = if (isLive) 0L else (picked.durationMs.takeIf { it > 0L } ?: video.durationMs.coerceAtLeast(0L))
        exo.setMediaSource(mediaSource)
        exo.prepare()
        if (!isLive && start > 0L) exo.seekTo(start)
        runCatching { exo.setPlaybackSpeed(if (isLive) 1f else speed) }
        exo.playWhenReady = true
        exo.play()
        applySurface(exo, effectiveAudioOnly)
        val chosenTrack = if (defaultCaptionsEnabled) VideoCaptions.pickDefaultTrack(picked.captionTracks) else null
        _state.value = VideoPlayback(
            videoId = video.id,
            title = video.title.ifBlank { picked.title },
            playing = true,
            audioOnly = effectiveAudioOnly,
            positionMs = start,
            durationMs = dur,
            speed = speed,
            qualityLabel = when {
                effectiveAudioOnly -> LABEL_AUDIO
                downloaded != null -> LABEL_OFFLINE
                isLive -> LABEL_LIVE
                else -> LABEL_AUTO
            },
            qualities = picked.qualities,
            chapters = picked.chapters,
            description = picked.description,
            hasPicture = hasPicture,
            channelId = picked.channelId,
            author = video.author.ifBlank { picked.author },
            offline = downloaded != null,
            captionTracks = picked.captionTracks,
            activeCaptionTrack = chosenTrack,
            captionCues = emptyList(),
            captionsEnabled = defaultCaptionsEnabled,
            activeCaptionText = "",
            lastSkipLabel = null,
            isLive = isLive,
        )
        if (!isLive) {
            checkpoint(video.id, start, dur)
        }
        scheduleTick()
        if (sponsorBlockEnabled && !isLive) {
            val ytId = Videos.youtubeId(video.url).ifEmpty { VideoDownloads.storageKey(video.id) }
            loadSponsorBlock(video.id, ytId)
        }
        if (chosenTrack != null) {
            loadCaptions(video.id, chosenTrack)
        }
    }

    fun playLocal(video: SavedVideo, file: File, audioOnly: Boolean = false, startMs: Long = 0L) {
        val prev = _state.value
        if (prev.videoId != null && prev.videoId != video.id) {
            persist()
        }
        val exo = obtain() ?: return
        val start = startMs.coerceAtLeast(0L)
        val metadata = buildMediaMetadata(
            title = video.title.ifBlank { Videos.TITLE },
            author = video.author,
        )
        val mediaSource = localSource(file, metadata) ?: return

        resetAuxiliaryJobs()
        this.picked = null
        this.localFile = file
        this.selectedQuality = null
        this.currentMetadata = metadata
        val speed = _state.value.speed.coerceIn(MIN_SPEED, MAX_SPEED)
        val dur = video.durationMs.coerceAtLeast(0L)
        exo.setMediaSource(mediaSource)
        exo.prepare()
        if (start > 0L) exo.seekTo(start)
        runCatching { exo.setPlaybackSpeed(speed) }
        exo.playWhenReady = true
        exo.play()
        applySurface(exo, audioOnly)
        _state.value = VideoPlayback(
            videoId = video.id,
            title = video.title.ifBlank { Videos.TITLE },
            playing = true,
            audioOnly = audioOnly,
            positionMs = start,
            durationMs = dur,
            speed = speed,
            qualityLabel = if (audioOnly) LABEL_AUDIO else LABEL_OFFLINE,
            qualities = emptyList(),
            chapters = emptyList(),
            description = "",
            hasPicture = true,
            channelId = "",
            author = video.author,
            offline = true,
            captionTracks = emptyList(),
            activeCaptionTrack = null,
            captionCues = emptyList(),
            captionsEnabled = defaultCaptionsEnabled,
            activeCaptionText = "",
            lastSkipLabel = null,
        )
        checkpoint(video.id, start, dur)
        scheduleTick()
        if (sponsorBlockEnabled) {
            val ytId = Videos.youtubeId(video.url).ifEmpty { VideoDownloads.storageKey(video.id) }
            loadSponsorBlock(video.id, ytId)
        }
    }

    fun pause() {
        stopTick()
        player?.pause()
        val current = _state.value
        val id = current.videoId ?: return
        val pos = player?.let { currentPos(it, current.positionMs) } ?: current.positionMs
        val dur = if (current.isLive) 0L else (player?.let { durationOf(it, current.durationMs) } ?: current.durationMs)
        _state.value = current.copy(playing = false, positionMs = pos, durationMs = dur)
        if (!current.isLive) checkpoint(id, pos, dur)
    }

    fun canResume(): Boolean = player != null && _state.value.videoId != null

    fun resume() {
        val current = _state.value
        val exo = player ?: return
        if (current.videoId == null) return
        if (exo.playbackState == Player.STATE_ENDED) exo.seekTo(0L)
        if (!current.audioOnly && surface != null) {
            applySurface(exo, audioOnly = false)
        }
        runCatching { exo.setPlaybackSpeed(if (current.isLive) 1f else current.speed.coerceIn(MIN_SPEED, MAX_SPEED)) }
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
        if (current.isLive && !runCatching { exo.isCurrentMediaItemSeekable }.getOrDefault(false)) return
        val dur = if (current.isLive) 0L else durationOf(exo, current.durationMs)
        val target = if (dur > 0L) positionMs.coerceIn(0L, dur) else positionMs.coerceAtLeast(0L)
        exo.seekTo(target)
        val cueText = if (current.captionsEnabled) {
            VideoCaptions.activeCueText(current.captionCues, target)
        } else {
            ""
        }
        _state.value = current.copy(positionMs = target, durationMs = dur, activeCaptionText = cueText)
        if (!current.isLive) checkpoint(id, target, dur)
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
        switchStream(cached, quality = quality, audioOnly = false, label = quality.label, useLocal = false)
    }

    fun selectAutoQuality() {
        val cached = picked ?: return
        val downloaded = localFile
        switchStream(
            cached = cached,
            quality = null,
            audioOnly = false,
            label = if (downloaded != null) LABEL_OFFLINE else LABEL_AUTO,
            useLocal = downloaded != null,
        )
    }

    fun setAudioOnly(audioOnly: Boolean) {
        val current = _state.value
        if (current.videoId == null) return
        if (!audioOnly && !current.hasPicture) return
        if (current.audioOnly == audioOnly) return
        val cached = picked
        val downloaded = localFile
        val quality = selectedQuality
        if (cached != null && (cached.isLive || (Videos.isManifestUrl(cached.videoUrl) && cached.videoUrl == cached.audioUrl))) {
            val exo = player ?: return
            applySurface(exo, audioOnly)
            _state.value = current.copy(
                audioOnly = audioOnly,
                qualityLabel = if (audioOnly) LABEL_AUDIO else if (cached.isLive) LABEL_LIVE else LABEL_AUTO,
            )
            return
        }
        if (cached != null) {
            val useLocal = downloaded != null && quality == null
            val label = when {
                audioOnly -> LABEL_AUDIO
                quality != null -> quality.label
                useLocal -> LABEL_OFFLINE
                else -> LABEL_AUTO
            }
            switchStream(cached, quality = quality, audioOnly = audioOnly, label = label, useLocal = useLocal)
        } else if (downloaded != null) {
            val exo = player ?: return
            applySurface(exo, audioOnly)
            _state.value = current.copy(
                audioOnly = audioOnly,
                qualityLabel = if (audioOnly) LABEL_AUDIO else LABEL_OFFLINE,
            )
        }
    }

    fun persist() {
        val current = _state.value
        val id = current.videoId ?: return
        if (current.isLive) return
        val pos = player?.let { currentPos(it, current.positionMs) } ?: current.positionMs
        val dur = player?.let { durationOf(it, current.durationMs) } ?: current.durationMs
        checkpoint(id, pos, dur)
    }

    fun stop() {
        persist()
        stopTick()
        resetAuxiliaryJobs()
        picked = null
        localFile = null
        selectedQuality = null
        currentMetadata = MediaMetadata.EMPTY
        player?.stop()
        _state.value = VideoPlayback(
            speed = _state.value.speed,
            captionsEnabled = defaultCaptionsEnabled,
        )
    }

    fun release() {
        persist()
        stopTick()
        resetAuxiliaryJobs()
        scope.cancel()
        surface = null
        attachedSurface = null
        attachedExo = null
        picked = null
        localFile = null
        selectedQuality = null
        currentMetadata = MediaMetadata.EMPTY
        player?.clearVideoSurface()
        player?.release()
        player = null
        _state.value = VideoPlayback()
    }

    private fun resetAuxiliaryJobs() {
        sponsorJob?.cancel()
        sponsorJob = null
        captionJob?.cancel()
        captionJob = null
        skipSegments = emptyList()
        skippedSegmentIndices.clear()
        main.removeCallbacks(clearSkipLabel)
    }

    private fun loadSponsorBlock(videoId: String, youtubeId: String) {
        if (youtubeId.isBlank()) return
        sponsorJob?.cancel()
        sponsorJob = scope.launch {
            val segments = SponsorBlock.fetch(youtubeId)
            if (_state.value.videoId == videoId && sponsorBlockEnabled) {
                skipSegments = segments
            }
        }
    }

    private fun loadCaptions(videoId: String, track: CaptionTrack) {
        captionJob?.cancel()
        captionJob = scope.launch {
            val cues = VideoCaptions.fetch(track.url)
            val current = _state.value
            if (current.videoId == videoId && current.activeCaptionTrack == track) {
                val activeText = if (current.captionsEnabled) {
                    VideoCaptions.activeCueText(cues, current.positionMs)
                } else {
                    ""
                }
                _state.value = current.copy(
                    captionCues = cues,
                    activeCaptionText = activeText,
                )
            }
        }
    }

    private fun switchStream(
        cached: PickedVideo,
        quality: VideoQuality?,
        audioOnly: Boolean,
        label: String,
        useLocal: Boolean = false,
    ) {
        val exo = player ?: return
        val current = _state.value
        val id = current.videoId ?: return
        val downloaded = localFile
        val src = if (useLocal && downloaded != null) {
            localSource(downloaded, currentMetadata)
        } else {
            source(cached, quality, audioOnly, currentMetadata)
        } ?: return
        val pos = currentPos(exo, current.positionMs)
        val dur = durationOf(exo, current.durationMs)
        val wasPlaying = current.playing || exo.playWhenReady
        selectedQuality = quality
        val isLive = cached.isLive && !(useLocal && downloaded != null)
        exo.setMediaSource(src)
        exo.prepare()
        if (!isLive && pos > 0L) exo.seekTo(pos)
        runCatching { exo.setPlaybackSpeed(if (isLive) 1f else current.speed.coerceIn(MIN_SPEED, MAX_SPEED)) }
        exo.playWhenReady = wasPlaying
        if (wasPlaying) exo.play() else exo.pause()
        applySurface(exo, audioOnly)
        _state.value = current.copy(
            playing = wasPlaying,
            audioOnly = audioOnly,
            positionMs = if (isLive) 0L else pos,
            durationMs = if (isLive) 0L else dur,
            qualityLabel = label,
            offline = useLocal && localFile != null,
            isLive = isLive,
        )
        if (!isLive) checkpoint(id, pos, dur)
        if (wasPlaying) scheduleTick() else stopTick()
    }

    private fun buildMediaMetadata(
        title: String,
        author: String,
        thumbnailUrl: String = "",
    ): MediaMetadata {
        val resolvedTitle = title.ifBlank { Videos.TITLE }
        val resolvedArtist = author.ifBlank { Videos.TITLE }
        return MediaMetadata.Builder()
            .setTitle(resolvedTitle)
            .setArtist(resolvedArtist)
            .setAlbumTitle(Videos.TITLE)
            .apply {
                if (thumbnailUrl.isNotBlank()) setArtworkUri(Uri.parse(thumbnailUrl))
            }
            .build()
    }

    @OptIn(UnstableApi::class)
    private fun localSource(file: File, metadata: MediaMetadata): ProgressiveMediaSource? {
        if (!file.exists()) return null
        val factory = DefaultDataSource.Factory(app)
        val mediaItem = MediaItem.Builder()
            .setUri(Uri.fromFile(file))
            .setMediaMetadata(metadata)
            .build()
        return ProgressiveMediaSource.Factory(factory).createMediaSource(mediaItem)
    }

    @OptIn(UnstableApi::class)
    private fun source(
        picked: PickedVideo,
        quality: VideoQuality?,
        audioOnly: Boolean,
        metadata: MediaMetadata,
    ): MediaSource? {
        val ua = picked.userAgent.ifBlank { Videos.PLAYER_UA }
        return when {
            audioOnly -> item(quality?.audioUrl?.ifBlank { picked.audioUrl } ?: picked.audioUrl, metadata, ua)
            quality != null -> when {
                quality.muxed -> item(quality.videoUrl, metadata, ua)
                else -> {
                    val picture = item(quality.videoUrl, metadata, ua)
                    val audio = item(quality.audioUrl.ifBlank { picked.audioUrl }, metadata, ua)
                    if (picture != null && audio != null) MergingMediaSource(picture, audio) else picture ?: audio
                }
            }
            picked.muxed -> item(picked.videoUrl, metadata, ua)
            else -> {
                val picture = item(picked.videoUrl, metadata, ua)
                val audio = item(picked.audioUrl, metadata, ua)
                if (picture != null && audio != null) MergingMediaSource(picture, audio) else picture ?: audio
            }
        }
    }

    @OptIn(UnstableApi::class)
    private fun item(
        url: String,
        metadata: MediaMetadata,
        userAgent: String = Videos.PLAYER_UA,
    ): MediaSource? {
        if (url.isBlank()) return null
        val factory = DefaultHttpDataSource.Factory()
            .setUserAgent(userAgent.ifBlank { Videos.PLAYER_UA })
            .setAllowCrossProtocolRedirects(true)
        val mediaItem = MediaItem.Builder()
            .setUri(Uri.parse(url))
            .setMediaMetadata(metadata)
            .apply {
                when {
                    Videos.isHlsUrl(url) -> setMimeType(MimeTypes.APPLICATION_M3U8)
                    Videos.isDashUrl(url) -> setMimeType(MimeTypes.APPLICATION_MPD)
                }
            }
            .build()
        return when {
            Videos.isHlsUrl(url) -> HlsMediaSource.Factory(factory).createMediaSource(mediaItem)
            Videos.isDashUrl(url) -> DashMediaSource.Factory(factory).createMediaSource(mediaItem)
            else -> ProgressiveMediaSource.Factory(factory).createMediaSource(mediaItem)
        }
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

    @OptIn(UnstableApi::class)
    private fun obtain(): ExoPlayer? {
        player?.let { return it }
        return runCatching {
            ExoPlayer.Builder(app)
                .setLooper(Looper.getMainLooper())
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .setSeekBackIncrementMs(Podcasts.SKIP_MS)
                .setSeekForwardIncrementMs(Podcasts.SKIP_MS)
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
                            val liveNow = current.isLive || runCatching { created.isCurrentMediaItemLive }.getOrDefault(false)
                            val pos = currentPos(created, current.positionMs)
                            val dur = if (liveNow) 0L else durationOf(created, current.durationMs)
                            _state.value = current.copy(playing = isPlaying, positionMs = pos, durationMs = dur, isLive = liveNow)
                            if (isPlaying) {
                                scheduleTick()
                            } else {
                                stopTick()
                                if (!liveNow) checkpoint(id, pos, dur)
                            }
                        }

                        override fun onPlaybackStateChanged(playbackState: Int) {
                            if (player !== created) return
                            val current = _state.value
                            val id = current.videoId ?: return
                            val liveNow = current.isLive || runCatching { created.isCurrentMediaItemLive }.getOrDefault(false)
                            if (playbackState == Player.STATE_READY) {
                                val dur = if (liveNow) 0L else durationOf(created, current.durationMs)
                                if (dur != current.durationMs || liveNow != current.isLive) {
                                    _state.value = current.copy(durationMs = dur, isLive = liveNow)
                                }
                            } else if (playbackState == Player.STATE_ENDED) {
                                stopTick()
                                val dur = if (liveNow) 0L else durationOf(created, current.durationMs)
                                val endPos = if (dur > 0L) dur else currentPos(created, current.positionMs)
                                _state.value = current.copy(playing = false, positionMs = endPos, durationMs = dur, isLive = liveNow)
                                if (!liveNow) checkpoint(id, endPos, dur)
                            }
                        }
                    })
                    player = created
                }
        }.getOrNull()
    }

    companion object {
        private const val TICK_MS = 1_000L
        private const val CAPTION_TICK_MS = 500L
        private const val SKIP_LABEL_MS = 3_500L
        private const val CHECKPOINT_INTERVAL_MS = 5_000L
        const val MIN_SPEED = 0.8f
        const val MAX_SPEED = 2.0f
        const val LABEL_AUTO = "Auto"
        const val LABEL_AUDIO = "Audio"
        const val LABEL_OFFLINE = "Offline"
        const val LABEL_LIVE = "Live"
    }
}

object VideoMedia {
    @Volatile var player: VideoPlayer? = null
    @Volatile var videos: VideosRepository? = null
    @Volatile var downloads: VideoDownloads? = null

    fun obtain(context: Context): VideoPlayer {
        player?.let { return it }
        return synchronized(this) {
            player ?: VideoPlayer(context.applicationContext).also { player = it }
        }
    }

    fun obtainDownloads(context: Context): VideoDownloads {
        downloads?.let { return it }
        return synchronized(this) {
            downloads ?: VideoDownloads(context.applicationContext).also { downloads = it }
        }
    }

    fun bind(player: VideoPlayer) {
        this.player = player
    }

    fun stop(context: Context) {
        player?.stop()
        VideoPlaybackService.stop(context)
    }
}
