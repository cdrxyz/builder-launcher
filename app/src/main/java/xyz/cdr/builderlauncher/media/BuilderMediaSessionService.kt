package xyz.cdr.builderlauncher.media

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.MainActivity
import xyz.cdr.builderlauncher.R
import xyz.cdr.builderlauncher.backup.AccountSync
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.read.ArticleMedia
import xyz.cdr.builderlauncher.videos.VideoMedia

@OptIn(UnstableApi::class)
internal class BuilderForwardingPlayer(
    delegate: Player,
    private val callbacks: PlaybackCallbacks,
) : ForwardingPlayer(delegate) {
    interface PlaybackCallbacks {
        fun onPlay() {}
        fun onPause()
        fun onStop(): Boolean
        fun onSeek(positionMs: Long)
        fun onSkip(deltaMs: Long): Boolean
        fun currentMetadata(): ActiveMediaMetadata?
    }

    override fun play() {
        super.play()
        callbacks.onPlay()
    }

    override fun pause() {
        super.pause()
        callbacks.onPause()
    }

    override fun stop() {
        if (!callbacks.onStop()) {
            super.stop()
        }
    }

    override fun seekTo(positionMs: Long) {
        super.seekTo(positionMs)
        callbacks.onSeek(positionMs)
    }

    override fun seekTo(mediaItemIndex: Int, positionMs: Long) {
        super.seekTo(mediaItemIndex, positionMs)
        callbacks.onSeek(positionMs)
    }

    override fun seekBack() {
        skipBy(ActiveMediaRegistry.skipDeltaMs(forward = false))
    }

    override fun seekForward() {
        skipBy(ActiveMediaRegistry.skipDeltaMs(forward = true))
    }

    override fun seekToPrevious() {
        skipBy(ActiveMediaRegistry.skipDeltaMs(forward = false))
    }

    override fun seekToNext() {
        skipBy(ActiveMediaRegistry.skipDeltaMs(forward = true))
    }

    override fun seekToPreviousMediaItem() {
        skipBy(ActiveMediaRegistry.skipDeltaMs(forward = false))
    }

    override fun seekToNextMediaItem() {
        skipBy(ActiveMediaRegistry.skipDeltaMs(forward = true))
    }

    override fun getSeekBackIncrement(): Long = ActiveMediaRegistry.SKIP_INCREMENT_MS

    override fun getSeekForwardIncrement(): Long = ActiveMediaRegistry.SKIP_INCREMENT_MS

    override fun getAvailableCommands(): Player.Commands {
        return super.getAvailableCommands()
            .buildUpon()
            .add(Player.COMMAND_PLAY_PAUSE)
            .add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_BACK)
            .add(Player.COMMAND_SEEK_FORWARD)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS)
            .add(Player.COMMAND_SEEK_TO_NEXT)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .add(Player.COMMAND_STOP)
            .build()
    }

    override fun isCommandAvailable(command: Int): Boolean {
        return getAvailableCommands().contains(command)
    }

    override fun getMediaMetadata(): MediaMetadata {
        val base = super.getMediaMetadata()
        val fallback = callbacks.currentMetadata() ?: return base
        val resolved = ActiveMediaRegistry.resolveMetadata(
            primaryTitle = base.title?.toString(),
            primarySubtitle = base.artist?.toString(),
            primaryArtworkUrl = base.artworkUri?.toString(),
            fallback = fallback,
        )
        return base.buildUpon()
            .apply {
                if (resolved.title.isNotBlank()) setTitle(resolved.title)
                if (resolved.subtitle.isNotBlank()) {
                    setArtist(resolved.subtitle)
                    if (base.albumTitle.isNullOrBlank()) setAlbumTitle(resolved.subtitle)
                }
                if (base.artworkUri == null && resolved.artworkUrl.isNotBlank()) {
                    setArtworkUri(Uri.parse(resolved.artworkUrl))
                }
            }
            .build()
    }

    private fun skipBy(deltaMs: Long) {
        if (callbacks.onSkip(deltaMs)) return
        val dur = duration.takeIf { it != C.TIME_UNSET && it > 0L } ?: 0L
        val target = ActiveMediaRegistry.clampedSeekTarget(
            currentMs = currentPosition.coerceAtLeast(0L),
            deltaMs = deltaMs,
            durationMs = dur,
        )
        super.seekTo(target)
        callbacks.onSeek(target)
    }
}

