package xyz.cdr.builderlauncher.ui

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.commands.PrefixCommands
import xyz.cdr.builderlauncher.commands.PromptRouting
import xyz.cdr.builderlauncher.commands.SlashCommand
import xyz.cdr.builderlauncher.podcasts.DownloadProgress
import xyz.cdr.builderlauncher.podcasts.EpisodeOrder
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.PlaybackState
import xyz.cdr.builderlauncher.podcasts.PodcastDownload
import xyz.cdr.builderlauncher.podcasts.PodcastEpisode
import xyz.cdr.builderlauncher.podcasts.PodcastHit
import xyz.cdr.builderlauncher.podcasts.PodcastHomeRow
import xyz.cdr.builderlauncher.podcasts.PodcastOpml
import xyz.cdr.builderlauncher.podcasts.PodcastPlaybackService
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.podcasts.PodcastsRepository
import xyz.cdr.builderlauncher.read.ArticleControls
import xyz.cdr.builderlauncher.read.ArticlePlaybackService
import xyz.cdr.builderlauncher.read.ArticlePlayer
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.ReadPlayback
import xyz.cdr.builderlauncher.read.ReadSpeaker
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.videos.SavedVideo
import xyz.cdr.builderlauncher.videos.VideoMedia
import xyz.cdr.builderlauncher.videos.VideoPlayback
import xyz.cdr.builderlauncher.videos.VideoPlaybackService
import xyz.cdr.builderlauncher.videos.Videos

@Composable
internal fun PodcastPlayerCallbacksEffect(
    ctx: Context,
    podcasts: PodcastsRepository,
    isEpisodePage: () -> Boolean,
    onPlayEpisode: (PodcastEpisode) -> Unit,
    onOpenEpisode: (String) -> Unit,
) {
    DisposableEffect(Unit) {
        PodcastPlayer.onProgress = { id, pos, dur, done ->
            podcasts.saveProgress(id, pos, dur, done)
            if (done) {
                val current = podcasts.episode(id)
                val next = current?.let {
                    Podcasts.nextEpisode(
                        podcasts.episodesFor(it.showId),
                        id,
                        podcasts.progress.value,
                    )
                }
                if (next != null) {
                    Handler(Looper.getMainLooper()).post {
                        onPlayEpisode(next)
                        if (isEpisodePage()) onOpenEpisode(next.id)
                    }
                }
            }
        }
        PodcastPlayer.onError = { reason ->
            Handler(Looper.getMainLooper()).post {
                Toast.makeText(ctx, reason, Toast.LENGTH_SHORT).show()
            }
        }
        onDispose {
            PodcastPlayer.persist()
            PodcastPlayer.onProgress = null
            PodcastPlayer.onError = null
        }
    }
}

