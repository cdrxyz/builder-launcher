package xyz.cdr.builderlauncher.read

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
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import java.io.File
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import xyz.cdr.builderlauncher.podcasts.Podcasts

data class PreparedGrok(val uri: Uri, val headers: Map<String, String>, val complete: Boolean = true)

interface ArticleControls {
    fun toggle(article: ReadArticle, startMs: Long, speed: Float)
    fun pause()
    fun seek(article: ReadArticle, positionMs: Long, speed: Float)
    fun skip(article: ReadArticle, deltaMs: Long, speed: Float)
    fun setSpeed(article: ReadArticle?, speed: Float)
}

class ArticlePlayer(context: Context) : ArticleControls {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var player: ExoPlayer? = null
    private val _state = MutableStateFlow(ReadPlayback())
    val state: StateFlow<ReadPlayback> = _state.asStateFlow()
    var onCheckpoint: ((String, Long) -> Unit)? = null
    var onError: ((String) -> Unit)? = null
    private var textDuration = 0L
    private var pendingWordMs = 0L
    private var lastSavedArticleId: String? = null
    private var lastSavedPositionMs = -1L
    private var lastSavedAtElapsedMs = 0L
    private val tick = object : Runnable {
        override fun run() {
            val exo = player ?: return
            publish(save = false)
            if (player === exo && runCatching { exo.isPlaying }.getOrDefault(false)) {
                main.postDelayed(this, Podcasts.POSITION_PUBLISH_MS)
            }
        }
    }

    private fun scheduleTick() {
        main.removeCallbacks(tick)
        main.postDelayed(tick, Podcasts.POSITION_PUBLISH_MS)
    }

    private fun stopTick() {
        main.removeCallbacks(tick)
    }

    internal fun currentExoPlayer(): ExoPlayer? = player

    fun arm(article: ReadArticle, startMs: Long, speed: Float, playing: Boolean) {
        textDuration = Reads.durationMs(article.text)
        pendingWordMs = startMs.coerceIn(0L, textDuration)
        _state.value = ReadPlayback(
            article.id,
            pendingWordMs,
            textDuration,
            playing = playing,
            speed = Podcasts.snapSpeed(speed),
        )
    }

    @OptIn(UnstableApi::class)
    fun play(article: ReadArticle, uri: Uri, headers: Map<String, String>, startMs: Long, speed: Float) {
        val rate = Podcasts.snapSpeed(speed)
        textDuration = Reads.durationMs(article.text)
        pendingWordMs = startMs.coerceIn(0L, textDuration)
        val exo = obtain() ?: return
        runCatching { exo.stop() }
        val mediaItem = MediaItem.Builder()
            .setUri(uri)
            .setMediaMetadata(buildMediaMetadata(article))
            .build()
        if (uri.scheme == "file" || uri.scheme == "content") {
            exo.setMediaItem(mediaItem)
        } else {
            val http = DefaultHttpDataSource.Factory().setDefaultRequestProperties(headers)
            val source = ProgressiveMediaSource.Factory(DefaultDataSource.Factory(app, http))
                .createMediaSource(mediaItem)
            exo.setMediaSource(source)
        }
        exo.prepare()
        exo.playWhenReady = true
        applySpeed(exo, rate)
        _state.value = ReadPlayback(article.id, pendingWordMs, textDuration, playing = true, speed = rate)
        main.removeCallbacks(tick)
        main.post(tick)
    }

    fun isAudible(): Boolean {
        val exo = player ?: return false
        return exo.playbackState == Player.STATE_READY && exo.playWhenReady
    }

    @OptIn(UnstableApi::class)
    fun playGrowing(article: ReadArticle, file: File, startMs: Long, speed: Float, stillWriting: () -> Boolean) {
        val rate = Podcasts.snapSpeed(speed)
        textDuration = Reads.durationMs(article.text)
        pendingWordMs = startMs.coerceIn(0L, textDuration)
        val exo = obtain() ?: return
        runCatching { exo.stop() }
        val item = MediaItem.Builder()
            .setUri(Uri.fromFile(file))
            .setMimeType(androidx.media3.common.MimeTypes.AUDIO_MPEG)
            .setMediaMetadata(buildMediaMetadata(article))
            .build()
        val source = ProgressiveMediaSource.Factory(GrowingFileDataSource.Factory(file, stillWriting))
            .createMediaSource(item)
        exo.setMediaSource(source)
        exo.prepare()
        exo.playWhenReady = true
        applySpeed(exo, rate)
        _state.value = ReadPlayback(article.id, pendingWordMs, textDuration, playing = true, speed = rate)
        main.removeCallbacks(tick)
        main.post(tick)
    }

