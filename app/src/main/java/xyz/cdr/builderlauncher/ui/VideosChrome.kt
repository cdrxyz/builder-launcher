package xyz.cdr.builderlauncher.ui

import android.content.Context
import android.view.SurfaceView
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.podcasts.PodcastPlaybackService
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.read.ArticleMedia
import xyz.cdr.builderlauncher.read.ArticlePlaybackService
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.videos.PickedVideo
import xyz.cdr.builderlauncher.videos.SavedVideo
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
    val saved by repo.videos.collectAsState()
    val progressMap by repo.progress.collectAsState()
    val playback by player.state.collectAsState()
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var loadingVideoId by remember { mutableStateOf<String?>(null) }
    var descriptionOpen by remember(openId) { mutableStateOf(false) }
    var scrubbing by remember(openId) { mutableStateOf(false) }
    var scrubFraction by remember(openId) { mutableFloatStateOf(0f) }

    LaunchedEffect(openId) {
        if (openId == null) return@LaunchedEffect
        val video = saved.find { it.id == openId } ?: return@LaunchedEffect
        if (player.state.value.videoId == openId) return@LaunchedEffect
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
        )
        if (loadingVideoId == openId) loadingVideoId = null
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
                Spacer(Modifier.height(6.dp))
                Text(
                    text = title,
                    color = Paper,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                val author = video?.author.orEmpty()
                if (author.isNotBlank()) {
                    Text(author, color = Dim, style = MaterialTheme.typography.bodyMedium)
                }
                Spacer(Modifier.height(8.dp))
            }

            if (isThis && !playback.audioOnly && playback.hasPicture) {
                var surfaceRef by remember(openId) { mutableStateOf<SurfaceView?>(null) }
                DisposableEffect(player, openId) {
                    onDispose { player.detach(surfaceRef) }
                }
                Box(
                    modifier = if (fullscreen) {
                        Modifier.fillMaxWidth().weight(1f).background(Color.Black)
                    } else {
                        Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black)
                    },
                ) {
                    AndroidView(
                        factory = { context ->
                            SurfaceView(context).also { view ->
                                surfaceRef = view
                                player.attach(view)
                            }
                        },
                        update = { view ->
                            surfaceRef = view
                            player.attach(view)
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            } else {
                Box(
                    modifier = if (fullscreen) {
                        Modifier.fillMaxWidth().weight(1f).background(Color.Black)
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
                }
            }

            val controlsContent: @Composable () -> Unit = {
                Slider(
                    value = if (scrubbing) scrubFraction else liveFraction,
                    onValueChange = {
                        scrubbing = true
                        scrubFraction = it
                    },
                    onValueChangeFinished = {
                        scrubbing = false
                        if (isThis && durationMs > 0L) {
                            player.seekTo((scrubFraction * durationMs).toLong())
                        }
                    },
                    enabled = isThis && durationMs > 0L,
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
                    Text(Videos.formatTime(displayPosMs), color = Dim, style = MaterialTheme.typography.labelSmall)
                    Text(Videos.formatTime(durationMs), color = Dim, style = MaterialTheme.typography.labelSmall)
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
                Spacer(Modifier.height(6.dp))
                controlsContent()
            } else {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                ) {
                    Spacer(Modifier.height(4.dp))
                    controlsContent()

                    if (isThis) {
                        Spacer(Modifier.height(8.dp))
                        LazyRow(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (playback.hasPicture) {
                                item(key = "q-auto") {
                                    VideoChip(
                                        label = VideoPlayer.LABEL_AUTO,
                                        selected = !playback.audioOnly && playback.qualityLabel == VideoPlayer.LABEL_AUTO,
                                        onClick = { player.selectAutoQuality() },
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
                            item(key = "q-audio") {
                                VideoChip(
                                    label = "Audio only",
                                    selected = playback.audioOnly,
                                    onClick = { player.setAudioOnly(true) },
                                )
                            }
                        }

                        if (playback.chapters.isNotEmpty()) {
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

                        if (playback.description.isNotBlank()) {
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
                } else if (saved.isEmpty()) {
                    item(key = "empty") {
                        Text(
                            "Search YouTube or paste a YouTube URL.",
                            color = Dim,
                            modifier = Modifier.padding(vertical = 8.dp),
                        )
                    }
                }
                items(saved, key = { it.id }) { video ->
                    val savedProg = progressMap[video.id]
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
                        DeleteIcon(
                            Modifier
                                .semantics { contentDescription = "delete video" }
                                .clickable {
                                    if (player.state.value.videoId == video.id) {
                                        VideoMedia.stop(ctx)
                                    }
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
        val startMs = Videos.resumePositionMs(videos.progress.value[saved.id]?.positionMs ?: 0L, saved.durationMs)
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
        val startMs = Videos.resumePositionMs(videos.progress.value[saved.id]?.positionMs ?: 0L, saved.durationMs)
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

suspend fun playSaved(
    context: Context,
    videos: VideosRepository,
    player: VideoPlayer,
    video: SavedVideo,
    audioOnly: Boolean,
    resolved: PickedVideo? = null,
    startMs: Long = 0L,
    resolverUrl: String = "",
) {
    val picked = resolved ?: videos.resolve(video.url, resolverUrl)
    if (picked == null || (picked.audioUrl.isBlank() && picked.videoUrl.isBlank())) {
        Toast.makeText(context, Videos.FAILED, Toast.LENGTH_SHORT).show()
        return
    }
    pauseOtherMedia(context)
    player.play(video, picked, audioOnly, startMs)
    VideoPlaybackService.start(context, video.title)
}

internal fun pauseOtherMedia(context: Context) {
    PodcastPlayer.pause()
    PodcastPlaybackService.stop(context)
    ArticleMedia.player?.pause()
    ArticleMedia.speaker?.pause()
    ArticlePlaybackService.stop(context)
}