@Composable
internal fun ColumnScope.PodcastsIndexScreen(
    ctx: Context,
    scope: CoroutineScope,
    podcasts: PodcastsRepository,
    podcastShows: List<PodcastShow>,
    podcastEpisodes: List<PodcastEpisode>,
    podcastProgress: Map<String, EpisodeProgress>,
    podcastDownloads: Map<String, PodcastDownload>,
    podcastTransfer: Map<String, DownloadProgress>,
    podcastHits: List<PodcastHit>,
    podcastBusy: Boolean,
    playback: PlaybackState,
    readArticles: List<ReadArticle>,
    readPlayback: ReadPlayback,
    readSpeed: Float,
    articleControls: ArticleControls,
    savedVideos: List<SavedVideo>,
    videoPlayback: VideoPlayback,
    videoResolverUrl: String,
    activeMediaKind: xyz.cdr.builderlauncher.media.MediaKind? = null,
    prompt: Char,
    input: String,
    hardware: Boolean,
    grabFocus: Boolean,
    onOpenSettings: () -> Unit,
    onBackHome: () -> Unit,
    onOpenVideo: (String) -> Unit,
    onOpenVideoList: () -> Unit,
    onOpenReadList: () -> Unit,
    onOpenReadArticle: (String) -> Unit,
    onOpenEpisode: (String) -> Unit,
    onTogglePodcast: () -> Unit,
    onPlayEpisode: (PodcastEpisode) -> Unit,
    onQueueDownload: (PodcastEpisode) -> Unit,
    onSkipEpisode: (PodcastEpisode) -> Unit,
    onOpenRecent: () -> Unit,
    onOpenNext: () -> Unit,
    onOpenShow: (String) -> Unit,
    onUnsubscribeShow: (String) -> Unit,
    onSubscribeHit: (PodcastHit) -> Unit,
    onValue: (String) -> Unit,
    onPick: (Char) -> Unit,
    onClearMode: () -> Unit,
    onSubmit: () -> Unit,
    onSlash: (SlashCommand) -> Unit,
    onHub: () -> Unit,
) {
    val searching = PromptRouting.screenOwns(PrefixCommands.DEFAULT_PROMPT, prompt) && input.trim().isNotEmpty()
    val videoCount = SavedVideoCount()
    val nowEpisode = playback.episodeId?.let { id -> podcastEpisodes.find { it.id == id } }
    val nowEnded = nowEpisode != null && (
        Podcasts.finished(podcastProgress[nowEpisode.id]) ||
            Podcasts.playbackEnded(playback.playing, playback.positionMs, playback.durationMs)
        )
    val articleNow = readArticles.find { it.id == readPlayback.articleId }
    val videoNow = savedVideos.find { it.id == videoPlayback.videoId }
    val episodeBarLoaded = Podcasts.nowPlayingBarVisible(playback.episodeId, nowEnded) && nowEpisode != null
    val nowPlaying = HomeStrip.homeMediaControl(
        episodeId = nowEpisode?.id,
        episodePlaying = playback.playing,
        episodeLoaded = episodeBarLoaded,
        articleId = articleNow?.id,
        articlePlaying = readPlayback.playing,
        videoId = videoNow?.id,
        videoPlaying = videoPlayback.playing,
        activeKind = activeMediaKind,
    )
    val activePodcastId = (nowPlaying.target as? NowPlayingTarget.Podcast)?.episodeId
    val rows = remember(podcastShows, podcastEpisodes, podcastProgress, activePodcastId, readArticles.size, videoCount) {
        Podcasts.homeRows(podcastShows, podcastEpisodes, podcastProgress, activePodcastId, readArticles.size, videoCount)
    }
    ScreenHeader(
        title = Podcasts.COMMAND,
        leading = {
            GearIcon(
                Modifier
                    .semantics { contentDescription = "podcasts settings" }
                    .clickable(onClick = onOpenSettings)
                    .padding(vertical = 6.dp),
            )
        },
        trailing = {
            Text(
                Podcasts.HOME,
                color = Accent,
                modifier = Modifier
                    .semantics { contentDescription = "back" }
                    .clickable(onClick = onBackHome)
                    .padding(vertical = 6.dp),
            )
        },
    )
    Spacer(Modifier.height(8.dp))
    PodcastIndexNowPlaying(
        video = videoNow,
        videoPlaying = videoPlayback.playing,
        showVideo = nowPlaying.target is NowPlayingTarget.Video,
        article = articleNow,
        showArticle = nowPlaying.target is NowPlayingTarget.Article,
        articlePlaying = readPlayback.playing,
        episode = nowEpisode,
        episodeShow = nowEpisode?.let { podcasts.show(it.showId)?.title }.orEmpty(),
        episodePlaying = playback.playing,
        showEpisode = nowPlaying.target is NowPlayingTarget.Podcast,
        onOpenVideo = { videoPlayback.videoId?.let(onOpenVideo) },
        onToggleVideo = {
            val player = VideoMedia.player ?: return@PodcastIndexNowPlaying
            val videosRepo = VideoMedia.videos ?: return@PodcastIndexNowPlaying
            val current = videoNow ?: return@PodcastIndexNowPlaying
            if (videoPlayback.playing) {
                player.pause()
            } else if (player.state.value.videoId == current.id && player.canResume()) {
                pauseOtherMedia(ctx)
                player.resume()
                VideoPlaybackService.start(ctx, current.title)
            } else {
                val startMs = Videos.resumePositionMs(
                    videosRepo.progress.value[current.id]?.positionMs ?: 0L,
                    current.durationMs,
                )
                scope.launch {
                    playSaved(
                        context = ctx,
                        videos = videosRepo,
                        player = player,
                        video = current,
                        audioOnly = true,
                        startMs = startMs,
                        resolverUrl = videoResolverUrl,
                    )
                }
            }
        },
        onOpenArticle = { articleNow?.let { onOpenReadArticle(it.id) } },
        onToggleArticle = { articleNow?.let { articleControls.toggle(it, readPlayback.positionMs, readSpeed) } },
        onOpenEpisode = { nowEpisode?.let { onOpenEpisode(it.id) } },
        onToggleEpisode = onTogglePodcast,
    )
    var selectedHit by remember { mutableIntStateOf(-1) }
    val listState = rememberLazyListState()
    LaunchedEffect(searching, podcastHits.size, input) {
        selectedHit = -1
    }
    LaunchedEffect(selectedHit, searching) {
        if (searching && selectedHit in podcastHits.indices) {
            listState.animateScrollToItem(selectedHit)
        }
    }
    LazyColumn(state = listState, modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (searching) {
            if (podcastHits.isEmpty()) {
                item {
                    Text(if (podcastBusy) "Searching shows…" else "No show matches", color = Dim)
                }
            }
            itemsIndexed(podcastHits, key = { _, it -> "h" + it.feedUrl }) { hitIdx, hit ->
                val isSelected = hitIdx == selectedHit
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onSubscribeHit(hit) }
                        .padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PodcastSearchArt(hit.artworkUrl)
                    Column(Modifier.weight(1f)) {
                        Text(
                            if (isSelected) "▸ ${hit.title}" else hit.title,
                            color = if (isSelected) Accent else Paper,
                        )
                        Text(
                            hit.author.ifBlank { hit.feedUrl },
                            color = Dim,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
            }
        } else {
            if (rows.isEmpty()) {
                item {
                    Text("Type a show name, RSS URL, or paste Overcast OPML.", color = Dim)
                }
            }
            itemsIndexed(rows) { _, row ->
                when (row) {
                    is PodcastHomeRow.Header -> {
                        PodcastSectionHeader(row.title)
                    }
                    is PodcastHomeRow.Continue -> {
                        val ep = row.episode
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(
                                Modifier
                                    .weight(1f)
                                    .clickable { onPlayEpisode(ep) },
                            ) {
                                Text(
                                    ep.title,
                                    color = Accent,
                                    maxLines = Podcasts.titleMaxLines(home = true),
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    row.show.title,
                                    color = Dim,
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            }
                            Text(
                                Podcasts.formatPosition(row.progress.positionMs, row.progress.durationMs.takeIf { it > 0 } ?: ep.durationMs),
                                color = Dim,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.align(Alignment.Top).padding(start = 8.dp),
                            )
                            PodcastEpisodeRowActions(
                                downloaded = podcastDownloads.containsKey(ep.id),
                                percent = episodeDownloadPercent(ep.id, podcastTransfer),
                                onDownload = { onQueueDownload(ep) },
                                dismissDescription = "dismiss episode",
                                onDismiss = { onSkipEpisode(ep) },
                            )
                        }
                    }
                    is PodcastHomeRow.Fresh -> {
                        val ep = row.episode
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(
                                Modifier
                                    .weight(1f)
                                    .clickable { onPlayEpisode(ep) },
                            ) {
                                Text(
                                    ep.title,
                                    color = Paper,
                                    maxLines = Podcasts.titleMaxLines(home = true),
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    row.show.title,
                                    color = Dim,
                                    style = MaterialTheme.typography.bodyMedium,
                                    maxLines = Podcasts.showMaxLines(nextEpisodes = true),
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            if (ep.durationMs > 0) {
                                Text(
                                    Podcasts.formatDuration(ep.durationMs),
                                    color = Dim,
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.align(Alignment.Top).padding(start = 8.dp),
                                )
                            }
                            PodcastEpisodeRowActions(
                                downloaded = podcastDownloads.containsKey(ep.id),
                                percent = episodeDownloadPercent(ep.id, podcastTransfer),
                                onDownload = { onQueueDownload(ep) },
                                dismissDescription = "dismiss episode",
                                onDismiss = { onSkipEpisode(ep) },
                            )
                        }
                    }
                    is PodcastHomeRow.More -> {
                        CaretLink(
                            row.label,
                            modifier = Modifier
                                .clickable {
                                    if (row.label == Podcasts.ALL_RECENT) onOpenRecent() else onOpenNext()
                                }
                                .padding(vertical = 4.dp),
                            color = Dim,
                            caretColor = Dim,
                        )
                    }
                    is PodcastHomeRow.Subscription -> {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(
                                Modifier
                                    .weight(1f)
                                    .clickable {
                                        if (row.show.feedUrl == Reads.SAVED_FEED) {
                                            onOpenReadList()
                                        } else if (row.show.feedUrl == Videos.SAVED_FEED) {
                                            onOpenVideoList()
                                        } else {
                                            onOpenShow(row.show.feedUrl)
                                        }
                                    },
                            ) {
                                Text(row.show.title, color = Paper)
                                if (row.show.author.isNotBlank()) {
                                    Text(
                                        row.show.author,
                                        color = Dim,
                                        style = MaterialTheme.typography.bodyMedium,
                                    )
                                }
                            }
                            if (row.show.feedUrl != Reads.SAVED_FEED && row.show.feedUrl != Videos.SAVED_FEED) {
                                DeleteIcon(
                                    Modifier
                                        .semantics { contentDescription = "unsubscribe" }
                                        .clickable { onUnsubscribeShow(row.show.feedUrl) }
                                        .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    CommandBar(
        prompt = prompt,
        value = input,
        hardware = hardware,
        grabFocus = grabFocus,
        onValue = onValue,
        onPick = onPick,
        onClearMode = onClearMode,
        onSubmit = onSubmit,
        onSlash = onSlash,
        onHub = onHub,
        hasResults = searching && podcastHits.isNotEmpty(),
        onResultUp = {
            if (searching && podcastHits.isNotEmpty()) {
                selectedHit = if (selectedHit < 0) podcastHits.lastIndex else (selectedHit - 1).mod(podcastHits.size)
            }
        },
        onResultDown = {
            if (searching && podcastHits.isNotEmpty()) {
                selectedHit = if (selectedHit < 0) 0 else (selectedHit + 1).mod(podcastHits.size)
            }
        },
        onResultSubmit = {
            val hit = if (searching) podcastHits.getOrNull(selectedHit) else null
            if (hit != null) {
                onSubscribeHit(hit)
                true
            } else {
                false
            }
        },
    )
}

@Composable
internal fun ColumnScope.PodcastShowScreen(
    feed: String,
    podcasts: PodcastsRepository,
    podcastShows: List<PodcastShow>,
    podcastProgress: Map<String, EpisodeProgress>,
    podcastDownloads: Map<String, PodcastDownload>,
    podcastTransfer: Map<String, DownloadProgress>,
    onBack: () -> Unit,
    onOpenEpisode: (String) -> Unit,
    onQueueDownload: (PodcastEpisode) -> Unit,
    onSkipEpisode: (PodcastEpisode) -> Unit,
) {
    val show = podcastShows.find { it.feedUrl == feed }
    val eps = podcasts.episodesFor(feed)
    val order = show?.episodeOrder ?: EpisodeOrder.NEWEST
    Text(
        Podcasts.BACK,
        color = Accent,
        modifier = Modifier
            .clickable(onClick = onBack)
            .padding(vertical = 6.dp),
    )
    Spacer(Modifier.height(8.dp))
    LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item(key = "header") {
            Text(show?.title ?: "Podcast", color = Paper, style = MaterialTheme.typography.headlineLarge)
            show?.author?.takeIf { it.isNotBlank() }?.let { author ->
                Text(author, color = Dim, style = MaterialTheme.typography.bodyMedium)
            }
            Spacer(Modifier.height(12.dp))
            Text("Episodes", color = Dim, style = MaterialTheme.typography.labelSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                listOf(EpisodeOrder.NEWEST, EpisodeOrder.OLDEST).forEach { option ->
                    Text(
                        Podcasts.episodeOrderLabel(option),
                        color = if (order == option) Accent else Dim,
                        modifier = Modifier.clickable { podcasts.setEpisodeOrder(feed, option) },
                    )
                }
            }
        }
        items(eps, key = { it.id }) { ep ->
            val prog = podcastProgress[ep.id]
            val skipped = Podcasts.skipped(prog)
            val finished = Podcasts.finished(prog)
            val inProgress = prog != null && !finished && !skipped
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(
                    Modifier
                        .weight(1f)
                        .clickable {
                            if (skipped) podcasts.setSkipped(ep.id, false, ep.durationMs)
                            else onOpenEpisode(ep.id)
                        },
                ) {
                    Text(
                        ep.title,
                        color = when {
                            Podcasts.episodeListDimmed(skipped, finished) -> Dim
                            inProgress -> Accent
                            else -> Paper
                        },
                    )
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            Podcasts.episodeLeftMeta(prog, ep.durationMs),
                            color = Dim,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        val date = Podcasts.formatEpisodeDate(ep.pubDate)
                        if (date.isNotBlank()) {
                            Text(date, color = Dim, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
                PodcastEpisodeRowActions(
                    downloaded = podcastDownloads.containsKey(ep.id),
                    percent = episodeDownloadPercent(ep.id, podcastTransfer),
                    onDownload = { onQueueDownload(ep) },
                    dismissDescription = if (skipped) "restore episode" else "dismiss episode",
                    onDismiss = {
                        if (skipped) podcasts.setSkipped(ep.id, false, ep.durationMs)
                        else onSkipEpisode(ep)
                    },
                )
            }
        }
    }
}

@Composable
internal fun ColumnScope.PodcastEpisodeScreen(
    ctx: Context,
    episodeId: String?,
    podcasts: PodcastsRepository,
    podcastEpisodes: List<PodcastEpisode>,
    podcastProgress: Map<String, EpisodeProgress>,
    podcastDownloads: Map<String, PodcastDownload>,
    podcastTransfer: Map<String, DownloadProgress>,
    playback: PlaybackState,
    speaker: ReadSpeaker,
    articlePlayer: ArticlePlayer,
    onBack: () -> Unit,
    onQueueDownload: (PodcastEpisode) -> Unit,
    onApplySpeed: (Float) -> Unit,
    onPlayEpisode: (PodcastEpisode) -> Unit,
    onSeekEpisode: (PodcastEpisode, Long) -> Unit,
) {
    val ep = podcastEpisodes.find { it.id == episodeId }
    val show = ep?.let { podcasts.show(it.showId) }
    val prog = ep?.let { podcastProgress[it.id] }
    val playingThis = playback.episodeId == ep?.id
    val pos = if (playingThis) playback.positionMs else prog?.positionMs ?: 0L
    val dur = if (playingThis && playback.durationMs > 0) playback.durationMs else (prog?.durationMs ?: ep?.durationMs ?: 0L)
    val downloaded = ep != null && podcastDownloads.containsKey(ep.id)
    var speedMenu by remember(episodeId) { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            Podcasts.BACK,
            color = Accent,
            modifier = Modifier
                .clickable(onClick = onBack)
                .padding(vertical = 6.dp),
        )
        if (ep != null) {
            val percent = Podcasts.downloadProgressLabel(ep.id, podcastTransfer)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (percent.isNotBlank()) {
                    Text(
                        percent,
                        color = Dim,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(end = 8.dp),
                    )
                }
                DownloadIcon(
                    filled = downloaded,
                    modifier = Modifier
                        .semantics { contentDescription = if (downloaded) "downloaded" else "download" }
                        .clickable { onQueueDownload(ep) }
                        .padding(vertical = 6.dp),
                )
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    if (ep == null) {
        Text("Episode gone", color = Dim)
    } else {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                Text(show?.title ?: "Podcast", color = Dim, style = MaterialTheme.typography.bodyMedium)
                Text(ep.title, color = Paper, style = MaterialTheme.typography.headlineLarge)
                Spacer(Modifier.height(12.dp))
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        if (dur > 0) Podcasts.formatPosition(pos, dur) else "stream",
                        color = Dim,
                    )
                    PodcastSpeedMenu(
                        speed = playback.speed,
                        expanded = speedMenu,
                        onExpanded = { speedMenu = it },
                        onPick = onApplySpeed,
                    )
                }
                Spacer(Modifier.height(12.dp))
                PodcastScrubBar(
                    progress = Podcasts.fraction(pos, dur),
                    onSeekFraction = { frac ->
                        val next = Podcasts.progressAt(frac, 1f, dur)
                        if (playingThis) PodcastPlayer.seek(next)
                        else podcasts.saveProgress(ep.id, next, dur)
                    },
                )
                Spacer(Modifier.height(12.dp))
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "−15",
                        color = Paper,
                        modifier = Modifier
                            .clickable {
                                if (playingThis) PodcastPlayer.skip(-Podcasts.SKIP_MS)
                                else podcasts.saveProgress(ep.id, Podcasts.skip(pos, dur, -Podcasts.SKIP_MS), dur)
                            }
                            .padding(vertical = 8.dp),
                    )
                    PlayPauseIcon(
                        playing = playingThis && playback.playing,
                        modifier = Modifier
                            .semantics { contentDescription = if (playingThis && playback.playing) "pause" else "play" }
                            .clickable {
                                if (playingThis && playback.playing) {
                                    PodcastPlayer.pause()
                                    PodcastPlaybackService.pause(ctx)
                                } else if (playingThis) {
                                    speaker.pause()
                                    articlePlayer.pause()
                                    ArticlePlaybackService.stop(ctx)
                                    VideoMedia.stop(ctx)
                                    PodcastPlayer.resume()
                                    PodcastPlaybackService.start(
                                        ctx,
                                        show?.title ?: "Podcast",
                                        ep.title,
                                        show?.artworkUrl.orEmpty(),
                                    )
                                } else {
                                    onPlayEpisode(ep)
                                }
                            }
                            .padding(vertical = 8.dp),
                    )
                    Text(
                        "+15",
                        color = Paper,
                        modifier = Modifier
                            .clickable {
                                if (playingThis) PodcastPlayer.skip(Podcasts.SKIP_MS)
                                else podcasts.saveProgress(ep.id, Podcasts.skip(pos, dur, Podcasts.SKIP_MS), dur)
                            }
                            .padding(vertical = 8.dp),
                    )
                }
                if (ep.description.isNotBlank()) {
                    Spacer(Modifier.height(16.dp))
                    Text("Show notes", color = Dim, style = MaterialTheme.typography.labelSmall)
                    Spacer(Modifier.height(8.dp))
                    PodcastNotesText(
                        notes = ep.description,
                        onTimestamp = { ms -> onSeekEpisode(ep, ms) },
                    )
                }
            }
        }
    }
}

@Composable
internal fun PodcastSettingsScreen(
    podcasts: PodcastsRepository,
    podcastShowsCount: Int,
    podcastSpeed: Float,
    podcastSkipSilence: Boolean,
    podcastCache: Long,
    onBack: () -> Unit,
    onApplySpeed: (Float) -> Unit,
    onApplySkipSilence: (Boolean) -> Unit,
    onPasteOpml: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState()),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                Podcasts.BACK,
                color = Accent,
                modifier = Modifier
                    .clickable(onClick = onBack)
                    .padding(vertical = 6.dp),
            )
            Text("podcasts", color = Dim)
        }
        Spacer(Modifier.height(16.dp))
        Text("Playback speed", color = Dim, style = MaterialTheme.typography.labelSmall)
        Text(
            Podcasts.formatSpeed(podcastSpeed),
            color = Accent,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(top = 8.dp),
        )
        PodcastSpeedBar(
            progress = Podcasts.speedProgress(podcastSpeed),
            onSpeedFraction = { frac -> onApplySpeed(Podcasts.speedAt(frac, 1f)) },
        )
        Text(
            "Applies to every show.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(bottom = 8.dp),
        )
        Spacer(Modifier.height(12.dp))
        Text("Skip silence", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            listOf(true, false).forEach { on ->
                Text(
                    Podcasts.skipSilenceLabel(on),
                    color = if (podcastSkipSilence == on) Accent else Dim,
                    modifier = Modifier.clickable { onApplySkipSilence(on) },
                )
            }
        }
        Text(
            "Skips pauses while people think. Voices stay at the same speed.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(bottom = 8.dp),
        )
        Spacer(Modifier.height(12.dp))
        Text("Download cache", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 8.dp)) {
            Podcasts.CACHE_PRESETS.forEach { bytes ->
                Text(
                    Podcasts.cacheLabel(bytes),
                    color = if (podcastCache == bytes) Accent else Dim,
                    modifier = Modifier.clickable { podcasts.setCacheBytes(bytes) },
                )
            }
        }
        Text(
            "${Podcasts.cacheLabel(podcasts.cacheUsedBytes())} used of ${Podcasts.cacheLabel(podcastCache)}. Oldest downloads delete first.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(20.dp))
        Text("Overcast / OPML", color = Dim, style = MaterialTheme.typography.labelSmall)
        Text(
            "$podcastShowsCount of ${Podcasts.MAX_SHOWS} shows",
            color = Paper,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(top = 8.dp, bottom = 8.dp),
        )
        Text(
            "paste OPML",
            color = Paper,
            modifier = Modifier
                .clickable(onClick = onPasteOpml)
                .padding(vertical = 8.dp),
        )
        Spacer(Modifier.height(8.dp))
        Text(
            "Overcast: Settings → Export OPML, copy the file, then paste here. RSS feed URLs also subscribe from the podcasts bar.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

internal class PodcastActions(
    private val ctx: Context,
    private val scope: CoroutineScope,
    private val podcasts: PodcastsRepository,
    private val speaker: ReadSpeaker,
    private val articlePlayer: ArticlePlayer,
    private val playback: () -> PlaybackState,
    private val episodes: () -> List<PodcastEpisode>,
    private val progress: () -> Map<String, EpisodeProgress>,
    private val showUrl: () -> String?,
    private val clearShowUrl: () -> Unit,
    private val onClearHitsAndInput: () -> Unit,
    private val onOpenShow: (String) -> Unit,
    private val onReturnToPodcasts: () -> Unit,
) {
    fun playEpisode(episode: PodcastEpisode) {
        speaker.pause()
        articlePlayer.pause()
        ArticlePlaybackService.stop(ctx)
        VideoMedia.stop(ctx)
        podcasts.setSkipped(episode.id, false, episode.durationMs)
        val start = podcasts.progress.value[episode.id]?.takeIf { !Podcasts.finished(it) }?.positionMs ?: 0L
        val file = podcasts.downloadedFile(episode.id)
        PodcastPlayer.attach(ctx)
        PodcastPlayer.setSpeed(podcasts.playbackSpeed.value)
        PodcastPlayer.setSkipSilence(podcasts.skipSilence.value)
        val show = podcasts.show(episode.showId)
        PodcastPlayer.play(
            episode = episode,
            source = file,
            startMs = start,
            showTitle = show?.title.orEmpty(),
            artworkUrl = show?.artworkUrl.orEmpty(),
        )
        PodcastPlaybackService.start(ctx, show?.title ?: "Podcast", episode.title, show?.artworkUrl.orEmpty())
    }

    fun queueDownload(episode: PodcastEpisode) {
        if (!Podcasts.canQueueDownload(
                episode.id,
                episode.enclosureUrl,
                downloaded = podcasts.downloads.value.keys,
                queued = podcasts.downloadProgress.value.keys,
            )
        ) return
        podcasts.markDownloadQueued(episode.id)
        scope.launch {
            val file = podcasts.download(episode)
            Toast.makeText(
                ctx,
                if (file != null) "Downloaded" else "Download failed",
                Toast.LENGTH_SHORT,
            ).show()
        }
    }

    fun togglePlayback() {
        val current = playback()
        val ep = current.episodeId?.let { id -> episodes().find { it.id == id } } ?: return
        if (current.playing) {
            PodcastPlayer.pause()
            PodcastPlaybackService.pause(ctx)
        } else {
            playEpisode(ep)
        }
    }

    fun skipEpisode(episode: PodcastEpisode) {
        if (playback().episodeId == episode.id) {
            PodcastPlayer.stop()
            PodcastPlaybackService.stop(ctx)
        }
        podcasts.setSkipped(episode.id, true, episode.durationMs)
    }

    fun applySpeed(speed: Float) {
        podcasts.setPlaybackSpeed(speed)
        PodcastPlayer.setSpeed(speed)
    }

    fun applySkipSilence(on: Boolean) {
        podcasts.setSkipSilence(on)
        PodcastPlayer.setSkipSilence(on)
    }

    fun unsubscribeShow(feedUrl: String) {
        val current = playback().episodeId?.let { id -> episodes().find { it.id == id } }
        if (current != null && current.showId.equals(feedUrl, ignoreCase = true)) {
            PodcastPlayer.stop()
            PodcastPlaybackService.stop(ctx)
        }
        podcasts.unsubscribe(feedUrl)
        if (showUrl().equals(feedUrl, ignoreCase = true)) {
            clearShowUrl()
            onReturnToPodcasts()
        }
    }

    fun seekEpisode(episode: PodcastEpisode, positionMs: Long) {
        val current = playback()
        val dur = if (current.episodeId == episode.id && current.durationMs > 0) {
            current.durationMs
        } else {
            progress()[episode.id]?.durationMs?.takeIf { it > 0 }
                ?: episode.durationMs
        }
        val next = positionMs.coerceIn(0L, dur.coerceAtLeast(0L))
        if (current.episodeId == episode.id) PodcastPlayer.seek(next)
        else podcasts.saveProgress(episode.id, next, dur)
    }

    fun importOpml(raw: String) {
        val hits = PodcastOpml.parse(raw)
        if (hits.isEmpty()) {
            Toast.makeText(ctx, "No shows in OPML", Toast.LENGTH_SHORT).show()
            return
        }
        scope.launch {
            val count = podcasts.importHits(hits)
            Toast.makeText(
                ctx,
                if (count == 0) "Already subscribed" else "Added $count",
                Toast.LENGTH_SHORT,
            ).show()
        }
        onClearHitsAndInput()
    }

    fun subscribeHit(hit: PodcastHit) {
        scope.launch {
            val show = podcasts.subscribe(hit.feedUrl, hit.title, hit.author, hit.artworkUrl)
            if (show == null) {
                Toast.makeText(ctx, "Could not subscribe", Toast.LENGTH_SHORT).show()
            } else {
                onOpenShow(hit.feedUrl)
            }
            onClearHitsAndInput()
        }
    }

    fun handleCommand(
        line: String,
        currentHits: List<PodcastHit>,
        onBusy: (Boolean) -> Unit,
        onHits: (List<PodcastHit>) -> Unit,
    ) {
        val q = line.trim()
        if (q.isEmpty()) {
            onClearHitsAndInput()
            return
        }
        if (PodcastOpml.looksLike(q) || PodcastOpml.looksLike(line)) {
            importOpml(line)
            return
        }
        if (Podcasts.looksLikeFeedUrl(q)) {
            scope.launch {
                val show = podcasts.subscribe(q)
                if (show == null) Toast.makeText(ctx, "Could not subscribe", Toast.LENGTH_SHORT).show()
                else Toast.makeText(ctx, "Subscribed", Toast.LENGTH_SHORT).show()
            }
            onClearHitsAndInput()
            return
        }
        val hit = currentHits.singleOrNull()
            ?: currentHits.find { it.title.equals(q, true) }
        if (hit != null) {
            subscribeHit(hit)
            return
        }
        scope.launch {
            onBusy(true)
            val found = podcasts.search(q)
            onHits(found)
            onBusy(false)
            val only = found.singleOrNull()
            if (only != null) subscribeHit(only)
        }
    }
}

@Composable
internal fun PodcastsSearchEffect(
    page: Page,
    prompt: Char,
    input: String,
    podcasts: PodcastsRepository,
    onHits: (List<PodcastHit>) -> Unit,
    onBusy: (Boolean) -> Unit,
) {
    LaunchedEffect(page, input, prompt) {
        if (page != Page.Podcasts || !PromptRouting.screenOwns(PrefixCommands.DEFAULT_PROMPT, prompt)) {
            if (page != Page.PodcastShow && page != Page.PodcastEpisode && page != Page.PodcastSettings &&
                page != Page.PodcastRecent && page != Page.PodcastNext
            ) {
                onHits(emptyList())
            }
            return@LaunchedEffect
        }
        val q = input.trim()
        if (q.isEmpty() || Podcasts.looksLikeFeedUrl(q) || PodcastOpml.looksLike(q)) {
            onHits(emptyList())
            onBusy(false)
            return@LaunchedEffect
        }
        onBusy(true)
        delay(280)
        onHits(podcasts.search(q))
        onBusy(false)
    }
}