    fun appendGrowing(file: File) {
        val exo = player ?: return
        val pos = exo.currentPosition
        val existingMetadata = exo.currentMediaItem?.mediaMetadata
        val item = MediaItem.Builder()
            .setUri(Uri.fromFile(file))
            .apply { if (existingMetadata != null) setMediaMetadata(existingMetadata) }
            .build()
        exo.setMediaItem(item)
        exo.prepare()
        if (pos > 0L) exo.seekTo(pos)
        exo.playWhenReady = true
    }

    override fun toggle(article: ReadArticle, startMs: Long, speed: Float) {
        val current = _state.value
        if (current.articleId == article.id && current.playing) {
            pause()
            return
        }
        val exo = player
        if (current.articleId == article.id && exo != null) {
            exo.playWhenReady = true
            _state.value = current.copy(playing = true, speed = Podcasts.snapSpeed(speed))
            scheduleTick()
            return
        }
        arm(article, startMs, speed, playing = true)
    }

    fun resume() {
        val exo = player ?: return
        if (_state.value.articleId == null) return
        exo.playWhenReady = true
        runCatching { exo.play() }
        _state.value = _state.value.copy(playing = true)
        scheduleTick()
    }

    fun seekSession(positionMs: Long) {
        val id = _state.value.articleId ?: return
        val duration = _state.value.durationMs
        val word = positionMs.coerceIn(0L, duration.coerceAtLeast(0L))
        val exo = player
        if (exo != null) {
            val audioDur = audioDuration(exo)
            if (audioDur > 0L) exo.seekTo(Reads.audioMsFromWord(word, audioDur, duration))
        }
        _state.value = _state.value.copy(positionMs = word)
        onCheckpoint?.invoke(id, word)
    }

    fun skipSession(deltaMs: Long) {
        seekSession(Reads.skip(_state.value.positionMs, _state.value.durationMs, deltaMs))
    }

    override fun pause() {
        stopTick()
        player?.playWhenReady = false
        runCatching { player?.pause() }
        val current = _state.value
        if (current.articleId != null) {
            publish(save = true)
            _state.value = _state.value.copy(playing = false)
        }
    }

    fun persist() {
        publish(save = true)
    }

    fun clear(articleId: String) {
        if (_state.value.articleId != articleId) return
        player?.playWhenReady = false
        runCatching { player?.stop() }
        runCatching { player?.clearMediaItems() }
        main.removeCallbacks(tick)
        _state.value = ReadPlayback(speed = _state.value.speed)
    }

    override fun seek(article: ReadArticle, positionMs: Long, speed: Float) {
        val duration = Reads.durationMs(article.text)
        val word = positionMs.coerceIn(0L, duration)
        pendingWordMs = word
        textDuration = duration
        val exo = player
        if (exo != null && _state.value.articleId == article.id) {
            val audioDur = audioDuration(exo)
            if (audioDur > 0L) exo.seekTo(Reads.audioMsFromWord(word, audioDur, duration))
        }
        _state.value = ReadPlayback(article.id, word, duration, playing = _state.value.playing, speed = Podcasts.snapSpeed(speed))
        onCheckpoint?.invoke(article.id, word)
    }

    override fun skip(article: ReadArticle, deltaMs: Long, speed: Float) {
        val base = if (_state.value.articleId == article.id) _state.value.positionMs else 0L
        seek(article, Reads.skip(base, Reads.durationMs(article.text), deltaMs), speed)
    }

    override fun setSpeed(article: ReadArticle?, speed: Float) {
        val rate = Podcasts.snapSpeed(speed)
        _state.value = _state.value.copy(speed = rate)
        player?.let { applySpeed(it, rate) }
        if (article != null && _state.value.playing && _state.value.articleId == article.id) return
    }

    fun release() {
        pause()
        main.removeCallbacks(tick)
        player?.release()
        player = null
    }

    private fun buildMediaMetadata(article: ReadArticle): MediaMetadata {
        val title = article.title.ifBlank { Reads.SAVED_ARTICLES }
        val artist = article.publication.ifBlank { Reads.SAVED_ARTICLES }
        return MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(Reads.SAVED_ARTICLES)
            .build()
    }