@OptIn(UnstableApi::class)
class BuilderMediaSessionService : MediaSessionService() {
    private var mediaSession: MediaSession? = null
    private var fallbackPlayer: ExoPlayer? = null
    private var attachedDelegate: ExoPlayer? = null
    private var sessionActivityKind: MediaKind? = null
    private var scope: CoroutineScope? = null

    private val callbacks = object : BuilderForwardingPlayer.PlaybackCallbacks {
        override fun onPlay() {
            syncActivePlayer()
        }

        override fun onPause() {
            persistActivePlayback()
            AccountSync.pulse()
        }

        override fun onStop(): Boolean {
            val handled = when (ActiveMediaRegistry.activeKind) {
                MediaKind.PODCAST -> {
                    PodcastPlayer.stop()
                    true
                }
                MediaKind.ARTICLE -> {
                    val player = ArticleMedia.player
                    if (player != null) {
                        player.pause()
                        true
                    } else {
                        false
                    }
                }
                MediaKind.VIDEO -> {
                    val player = VideoMedia.player
                    if (player != null) {
                        player.stop()
                        true
                    } else {
                        false
                    }
                }
                null -> false
            }
            AccountSync.pulse()
            ActiveMediaRegistry.clear()
            stopSelf()
            return handled
        }

        override fun onSeek(positionMs: Long) {
            persistActivePlayback()
            AccountSync.pulse()
        }

        override fun onSkip(deltaMs: Long): Boolean {
            val handled = when (ActiveMediaRegistry.activeKind) {
                MediaKind.PODCAST -> {
                    PodcastPlayer.skip(deltaMs)
                    true
                }
                MediaKind.ARTICLE -> {
                    val player = ArticleMedia.player ?: return false
                    player.skipSession(deltaMs)
                    true
                }
                MediaKind.VIDEO -> {
                    val player = VideoMedia.player ?: return false
                    player.skip(deltaMs)
                    true
                }
                null -> false
            }
            if (handled) {
                AccountSync.pulse()
            }
            return handled
        }

        override fun currentMetadata(): ActiveMediaMetadata? = ActiveMediaRegistry.active.value
    }

