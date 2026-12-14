package xyz.cdr.builderlauncher.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.TextureView
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.podcasts.PodcastPlaybackService
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.read.ArticleMedia
import xyz.cdr.builderlauncher.read.ArticlePlaybackService
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.videos.ChannelFeedVideo
import xyz.cdr.builderlauncher.videos.PickedVideo
import xyz.cdr.builderlauncher.videos.SavedChannel
import xyz.cdr.builderlauncher.videos.SavedVideo
import xyz.cdr.builderlauncher.videos.VideoChannels
import xyz.cdr.builderlauncher.videos.VideoDownloads
import xyz.cdr.builderlauncher.videos.VideoMedia
import xyz.cdr.builderlauncher.videos.VideoPlaybackService
import xyz.cdr.builderlauncher.videos.VideoPlayer
import xyz.cdr.builderlauncher.videos.VideoSearchHit
import xyz.cdr.builderlauncher.videos.Videos
import xyz.cdr.builderlauncher.videos.VideosRepository

@Composable
fun SavedVideoCount(): Int {
    val repo = VideoMedia.videos ?: return 0
    val saved by repo.videos.collectAsState()
    return saved.size
}

@Composable
fun VideosHost(
    openId: String?,
    onOpen: (String) -> Unit,
    onBack: () -> Unit,
    searchHits: List<VideoSearchHit> = emptyList(),
    searchBusy: Boolean = false,
    searchQuery: String = "",
    onPickSearchHit: (VideoSearchHit) -> Unit = {},
    onClearSearch: () -> Unit = {},
    onFloat: () -> Unit = {},
    onEnterPip: () -> Unit = {},
    resolverUrl: String = "",
    fullscreen: Boolean = false,
    onToggleFullscreen: () -> Unit = {},
) {
    val repo = VideoMedia.videos ?: return
    val player = VideoMedia.player ?: return
    val downloads = VideoMedia.downloads
    val saved by repo.videos.collectAsState()
    val progressMap by repo.progress.collectAsState()
    val channels by repo.channels.collectAsState()
    val playback by player.state.collectAsState()
    val emptyIds = remember { MutableStateFlow(emptySet<String>()) }
    val emptyProgress = remember { MutableStateFlow(emptyMap<String, Float>()) }
    val downloadedIds by (downloads?.downloadedIds ?: emptyIds).collectAsState()
    val downloadProgress by (downloads?.progress ?: emptyProgress).collectAsState()
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var loadingVideoId by remember { mutableStateOf<String?>(null) }
    var forceOpenId by remember { mutableStateOf<String?>(null) }
    var descriptionOpen by remember(openId) { mutableStateOf(false) }
    var scrubbing by remember(openId) { mutableStateOf(false) }
    var scrubFraction by remember(openId) { mutableFloatStateOf(0f) }
    var channelFeed by remember { mutableStateOf<List<ChannelFeedVideo>>(emptyList()) }
    var channelFeedBusy by remember { mutableStateOf(false) }
    var channelFeedEpoch by remember { mutableIntStateOf(0) }

    LaunchedEffect(channels, channelFeedEpoch) {
        if (channels.isEmpty()) {
            channelFeed = emptyList()
            channelFeedBusy = false
            return@LaunchedEffect
        }
        channelFeedBusy = true
        channelFeed = VideoChannels.fetchAllFeeds(channels)
        channelFeedBusy = false
    }

    LaunchedEffect(openId) {
        if (openId == null) return@LaunchedEffect
        val video = saved.find { it.id == openId } ?: return@LaunchedEffect
        if (player.state.value.videoId == openId) return@LaunchedEffect
        val force = forceOpenId == openId
        forceOpenId = null
        loadingVideoId = openId
        val startMs = Videos.resumePositionMs(
            repo.progress.value[video.id]?.positionMs ?: 0L,
            video.durationMs,
        )
        playSaved(
            context = ctx,
            videos = repo,
            player = player,
            video = video,
            audioOnly = false,
            startMs = startMs,
            resolverUrl = resolverUrl,
            forceResolve = force,
        )
        if (loadingVideoId == openId) loadingVideoId = null
    }

    // Re-process forces a fresh resolve, skipping any offline file, so a
    // failed or stale stream is retried through the current resolver chain.
    fun reprocess(video: SavedVideo) {
        if (openId == video.id || player.state.value.videoId == video.id) {
            scope.launch {
                loadingVideoId = video.id
                playSaved(ctx, repo, player, video, audioOnly = false, resolverUrl = resolverUrl, forceResolve = true)
                if (loadingVideoId == video.id) loadingVideoId = null
            }
        } else {
            forceOpenId = video.id
            onOpen(video.id)
        }
    }

    if (openId != null) {
        val video = saved.find { it.id == openId }
        val isThis = playback.videoId == openId
        val isLoading = loadingVideoId == openId && !isThis
        val savedPosMs = progressMap[openId]?.positionMs ?: 0L
        val durationMs = if (isThis && playback.durationMs > 0L) playback.durationMs else video?.durationMs ?: 0L
        val positionMs = if (isThis) playback.positionMs else savedPosMs
        val liveFraction = if (durationMs > 0L) (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f) else 0f
        val displayPosMs = if (scrubbing) (scrubFraction * durationMs).toLong() else positionMs
        val title = video?.title?.ifBlank { playback.title } ?: playback.title.ifBlank { Videos.TITLE }
        val author = video?.author?.ifBlank { playback.author } ?: playback.author
        val channelId = if (isThis) playback.channelId else ""
        val subscribed = channelId.isNotBlank() && channels.any { it.channelId == channelId }
        val dlKey = VideoDownloads.storageKey(openId)
        val isDownloaded = dlKey.isNotEmpty() && dlKey in downloadedIds
        val dlFraction = if (dlKey.isNotEmpty()) downloadProgress[dlKey] else null
        val hasCaptions = isThis && playback.captionTracks.isNotEmpty()

        fun togglePlay() {
            val target = video ?: return
            if (isThis && playback.playing) {
                player.pause()
            } else if (isThis && player.canResume()) {
                pauseOtherMedia(ctx)
                player.resume()
                VideoPlaybackService.start(ctx, target.title)
            } else {
                val startMs = if (isThis) playback.positionMs else Videos.resumePositionMs(savedPosMs, target.durationMs)
                scope.launch {
                    loadingVideoId = target.id
                    playSaved(ctx, repo, player, target, audioOnly = false, startMs = startMs, resolverUrl = resolverUrl)
                    if (loadingVideoId == target.id) loadingVideoId = null
                }
            }
        }

        Column(Modifier.fillMaxSize()) {
            val videoBoxContent: @Composable (Modifier) -> Unit = { boxModifier ->
                if (isThis && !playback.audioOnly && playback.hasPicture) {
                    var textureRef by remember(openId) { mutableStateOf<TextureView?>(null) }
                    DisposableEffect(player, openId) {
                        onDispose { player.detach(textureRef) }
                    }
                    Box(modifier = boxModifier.background(Color.Black)) {
                        AndroidView(
                            factory = { context ->
                                TextureView(context).also { view ->
                                    textureRef = view
                                    player.attachTexture(view)
                                }
                            },
                            update = { view ->
                                if (textureRef !== view) {
                                    textureRef = view
                                    player.attachTexture(view)
                                }
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                        playback.lastSkipLabel?.takeIf { it.isNotBlank() }?.let { skipLabel ->
                            Text(
                                text = skipLabel,
                                color = Accent,
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .padding(8.dp)
                                    .background(Color.Black.copy(alpha = 0.78f), RoundedCornerShape(4.dp))
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                        if (playback.captionsEnabled && playback.activeCaptionText.isNotBlank()) {
                            CaptionOverlayPill(
                                text = playback.activeCaptionText,
                                modifier = Modifier
                                    .align(Alignment.BottomCenter)
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                            )
                        }
                    }
                } else {
                    Box(
                        modifier = if (fullscreen) {
                            boxModifier.background(Color.Black)
                        } else {
                            Modifier.fillMaxWidth().height(96.dp).border(1.dp, Line)
                        },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = when {
                                isLoading -> "Loading video…"
                                isThis && playback.audioOnly -> "Audio only"
                                else -> "Tap play to watch"
                            },
                            color = Dim,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        if (isThis) {
                            playback.lastSkipLabel?.takeIf { it.isNotBlank() }?.let { skipLabel ->
                                Text(
                                    text = skipLabel,
                                    color = Accent,
                                    style = MaterialTheme.typography.labelSmall,
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(6.dp),
                                )
                            }
                        }
                    }
                }
            }

            if (fullscreen) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = title,
                        color = Paper,
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = "exit",
                        color = Accent,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .semantics { contentDescription = "exit fullscreen" }
                            .clickable(onClick = onToggleFullscreen)
                            .padding(vertical = 4.dp),
                    )
                }
            } else {
                ScreenHeader(
                    title = Videos.TITLE,
                    leading = { ScreenBack("<", onBack = onBack) },
                )
            }

            val controlsContent: @Composable () -> Unit = {
                val isLive = isThis && playback.isLive
                Slider(
                    value = when {
                        isLive -> 1f
                        scrubbing -> scrubFraction
                        else -> liveFraction
                    },
                    onValueChange = {
                        scrubbing = true
                        scrubFraction = it
                    },
                    onValueChangeFinished = {
                        scrubbing = false
                        if (isThis && !isLive && durationMs > 0L) {
                            player.seekTo((scrubFraction * durationMs).toLong())
                        }
                    },
                    enabled = isThis && !isLive && durationMs > 0L,
                    colors = SliderDefaults.colors(
                        thumbColor = Accent,
                        activeTrackColor = Accent,
                        inactiveTrackColor = Line,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        if (isLive) "● LIVE" else Videos.formatTime(displayPosMs),
                        color = if (isLive) Accent else Dim,
                        style = MaterialTheme.typography.labelSmall,
                    )
                    Text(
                        if (isLive) "" else Videos.formatTime(durationMs),
                        color = Dim,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
                Spacer(Modifier.height(6.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "−15s",
                        color = Paper,
                        modifier = Modifier
                            .semantics { contentDescription = "back 15 seconds" }
                            .clickable(enabled = isThis) { player.skip(-15_000L) }
                            .padding(vertical = 8.dp, horizontal = 4.dp),
                    )
                    PlayPauseIcon(
                        playing = isThis && playback.playing,
                        modifier = Modifier
                            .semantics { contentDescription = if (isThis && playback.playing) "pause" else "play" }
                            .clickable { togglePlay() }
                            .padding(vertical = 8.dp, horizontal = 12.dp),
                    )
                    Text(
                        text = "+15s",
                        color = Paper,
                        modifier = Modifier
                            .semantics { contentDescription = "forward 15 seconds" }
                            .clickable(enabled = isThis) { player.skip(15_000L) }
                            .padding(vertical = 8.dp, horizontal = 4.dp),
                    )
                }
                Spacer(Modifier.height(4.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = FloatingVideoLogic.formatSpeed(playback.speed),
                        color = Accent,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .semantics { contentDescription = "playback speed" }
                            .clickable { player.setSpeed(FloatingVideoLogic.nextSpeed(playback.speed)) }
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                    )
                    Text(
                        text = "CC",
                        color = when {
                            hasCaptions && playback.captionsEnabled -> Accent
                            hasCaptions -> Paper
                            else -> Dim
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .semantics { contentDescription = if (playback.captionsEnabled) "disable captions" else "enable captions" }
                            .clickable(enabled = hasCaptions) { player.toggleCaptions() }
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                    )
                    if (!fullscreen) {
                        Text(
                            text = "float",
                            color = if (isThis && playback.hasPicture) Accent else Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier
                                .semantics { contentDescription = "float video" }
                                .clickable(enabled = isThis && playback.hasPicture) {
                                    if (playback.audioOnly) player.setAudioOnly(false)
                                    onFloat()
                                }
                                .padding(vertical = 6.dp, horizontal = 4.dp),
                        )
                    }
                    Text(
                        text = "pip",
                        color = if (isThis && playback.hasPicture) Accent else Dim,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .semantics { contentDescription = "picture in picture" }
                            .clickable(enabled = isThis && playback.hasPicture) {
                                if (playback.audioOnly) player.setAudioOnly(false)
                                onEnterPip()
                            }
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                    )
                    Text(
                        text = if (fullscreen) "exit" else "full",
                        color = Accent,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .semantics { contentDescription = if (fullscreen) "exit fullscreen" else "fullscreen" }
                            .clickable(onClick = onToggleFullscreen)
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                    )
                }
            }

            if (fullscreen) {
                videoBoxContent(Modifier.fillMaxWidth().weight(1f))
                Spacer(Modifier.height(6.dp))
                controlsContent()
            } else {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .clipToBounds()
                        .verticalScroll(rememberScrollState()),
                ) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = title,
                        color = Paper,
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (author.isNotBlank() || channelId.isNotBlank()) {
                        Spacer(Modifier.height(2.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            if (author.isNotBlank()) {
                                Text(
                                    text = author,
                                    color = Dim,
                                    style = MaterialTheme.typography.bodyMedium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                            } else {
                                Spacer(Modifier.weight(1f))
                            }
                            if (channelId.isNotBlank()) {
                                Spacer(Modifier.width(8.dp))
                                VideoChip(
                                    label = if (subscribed) "Subscribed" else "Subscribe",
                                    selected = subscribed,
                                    onClick = {
                                        if (subscribed) {
                                            repo.unsubscribeChannel(channelId)
                                            Toast.makeText(ctx, "Unsubscribed", Toast.LENGTH_SHORT).show()
                                        } else {
                                            repo.subscribeChannel(
                                                SavedChannel(
                                                    channelId = channelId,
                                                    title = author.ifBlank { channelId },
                                                    feedUrl = Videos.channelFeedUrl(channelId),
                                                ),
                                            )
                                            Toast.makeText(ctx, "Subscribed", Toast.LENGTH_SHORT).show()
                                        }
                                    },
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    videoBoxContent(Modifier.fillMaxWidth().aspectRatio(16f / 9f))
                    Spacer(Modifier.height(4.dp))
                    controlsContent()

                    if (isThis || video != null) {
                        Spacer(Modifier.height(8.dp))
                        LazyRow(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (isThis && playback.hasPicture) {
                                item(key = "q-auto") {
                                    val autoLabel = when {
                                        playback.offline -> VideoPlayer.LABEL_OFFLINE
                                        playback.isLive -> VideoPlayer.LABEL_LIVE
                                        else -> VideoPlayer.LABEL_AUTO
                                    }
                                    VideoChip(
                                        label = autoLabel,
                                        selected = !playback.audioOnly &&
                                            (playback.qualityLabel == VideoPlayer.LABEL_AUTO ||
                                                playback.qualityLabel == VideoPlayer.LABEL_OFFLINE ||
                                                playback.qualityLabel == VideoPlayer.LABEL_LIVE),
                                        onClick = {
                                            if (playback.isLive) {
                                                player.setAudioOnly(false)
                                            } else {
                                                player.selectAutoQuality()
                                            }
                                        },
                                    )
                                }
                                items(playback.qualities, key = { "q-${it.height}" }) { quality ->
                                    VideoChip(
                                        label = quality.label,
                                        selected = !playback.audioOnly && playback.qualityLabel == quality.label,
                                        onClick = { player.selectQuality(quality) },
                                    )
                                }
                            }
                            if (isThis) {
                                item(key = "q-audio") {
                                    VideoChip(
                                        label = "Audio only",
                                        selected = playback.audioOnly,
                                        onClick = { player.setAudioOnly(true) },
                                    )
                                }
                            }
                            if (video != null) {
                                item(key = "open-browser") {
                                    VideoChip(
                                        label = "Open in browser",
                                        selected = false,
                                        onClick = { openVideoInBrowser(ctx, video.url) },
                                    )
                                }
                                item(key = "copy-link") {
                                    VideoChip(
                                        label = "Copy link",
                                        selected = false,
                                        onClick = { copyVideoLink(ctx, video.url) },
                                    )
                                }
                                item(key = "reprocess") {
                                    VideoChip(
                                        label = "Re-process",
                                        selected = false,
                                        onClick = { reprocess(video) },
                                    )
                                }
                            }
                            if (isThis && downloads != null && video != null && !playback.isLive) {
                                item(key = "q-download") {
                                    val dlLabel = when {
                                        dlFraction != null -> "Downloading ${(dlFraction * 100f).toInt().coerceIn(0, 100)}%"
                                        isDownloaded -> "Downloaded ×"
                                        else -> "Download"
                                    }
                                    VideoChip(
                                        label = dlLabel,
                                        selected = isDownloaded || dlFraction != null,
                                        onClick = {
                                            if (dlFraction != null) return@VideoChip
                                            if (isDownloaded) {
                                                downloads.deleteDownload(video.id)
                                                Toast.makeText(ctx, "Removed download", Toast.LENGTH_SHORT).show()
                                            } else {
                                                scope.launch {
                                                    val picked = player.currentPicked()
                                                        ?: repo.resolve(video.url, resolverUrl)
                                                    val streamUrl = picked?.let { VideoDownloads.bestDownloadUrl(it) }.orEmpty()
                                                    if (streamUrl.isBlank()) {
                                                        Toast.makeText(ctx, "Download unavailable", Toast.LENGTH_SHORT).show()
                                                        return@launch
                                                    }
                                                    val file = downloads.download(video.id, streamUrl)
                                                    Toast.makeText(
                                                        ctx,
                                                        if (file != null) "Downloaded for offline playback" else "Download failed",
                                                        Toast.LENGTH_SHORT,
                                                    ).show()
                                                }
                                            }
                                        },
                                    )
                                }
                            }
                        }

                    if (isThis && playback.captionTracks.isNotEmpty()) {
                            Spacer(Modifier.height(8.dp))
                            LazyRow(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                item(key = "cc-off") {
                                    VideoChip(
                                        label = "CC Off",
                                        selected = !playback.captionsEnabled,
                                        onClick = { player.selectCaptionTrack(null) },
                                    )
                                }
                                items(
                                    playback.captionTracks,
                                    key = { "cc-${it.languageCode}-${it.isAuto}-${it.name}" },
                                ) { track ->
                                    val label = if (track.isAuto) "${track.name} (auto)" else track.name
                                    VideoChip(
                                        label = label,
                                        selected = playback.captionsEnabled && playback.activeCaptionTrack == track,
                                        onClick = { player.selectCaptionTrack(track) },
                                    )
                                }
                            }
                        }

                        if (isThis && playback.chapters.isNotEmpty()) {
                            Spacer(Modifier.height(14.dp))
                            HorizontalDivider(color = Line)
                            Spacer(Modifier.height(10.dp))
                            Text("Chapters", color = Dim, style = MaterialTheme.typography.labelSmall)
                            Spacer(Modifier.height(6.dp))
                            val activeIdx = playback.chapters.indexOfLast { it.startMs <= positionMs }
                            playback.chapters.forEachIndexed { idx, chapter ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { player.seekTo(chapter.startMs) }
                                        .padding(vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        text = Videos.formatTime(chapter.startMs),
                                        color = Accent,
                                        style = MaterialTheme.typography.bodyMedium,
                                    )
                                    Spacer(Modifier.width(10.dp))
                                    Text(
                                        text = chapter.title,
                                        color = if (idx == activeIdx) Accent else Paper,
                                        style = MaterialTheme.typography.bodyMedium,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }

                        if (isThis && playback.description.isNotBlank()) {
                            Spacer(Modifier.height(14.dp))
                            HorizontalDivider(color = Line)
                            Spacer(Modifier.height(10.dp))
                            Text(
                                text = if (descriptionOpen) "Description ▾" else "Description ▸",
                                color = Dim,
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier
                                    .clickable { descriptionOpen = !descriptionOpen }
                                    .padding(vertical = 4.dp),
                            )
                            if (descriptionOpen) {
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    text = playback.description,
                                    color = Paper,
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }
        }
    } else {
        Column(Modifier.fillMaxSize()) {
            ScreenHeader(
                title = Videos.TITLE,
                leading = { ScreenBack("<", onBack = onBack) },
            )
            Spacer(Modifier.height(8.dp))
            LazyColumn(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (searchBusy) {
                    item(key = "search-busy") {
                        Text(
                            "Searching YouTube…",
                            color = Dim,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.padding(vertical = 6.dp),
                        )
                    }
                } else if (searchQuery.isNotBlank()) {
                    item(key = "search-header") {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "Results: $searchQuery",
                                color = Dim,
                                style = MaterialTheme.typography.labelSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(12.dp))
                            Text(
                                text = "clear",
                                color = Accent,
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier
                                    .clickable(onClick = onClearSearch)
                                    .padding(vertical = 2.dp),
                            )
                        }
                    }
                    if (searchHits.isEmpty()) {
                        item(key = "search-empty") {
                            Text("No videos found.", color = Dim, modifier = Modifier.padding(vertical = 6.dp))
                        }
                    } else {
                        items(searchHits, key = { "hit-" + it.id }) { hit ->
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { onPickSearchHit(hit) }
                                    .padding(vertical = 6.dp),
                            ) {
                                Text(
                                    text = hit.title,
                                    color = Paper,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                val meta = buildString {
                                    if (hit.author.isNotBlank()) append(hit.author)
                                    if (hit.durationMs > 0L) {
                                        if (isNotEmpty()) append(" · ")
                                        append(Videos.formatTime(hit.durationMs))
                                    }
                                }
                                if (meta.isNotEmpty()) {
                                    Text(meta, color = Dim, style = MaterialTheme.typography.bodyMedium)
                                }
                            }
                        }
                    }
                    if (saved.isNotEmpty()) {
                        item(key = "saved-divider") {
                            Spacer(Modifier.height(6.dp))
                            HorizontalDivider(color = Line)
                            Spacer(Modifier.height(6.dp))
                            Text("Saved", color = Dim, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                } else {
                    if (channels.isNotEmpty()) {
                        item(key = "channels-header") {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("Channels", color = Dim, style = MaterialTheme.typography.labelSmall)
                                Text(
                                    text = if (channelFeedBusy) "refreshing…" else "refresh",
                                    color = if (channelFeedBusy) Dim else Accent,
                                    style = MaterialTheme.typography.labelSmall,
                                    modifier = Modifier
                                        .clickable(enabled = !channelFeedBusy) { channelFeedEpoch++ }
                                        .padding(vertical = 2.dp),
                                )
                            }
                        }
                        item(key = "channels-row") {
                            LazyRow(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(channels, key = { "ch-${it.channelId}" }) { channel ->
                                    val shape = RoundedCornerShape(6.dp)
                                    Row(
                                        modifier = Modifier
                                            .border(1.dp, Line, shape)
                                            .padding(horizontal = 10.dp, vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text(
                                            text = channel.title.ifBlank { channel.channelId },
                                            color = Paper,
                                            style = MaterialTheme.typography.labelSmall,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Text(
                                            text = "×",
                                            color = Dim,
                                            style = MaterialTheme.typography.labelSmall,
                                            modifier = Modifier
                                                .semantics { contentDescription = "unsubscribe ${channel.title}" }
                                                .clickable { repo.unsubscribeChannel(channel.channelId) }
                                                .padding(horizontal = 2.dp),
                                        )
                                    }
                                }
                            }
                        }
                        if (channelFeedBusy && channelFeed.isEmpty()) {
                            item(key = "feed-busy") {
                                Text(
                                    "Loading channel feed…",
                                    color = Dim,
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.padding(vertical = 4.dp),
                                )
                            }
                        } else if (channelFeed.isNotEmpty()) {
                            item(key = "feed-header") {
                                Text("Feed", color = Dim, style = MaterialTheme.typography.labelSmall)
                            }
                            items(channelFeed.take(20), key = { "feed-${it.id}" }) { entry ->
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            playFeedVideo(scope, ctx, entry, resolverUrl = resolverUrl, onSaved = onOpen)
                                        }
                                        .padding(vertical = 6.dp),
                                ) {
                                    Text(
                                        text = entry.title,
                                        color = Paper,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    if (entry.author.isNotBlank()) {
                                        Text(
                                            text = entry.author,
                                            color = Dim,
                                            style = MaterialTheme.typography.bodyMedium,
                                        )
                                    }
                                }
                            }
                        }
                        if (saved.isNotEmpty()) {
                            item(key = "saved-channels-divider") {
                                Spacer(Modifier.height(4.dp))
                                HorizontalDivider(color = Line)
                                Spacer(Modifier.height(4.dp))
                                Text("Saved", color = Dim, style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    } else if (saved.isEmpty()) {
                        item(key = "empty") {
                            Text(
                                "Search YouTube, paste a video URL, or @channel.",
                                color = Dim,
                                modifier = Modifier.padding(vertical = 8.dp),
                            )
                        }
                    }
                }
                items(saved, key = { it.id }) { video ->
                    val savedProg = progressMap[video.id]
                    val offline = VideoDownloads.storageKey(video.id) in downloadedIds
                    val meta = buildString {
                        if (video.author.isNotBlank()) append(video.author)
                        val pos = savedProg?.positionMs ?: 0L
                        val dur = savedProg?.durationMs?.takeIf { it > 0L } ?: video.durationMs
                        if (pos > 0L && dur > 0L) {
                            if (isNotEmpty()) append(" · ")
                            append("${Videos.formatTime(pos)} / ${Videos.formatTime(dur)}")
                        } else if (dur > 0L) {
                            if (isNotEmpty()) append(" · ")
                            append(Videos.formatTime(dur))
                        }
                        if (offline) {
                            if (isNotEmpty()) append(" · ")
                            append("offline")
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .clickable { onOpen(video.id) }
                                .padding(vertical = 8.dp),
                        ) {
                            Text(
                                text = video.title,
                                color = if (playback.videoId == video.id) Accent else Paper,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (meta.isNotEmpty()) {
                                Text(meta, color = Dim, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                        Text(
                            "↻",
                            color = Dim,
                            modifier = Modifier
                                .semantics { contentDescription = "re-process video" }
                                .clickable { reprocess(video) }
                                .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                        )
                        DeleteIcon(
                            Modifier
                                .semantics { contentDescription = "delete video" }
                                .clickable {
                                    if (player.state.value.videoId == video.id) {
                                        VideoMedia.stop(ctx)
                                    }
                                    downloads?.deleteDownload(video.id)
                                    repo.remove(video.id)
                                }
                                .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun VideoChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(6.dp)
    Text(
        text = label,
        color = if (selected) Accent else Dim,
        style = MaterialTheme.typography.labelSmall,
        modifier = Modifier
            .border(1.dp, if (selected) Accent else Line, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
    )
}

fun subscribeVideoChannel(
    scope: CoroutineScope,
    context: Context,
    raw: String,
    onDone: () -> Unit = {},
) {
    val videos = VideoMedia.videos ?: return
    scope.launch {
        val feed = VideoChannels.fetchFeed(raw)
        if (feed == null || feed.channelId.isBlank()) {
            Toast.makeText(context, "Could not find channel", Toast.LENGTH_SHORT).show()
            return@launch
        }
        videos.subscribeChannel(
            SavedChannel(
                channelId = feed.channelId,
                title = feed.title.ifBlank { feed.channelId },
                feedUrl = feed.feedUrl.ifBlank { Videos.channelFeedUrl(feed.channelId) },
            ),
        )
        Toast.makeText(context, "Subscribed to ${feed.title.ifBlank { feed.channelId }}", Toast.LENGTH_SHORT).show()
        onDone()
    }
}

fun submitSavedVideo(
    scope: CoroutineScope,
    context: Context,
    line: String,
    resolverUrl: String = "",
    onSaved: (String) -> Unit,
) {
    val videos = VideoMedia.videos ?: return
    val player = VideoMedia.player ?: return
    val raw = line.trim()
    if (raw.isEmpty()) return
    scope.launch {
        val picked = videos.resolve(raw, resolverUrl) ?: run {
            Toast.makeText(context, Videos.FAILED, Toast.LENGTH_SHORT).show()
            return@launch
        }
        val ytId = Videos.youtubeId(raw)
        val saved = SavedVideo(
            id = picked.id.ifBlank { Videos.savedId(ytId) },
            url = Videos.canonicalUrl(ytId),
            title = picked.title,
            author = picked.author,
            durationMs = picked.durationMs,
        )
        videos.remember(saved)
        val startMs = if (picked.isLive) 0L else Videos.resumePositionMs(videos.progress.value[saved.id]?.positionMs ?: 0L, saved.durationMs)
        playSaved(
            context = context,
            videos = videos,
            player = player,
            video = saved,
            audioOnly = false,
            resolved = picked,
            startMs = startMs,
            resolverUrl = resolverUrl,
        )
        onSaved(saved.id)
    }
}

fun playSearchHit(
    scope: CoroutineScope,
    context: Context,
    hit: VideoSearchHit,
    resolverUrl: String = "",
    onSaved: (String) -> Unit,
) {
    val videos = VideoMedia.videos ?: return
    val player = VideoMedia.player ?: return
    scope.launch {
        val picked = videos.resolve(hit.url, resolverUrl) ?: run {
            Toast.makeText(context, Videos.FAILED, Toast.LENGTH_SHORT).show()
            return@launch
        }
        val saved = SavedVideo(
            id = picked.id.ifBlank { Videos.savedId(hit.id) },
            url = hit.url,
            title = picked.title.ifBlank { hit.title },
            author = picked.author.ifBlank { hit.author },
            durationMs = picked.durationMs.takeIf { it > 0L } ?: hit.durationMs,
        )
        videos.remember(saved)
        val startMs = if (picked.isLive) 0L else Videos.resumePositionMs(videos.progress.value[saved.id]?.positionMs ?: 0L, saved.durationMs)
        playSaved(
            context = context,
            videos = videos,
            player = player,
            video = saved,
            audioOnly = false,
            resolved = picked,
            startMs = startMs,
            resolverUrl = resolverUrl,
        )
        onSaved(saved.id)
    }
}

fun playFeedVideo(
    scope: CoroutineScope,
    context: Context,
    entry: ChannelFeedVideo,
    resolverUrl: String = "",
    onSaved: (String) -> Unit,
) {
    playSearchHit(
        scope = scope,
        context = context,
        hit = VideoSearchHit(
            id = entry.id,
            url = entry.url.ifBlank { Videos.canonicalUrl(entry.id) },
            title = entry.title,
            author = entry.author,
            thumbnailUrl = entry.thumbnailUrl,
        ),
        resolverUrl = resolverUrl,
        onSaved = onSaved,
    )
}

suspend fun playSaved(
    context: Context,
    videos: VideosRepository,
    player: VideoPlayer,
    video: SavedVideo,
    audioOnly: Boolean,
    resolved: PickedVideo? = null,
    startMs: Long = 0L,
    resolverUrl: String = "",
    forceResolve: Boolean = false,
) {
    val local = VideoMedia.downloads?.localFile(video.id)
    if (!forceResolve && resolved == null && local != null) {
        pauseOtherMedia(context)
        player.playLocal(video, local, audioOnly, startMs)
        VideoPlaybackService.start(context, video.title)
        return
    }
    val picked = if (forceResolve) videos.resolve(video.url, resolverUrl) else resolved ?: videos.resolve(video.url, resolverUrl)
    if (picked == null || (local == null && picked.audioUrl.isBlank() && picked.videoUrl.isBlank())) {
        Toast.makeText(context, Videos.FAILED, Toast.LENGTH_SHORT).show()
        return
    }
    pauseOtherMedia(context)
    player.play(video, picked, audioOnly, startMs, localFile = if (forceResolve) null else local)
    VideoPlaybackService.start(context, video.title)
}

internal fun pauseOtherMedia(context: Context) {
    PodcastPlayer.pause()
    PodcastPlaybackService.stop(context)
    ArticleMedia.player?.pause()
    ArticleMedia.speaker?.pause()
    ArticlePlaybackService.stop(context)
}

internal fun openVideoInBrowser(ctx: Context, url: String) {
    val parsed = Uri.parse(url.trim())
    val scheme = parsed.scheme?.lowercase()
    if (scheme != "http" && scheme != "https") {
        Toast.makeText(ctx, "Unsupported video URL", Toast.LENGTH_SHORT).show()
        return
    }
    val intent = Intent(Intent.ACTION_VIEW, parsed).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        ctx.startActivity(intent)
    } catch (_: Exception) {
        Toast.makeText(ctx, "No browser available", Toast.LENGTH_SHORT).show()
    }
}

internal fun copyVideoLink(ctx: Context, url: String) {
    val clean = url.trim()
    if (clean.isEmpty()) {
        Toast.makeText(ctx, "No video link available", Toast.LENGTH_SHORT).show()
        return
    }
    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    if (cm == null) {
        Toast.makeText(ctx, "Clipboard unavailable", Toast.LENGTH_SHORT).show()
        return
    }
    cm.setPrimaryClip(ClipData.newPlainText("Video URL", clean))
    Toast.makeText(ctx, "Copied video link", Toast.LENGTH_SHORT).show()
}

internal fun handleVideosCommandInput(
    scope: CoroutineScope,
    ctx: Context,
    line: String,
    onVideosPage: Boolean,
    resolverUrl: String,
    currentSearchQuery: () -> String,
    onClearInput: () -> Unit,
    onExitPlayerToList: () -> Unit,
    onOpenVideo: (String) -> Unit,
    onSearchState: (query: String, busy: Boolean, hits: List<VideoSearchHit>) -> Unit,
) {
    val raw = line.trim()
    if (raw.isEmpty()) {
        onClearInput()
        if (onVideosPage) onSearchState("", false, emptyList())
        return
    }
    if (Videos.youtubeId(raw).isNotBlank()) {
        onSearchState("", false, emptyList())
        submitSavedVideo(scope, ctx, raw, resolverUrl = resolverUrl) { id ->
            onClearInput()
            onOpenVideo(id)
        }
    } else if (VideoChannels.looksLikeChannelInput(raw)) {
        onClearInput()
        if (!onVideosPage) onExitPlayerToList()
        subscribeVideoChannel(scope, ctx, raw)
    } else {
        onClearInput()
        if (!onVideosPage) onExitPlayerToList()
        val repo = VideoMedia.videos ?: return
        onSearchState(raw, true, emptyList())
        scope.launch {
            val hits = repo.search(raw, resolverUrl)
            if (currentSearchQuery() == raw) {
                onSearchState(raw, false, hits)
            }
        }
    }
}