    @OptIn(UnstableApi::class)
    private fun obtain(): ExoPlayer? {
        player?.let { return it }
        val created = ExoPlayer.Builder(app)
            .setLooper(Looper.getMainLooper())
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setSeekBackIncrementMs(Reads.SKIP_MS)
            .setSeekForwardIncrementMs(Reads.SKIP_MS)
            .build()
        created.setAudioAttributes(
            AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(),
            true,
        )
        created.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (player !== created) return
                if (playbackState == Player.STATE_READY) {
                    val audioDur = audioDuration(created)
                    if (audioDur > 0L && pendingWordMs > 0L) {
                        created.seekTo(Reads.audioMsFromWord(pendingWordMs, audioDur, textDuration))
                        pendingWordMs = 0L
                    }
                    publish(save = false)
                }
                if (playbackState == Player.STATE_ENDED) {
                    stopTick()
                    val id = _state.value.articleId ?: return
                    _state.value = _state.value.copy(positionMs = textDuration, playing = false)
                    onCheckpoint?.invoke(id, textDuration)
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (player !== created) return
                if (isPlaying) scheduleTick() else stopTick()
                publish(save = !isPlaying)
                _state.value = _state.value.copy(playing = isPlaying)
            }

            override fun onPlayerError(error: PlaybackException) {
                if (player === created) {
                    stopTick()
                    _state.value = _state.value.copy(playing = false)
                    val reason = error.message?.lineSequence()?.firstOrNull()?.take(80)?.ifBlank { null }
                        ?: "Could not play audio."
                    onError?.invoke(reason)
                }
            }
        })
        player = created
        return created
    }

    private fun publish(save: Boolean) {
        val exo = player ?: return
        val id = _state.value.articleId ?: return
        val audioDur = audioDuration(exo)
        val audioPos = runCatching { exo.currentPosition }.getOrDefault(0L)
        val word = Reads.wordMsFromAudio(audioPos, audioDur, textDuration)
        _state.value = _state.value.copy(positionMs = word, durationMs = textDuration)
        if (pendingWordMs > 0L && word + 1_000L < pendingWordMs) return
        if (lastSavedArticleId != id) lastSavedPositionMs = -1L
        val now = SystemClock.elapsedRealtime()
        if (!Reads.shouldSaveReading(lastSavedAtElapsedMs, now, lastSavedPositionMs, word, userMoved = true, force = save)) return
        onCheckpoint?.invoke(id, word)
        lastSavedArticleId = id
        lastSavedPositionMs = word
        lastSavedAtElapsedMs = now
    }

    private fun audioDuration(exo: ExoPlayer): Long {
        val d = runCatching { exo.duration }.getOrDefault(C.TIME_UNSET)
        return if (d == C.TIME_UNSET || d < 0L) 0L else d
    }

    private fun applySpeed(exo: ExoPlayer, speed: Float) {
        runCatching { exo.playbackParameters = PlaybackParameters(speed) }
    }
}

class ChosenSpeaker(
    private val system: ReadSpeaker,
    private val grok: ArticlePlayer,
    private val useGrok: () -> Boolean,
    private val startGrok: (ReadArticle, Long, Float) -> Unit,
    private val cancelGrok: () -> Unit,
    private val hasLocal: (ReadArticle) -> Boolean = { false },
) : ArticleControls {
    override fun toggle(article: ReadArticle, startMs: Long, speed: Float) {
        if (Reads.shouldSpeakStored(hasLocal(article), useGrok())) {
            system.pause()
            val current = grok.state.value
            val same = current.articleId == article.id
            if (Reads.shouldPausePlayback(same && current.playing, grok.isAudible())) {
                cancelGrok()
                grok.pause()
                return
            }
            val start = if (same) current.positionMs else startMs
            startGrok(article, start, speed)
        } else {
            cancelGrok()
            grok.pause()
            system.toggle(article, startMs, speed)
        }
    }

    override fun pause() {
        cancelGrok()
        grok.pause()
        system.pause()
    }

    private fun usesStored(article: ReadArticle?): Boolean =
        Reads.shouldControlStored(
            activeStoredId = grok.state.value.articleId,
            articleId = article?.id,
            hasLocal = article != null && hasLocal(article),
            useGrok = useGrok(),
        )

    override fun seek(article: ReadArticle, positionMs: Long, speed: Float) {
        if (usesStored(article)) {
            system.pause()
            grok.seek(article, positionMs, speed)
        } else {
            grok.pause()
            system.seek(article, positionMs, speed)
        }
    }

    override fun skip(article: ReadArticle, deltaMs: Long, speed: Float) {
        if (usesStored(article)) {
            system.pause()
            grok.skip(article, deltaMs, speed)
        } else {
            grok.pause()
            system.skip(article, deltaMs, speed)
        }
    }

    override fun setSpeed(article: ReadArticle?, speed: Float) {
        if (usesStored(article)) grok.setSpeed(article, speed) else system.setSpeed(article, speed)
    }
}