    override fun onCreate() {
        super.onCreate()
        AccountSync.install(this)
        PodcastPlayer.attach(this)

        val notificationProvider = DefaultMediaNotificationProvider.Builder(this)
            .setChannelId(CHANNEL_ID)
            .setChannelName(R.string.media_notification_channel)
            .setNotificationId(NOTIFICATION_ID)
            .build()
        notificationProvider.setSmallIcon(R.drawable.ic_launcher_fg)
        setMediaNotificationProvider(notificationProvider)
        setListener(object : Listener {
            override fun onForegroundServiceStartNotAllowedException() {
                Log.w(TAG, "Foreground media service start not allowed while backgrounded")
            }
        })

        val idle = ExoPlayer.Builder(this)
            .setLooper(Looper.getMainLooper())
            .setSeekBackIncrementMs(ActiveMediaRegistry.SKIP_INCREMENT_MS)
            .setSeekForwardIncrementMs(ActiveMediaRegistry.SKIP_INCREMENT_MS)
            .build()
        fallbackPlayer = idle

        val initial = resolveActiveExoPlayer() ?: idle
        val initialKind = ActiveMediaRegistry.activeKind
        attachedDelegate = initial
        sessionActivityKind = initialKind
        val session = MediaSession.Builder(this, wrap(initial))
            .setId(SESSION_ID)
            .setSessionActivity(sessionActivityIntent(initialKind))
            .setCallback(object : MediaSession.Callback {
                override fun onConnect(
                    session: MediaSession,
                    controller: MediaSession.ControllerInfo,
                ): MediaSession.ConnectionResult {
                    val result = super.onConnect(session, controller)
                    val isOwnApp = isTrustedController(
                        isMediaNotificationController = session.isMediaNotificationController(controller),
                        controllerPackage = controller.packageName,
                        ownPackage = packageName,
                    )
                    if (isOwnApp) return result
                    val restrictedPlayerCommands = result.availablePlayerCommands.buildUpon()
                        .remove(Player.COMMAND_SET_MEDIA_ITEM)
                        .remove(Player.COMMAND_CHANGE_MEDIA_ITEMS)
                        .build()
                    return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                        .setAvailableSessionCommands(result.availableSessionCommands)
                        .setAvailablePlayerCommands(restrictedPlayerCommands)
                        .build()
                }
            })
            .build()
        mediaSession = session
        addSession(session)

        val serviceScope = CoroutineScope(Dispatchers.Main.immediate + SupervisorJob())
        scope = serviceScope

        serviceScope.launch {
            ActiveMediaRegistry.active.collect { active ->
                syncActivePlayer()
                if (active == null && !isAnyMediaPlaying()) {
                    stopSelf()
                }
            }
        }

        serviceScope.launch {
            var lastUpload = 0L
            while (isActive) {
                delay(Podcasts.POSITION_SYNC_MS)
                val now = SystemClock.elapsedRealtime()
                if (!Podcasts.shouldUploadPlayback(lastUpload, now, isAnyMediaPlaying())) continue
                lastUpload = now
                AccountSync.pulse()
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (shouldStopOnStart(
                action = intent?.action,
                hasActiveMedia = ActiveMediaRegistry.active.value != null,
                isAnyPlaying = isAnyMediaPlaying(),
            )
        ) {
            stopSelf()
            return START_NOT_STICKY
        }
        syncActivePlayer()
        return super.onStartCommand(intent, flags, startId)
    }

    override fun onUpdateNotification(session: MediaSession, startInForegroundRequired: Boolean) {
        try {
            super.onUpdateNotification(session, startInForegroundRequired)
        } catch (err: RuntimeException) {
            Log.w(TAG, "Media notification update failed (foreground=$startInForegroundRequired)", err)
            if (startInForegroundRequired) {
                runCatching { super.onUpdateNotification(session, false) }
            }
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

    override fun onTaskRemoved(rootIntent: Intent?) {
        val activePlayer = mediaSession?.player
        val keepRunning = activePlayer != null &&
            ActiveMediaRegistry.shouldKeepRunningOnTaskRemoved(
                isPlaying = activePlayer.isPlaying,
                playWhenReady = activePlayer.playWhenReady,
            )
        if (!keepRunning) {
            persistActivePlayback()
            ActiveMediaRegistry.clear()
            stopSelf()
        }
    }

    override fun onDestroy() {
        clearListener()
        scope?.cancel()
        scope = null
        persistActivePlayback()
        mediaSession?.let { session ->
            removeSession(session)
            session.release()
        }
        mediaSession = null
        fallbackPlayer?.release()
        fallbackPlayer = null
        attachedDelegate = null
        super.onDestroy()
    }

    private fun wrap(delegate: ExoPlayer): BuilderForwardingPlayer =
        BuilderForwardingPlayer(delegate, callbacks)

    private fun syncActivePlayer() {
        val session = mediaSession ?: return
        val kind = ActiveMediaRegistry.activeKind
        if (sessionActivityKind != kind) {
            sessionActivityKind = kind
            session.setSessionActivity(sessionActivityIntent(kind))
        }
        val target = resolveActiveExoPlayer() ?: fallbackPlayer ?: return
        if (attachedDelegate !== target) {
            attachedDelegate = target
            session.setPlayer(wrap(target))
        }
    }

    private fun sessionActivityIntent(kind: MediaKind?): PendingIntent {
        val intent = Intent(this, MainActivity::class.java)
            .setAction(Podcasts.ACTION_NOW_PLAYING)
            .putExtra(Podcasts.EXTRA_OPEN_NOW_PLAYING, true)
            .apply {
                if (kind != null) putExtra(EXTRA_MEDIA_KIND, kind.name)
            }
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val requestCode = when (kind) {
            MediaKind.PODCAST -> 101
            MediaKind.ARTICLE -> 102
            MediaKind.VIDEO -> 103
            null -> 100
        }
        return PendingIntent.getActivity(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun resolveActiveExoPlayer(): ExoPlayer? = when (ActiveMediaRegistry.activeKind) {
        MediaKind.PODCAST -> PodcastPlayer.currentExoPlayer()
        MediaKind.ARTICLE -> ArticleMedia.player?.currentExoPlayer()
        MediaKind.VIDEO -> VideoMedia.player?.currentExoPlayer()
        null -> null
    }

    private fun persistActivePlayback() {
        when (ActiveMediaRegistry.activeKind) {
            MediaKind.PODCAST -> PodcastPlayer.persist()
            MediaKind.ARTICLE -> ArticleMedia.player?.persist()
            MediaKind.VIDEO -> VideoMedia.player?.persist()
            null -> {
                PodcastPlayer.persist()
                ArticleMedia.player?.persist()
                VideoMedia.player?.persist()
            }
        }
    }

    private fun isAnyMediaPlaying(): Boolean {
        val kind = ActiveMediaRegistry.activeKind
        return when (kind) {
            MediaKind.PODCAST -> PodcastPlayer.state.value.playing
            MediaKind.ARTICLE -> ArticleMedia.player?.state?.value?.playing == true
            MediaKind.VIDEO -> VideoMedia.player?.state?.value?.playing == true
            null -> PodcastPlayer.state.value.playing ||
                ArticleMedia.player?.state?.value?.playing == true ||
                VideoMedia.player?.state?.value?.playing == true
        }
    }

    companion object {
        private const val TAG = "BuilderMediaSession"
        const val SESSION_ID = "builder-media"
        const val CHANNEL_ID = "builder-media"
        const val NOTIFICATION_ID = 44
        const val ACTION_SYNC = "xyz.cdr.builderlauncher.media.SYNC"
        const val ACTION_STOP = "xyz.cdr.builderlauncher.media.STOP"
        const val EXTRA_MEDIA_KIND = "xyz.cdr.builderlauncher.media.KIND"

        internal fun shouldStopOnStart(
            action: String?,
            hasActiveMedia: Boolean,
            isAnyPlaying: Boolean,
        ): Boolean = (action == null || action == ACTION_STOP) && !hasActiveMedia && !isAnyPlaying

        internal fun isTrustedController(
            isMediaNotificationController: Boolean,
            controllerPackage: String?,
            ownPackage: String,
        ): Boolean = isMediaNotificationController || controllerPackage == ownPackage

        private fun activeExoPlayer(): ExoPlayer? = when (ActiveMediaRegistry.activeKind) {
            MediaKind.PODCAST -> PodcastPlayer.currentExoPlayer()
            MediaKind.ARTICLE -> ArticleMedia.player?.currentExoPlayer()
            MediaKind.VIDEO -> VideoMedia.player?.currentExoPlayer()
            null -> null
        }

        private fun isActivePlayerRunning(): Boolean {
            val exo = activeExoPlayer() ?: return false
            return runCatching { exo.isPlaying || exo.playWhenReady }.getOrDefault(false)
        }

        fun start(context: Context) {
            if (ActiveMediaRegistry.active.value == null || activeExoPlayer() == null) return
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, BuilderMediaSessionService::class.java).setAction(ACTION_SYNC)
            val started = runCatching { appCtx.startService(intent) != null }.getOrDefault(false)
            if (!started && isActivePlayerRunning()) {
                runCatching { ContextCompat.startForegroundService(appCtx, intent) }
            }
        }

        fun sync(context: Context) {
            start(context)
        }

        fun stop(context: Context) {
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, BuilderMediaSessionService::class.java)
            runCatching { appCtx.stopService(intent) }
        }
    }
}
