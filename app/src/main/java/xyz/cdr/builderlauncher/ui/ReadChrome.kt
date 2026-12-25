package xyz.cdr.builderlauncher.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.material3.HorizontalDivider
import android.graphics.BitmapFactory
import android.util.LruCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import xyz.cdr.builderlauncher.read.ArticleImage
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextLayoutResult
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.widget.Toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.backup.AccountSync
import xyz.cdr.builderlauncher.backup.BackupService
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import xyz.cdr.builderlauncher.commands.SlashCommand
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.read.ArticleControls
import xyz.cdr.builderlauncher.read.ArticleDownload
import xyz.cdr.builderlauncher.read.ArticleMedia
import xyz.cdr.builderlauncher.read.ArticlePlaybackService
import xyz.cdr.builderlauncher.read.ParsedArticleText
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.ReadPlayback
import xyz.cdr.builderlauncher.read.ReadProgress
import xyz.cdr.builderlauncher.read.ReadSpeaker
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.read.ReadsRepository
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Ink
import xyz.cdr.builderlauncher.ui.theme.Loss
import xyz.cdr.builderlauncher.ui.theme.Paper

@Composable
fun ReadListChrome(
    articles: List<ReadArticle>,
    progress: Map<String, ReadProgress>,
    busy: Boolean = false,
    onBack: () -> Unit = {},
    onOpen: (ReadArticle) -> Unit = {},
    audio: Map<String, String> = emptyMap(),
    onDownload: (ReadArticle) -> Unit = {},
    downloadLabel: (ReadArticle) -> String = { "" },
    downloadVisible: (ReadArticle) -> Boolean = { false },
    downloaded: (ReadArticle) -> Boolean = { false },
    onRetryAudio: (ReadArticle) -> Unit = {},
    onReprocess: (ReadArticle) -> Unit = {},
    onLinkClick: (String) -> Unit = {},
) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(
            title = Reads.TITLE,
            leading = { ScreenBack(Reads.BACK, onBack = onBack) },
        )
        Spacer(Modifier.height(8.dp))
        if (busy) {
            Text(Reads.READING, color = Dim, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.height(8.dp))
        }
        if (articles.isEmpty() && !busy) {
            Text(Reads.EMPTY, color = Dim)
        }
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            itemsIndexed(articles, key = { _, article -> article.id }) { index, article ->
                val saved = progress[article.id]?.positionMs ?: 0L
                val duration = remember(article.id, article.text) { Reads.durationMs(article.text) }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onOpen(article) }
                        .padding(vertical = 6.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Text(
                        "${index + 1}",
                        color = Accent,
                        modifier = Modifier.width(28.dp),
                    )
                    Column(Modifier.weight(1f)) {
                        Text(article.title, color = Paper)
                        if (article.publication.isNotBlank()) {
                            Text(
                                article.publication,
                                color = Dim,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                        val label = Reads.positionLabel(saved, duration)
                        if (label.isNotBlank()) {
                            Text(label, color = Dim, style = MaterialTheme.typography.bodyMedium)
                        }
                        val speech = audio[article.id].orEmpty()
                        if (speech.isNotBlank()) {
                            if (speech.startsWith("audio failed")) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier
                                        .clickable { onRetryAudio(article) }
                                        .padding(vertical = 2.dp),
                                ) {
                                    Text(
                                        speech,
                                        color = Loss,
                                        style = MaterialTheme.typography.bodyMedium,
                                        modifier = Modifier.weight(1f, fill = false),
                                    )
                                    Text(
                                        "retry",
                                        color = Accent,
                                        style = MaterialTheme.typography.bodyMedium,
                                        modifier = Modifier.semantics { contentDescription = "retry audio" },
                                    )
                                }
                            } else {
                                Text(
                                    speech,
                                    color = Dim,
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            }
                        }
                    }
                    ArticleDownloadMark(
                        showButton = downloadVisible(article),
                        downloaded = downloaded(article),
                        label = downloadLabel(article),
                        onDownload = { onDownload(article) },
                    )
                    Text(
                        "↻",
                        color = Dim,
                        modifier = Modifier
                            .semantics { contentDescription = "re-process article" }
                            .clickable { onReprocess(article) }
                            .padding(start = 12.dp, top = 6.dp, bottom = 2.dp),
                    )
                }
            }
        }
    }
}

@OptIn(FlowPreview::class)
@Composable
fun ReadPlayerChrome(
    publication: String,
    title: String,
    position: String,
    playing: Boolean,
    progress: Float,
    text: String,
    highlightStart: Int = -1,
    highlightEnd: Int = -1,
    onBack: () -> Unit = {},
    onToggle: () -> Unit = {},
    onBack15: () -> Unit = {},
    onForward15: () -> Unit = {},
    onSeek: (Float) -> Unit = {},
    onOpen: () -> Unit = {},
    onRemove: () -> Unit = {},
    audioLabel: String = "",
    onDownload: () -> Unit = {},
    downloadLabel: String = "",
    downloadVisible: Boolean = false,
    downloaded: Boolean = false,
    speed: @Composable () -> Unit = {},
    voice: @Composable () -> Unit = {},
    articleKey: String = "",
    savedPositionMs: Long = 0L,
    onReadingPlace: (Long) -> Unit = {},
    onRetryAudio: () -> Unit = {},
    onReprocess: () -> Unit = {},
    onLinkClick: (String) -> Unit = {},
) {
    val scroll = rememberScrollState()
    val sample = remember(articleKey) { ReadingSample() }
    val parsed = remember(articleKey, text) { Reads.parseLinks(text) }
    val blocks = remember(parsed) { buildArticleBlocks(parsed) }
    val chunks = remember(articleKey, parsed.plain) { Reads.chunks(parsed.plain) }
    val totalDurationMs = remember(chunks) { chunks.lastOrNull()?.endMs ?: 0L }
    val paraTops = remember(articleKey, blocks.size) { mutableMapOf<Int, Int>() }
    val paraLayouts = remember(articleKey, blocks.size) { mutableMapOf<Int, TextLayoutResult>() }
    var layoutVersion by remember(articleKey) { mutableIntStateOf(0) }
    var columnWindowTop by remember(articleKey) { mutableIntStateOf(0) }
    var columnPositioned by remember(articleKey) { mutableStateOf(false) }
    val lines = remember(blocks, layoutVersion, columnWindowTop) {
        val out = ArrayList<Reads.ReadingLine>()
        blocks.forEachIndexed { idx, block ->
            if (block is ArticleBlock.Paragraph) {
                val res = paraLayouts[idx] ?: return@forEachIndexed
                val top = paraTops[idx] ?: 0
                for (i in 0 until res.lineCount) {
                    out.add(Reads.ReadingLine(top + res.getLineTop(i).toInt(), block.start + res.getLineStart(i)))
                }
            }
        }
        out
    }
    val lifecycleOwner = LocalLifecycleOwner.current
    sample.playing = playing
    fun placeMs(): Long {
        if (lines.isEmpty()) return sample.positionMs
        return Reads.positionMsAtChar(chunks, Reads.charAtReadingScroll(scroll.value, 0, lines), totalDurationMs)
    }
    fun flush(force: Boolean, precomputedMs: Long? = null) {
        if (!sample.placed || sample.playing || !sample.moved) return
        val now = SystemClock.elapsedRealtime()
        val next = precomputedMs ?: placeMs()
        if (!Reads.shouldSaveReading(sample.lastSavedAt, now, sample.savedMs, next, sample.moved, force)) return
        sample.lastSavedAt = now
        sample.savedMs = next
        sample.positionMs = next
        onReadingPlace(next)
    }
    LaunchedEffect(articleKey, layoutVersion, columnWindowTop, columnPositioned, savedPositionMs) {
        if (lines.isEmpty() || !columnPositioned) return@LaunchedEffect
        val jump = sample.placed && kotlin.math.abs(savedPositionMs - sample.restoredMs) >= Reads.SKIP_MS
        if (sample.placed && !jump) return@LaunchedEffect
        if (sample.moved && !jump) return@LaunchedEffect
        val char = Reads.charIndexAtPosition(chunks, savedPositionMs)
        val target = Reads.scrollForReadingChar(0, lines, char).coerceIn(0, scroll.maxValue.coerceAtLeast(0))
        if (savedPositionMs > 0L && target == 0 && scroll.maxValue == 0) return@LaunchedEffect
        scroll.scrollTo(target)
        sample.restoreScroll = scroll.value
        sample.restoredMs = savedPositionMs
        sample.savedMs = savedPositionMs
        sample.lastSavedAt = SystemClock.elapsedRealtime()
        sample.placed = true
        if (jump) sample.moved = false
    }
    LaunchedEffect(articleKey, scroll) {
        snapshotFlow { scroll.value }
            .debounce(400L)
            .collect { value ->
                if (!sample.placed) return@collect
                if (Reads.readingMoved(sample.restoreScroll, value)) sample.moved = true
                val next = placeMs()
                sample.positionMs = next
                flush(force = false, precomputedMs = next)
            }
    }
    DisposableEffect(lifecycleOwner, articleKey) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) flush(force = true)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            flush(force = true)
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }
    val scrollScope = rememberCoroutineScope()
    var chromeHeightPx by remember(articleKey) { mutableIntStateOf(0) }
    val showMiniBar = chromeHeightPx > 0 && scroll.value >= (chromeHeightPx - 8).coerceAtLeast(40)
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ScreenBack(Reads.BACK, onBack = onBack)
            ArticleDownloadMark(showButton = downloadVisible, downloaded = downloaded, label = downloadLabel, onDownload = onDownload)
        }
        Spacer(Modifier.height(8.dp))
        Box(Modifier.weight(1f).fillMaxWidth()) {
            Column(
                Modifier
                    .fillMaxSize()
                    .onGloballyPositioned {
                        columnWindowTop = it.boundsInWindow().top.toInt()
                        columnPositioned = true
                    }
                    .verticalScroll(scroll)
                    .padding(bottom = 24.dp),
            ) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { chromeHeightPx = it.size.height },
                ) {
                    if (publication.isNotBlank()) {
                        Text(publication, color = Dim, style = MaterialTheme.typography.bodyMedium)
                    }
                    Text(title, color = Paper, style = MaterialTheme.typography.titleLarge)
                    if (audioLabel.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        if (audioLabel.startsWith("audio failed")) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier
                                    .clickable(onClick = onRetryAudio)
                                    .padding(vertical = 4.dp),
                            ) {
                                Text(
                                    audioLabel,
                                    color = Loss,
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.weight(1f, fill = false),
                                )
                                Text(
                                    "retry",
                                    color = Accent,
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.semantics { contentDescription = "retry audio" },
                                )
                            }
                        } else {
                            Text(
                                audioLabel,
                                color = Dim,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(position, color = Dim)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            voice()
                            Spacer(Modifier.width(12.dp))
                            speed()
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    PodcastScrubBar(progress = progress, onSeekFraction = onSeek)
                    Spacer(Modifier.height(10.dp))
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "−15",
                            color = Paper,
                            modifier = Modifier.clickable(onClick = onBack15).padding(vertical = 8.dp),
                        )
                        PlayPauseIcon(
                            playing = playing,
                            modifier = Modifier
                                .clickable(onClick = onToggle)
                                .padding(vertical = 8.dp)
                                .semantics { contentDescription = if (playing) "pause" else "play" },
                        )
                        Text(
                            "+15",
                            color = Paper,
                            modifier = Modifier.clickable(onClick = onForward15).padding(vertical = 8.dp),
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        Text(
                            Reads.OPEN,
                            color = Accent,
                            modifier = Modifier.clickable(onClick = onOpen).padding(vertical = 6.dp),
                        )
                        Text(
                            Reads.REPROCESS,
                            color = Dim,
                            modifier = Modifier
                                .semantics { contentDescription = "re-process article" }
                                .clickable(onClick = onReprocess)
                                .padding(vertical = 6.dp),
                        )
                        Text(
                            Reads.REMOVE,
                            color = Dim,
                            modifier = Modifier.clickable(onClick = onRemove).padding(vertical = 6.dp),
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    HorizontalDivider(color = Dim.copy(alpha = 0.25f))
                }
                Spacer(Modifier.height(12.dp))
                Column(
                    Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    val highlightColor = Accent
                    blocks.forEachIndexed { idx, block ->
                        when (block) {
                            is ArticleBlock.Paragraph -> {
                                val sliceText = remember(parsed, block, highlightStart, highlightEnd, highlightColor, onLinkClick) {
                                    highlightedSliceWithLinks(parsed, block.start, block.end, highlightStart, highlightEnd, highlightColor, onLinkClick)
                                }
                                BasicText(
                                    text = sliceText,
                                    style = MaterialTheme.typography.bodyLarge.copy(color = Paper),
                                    onTextLayout = {
                                        paraLayouts[idx] = it
                                        layoutVersion++
                                    },
                                    modifier = Modifier.onGloballyPositioned {
                                        val nextTop = it.boundsInWindow().top.toInt() - columnWindowTop + scroll.value
                                        if (paraTops[idx] != nextTop) {
                                            paraTops[idx] = nextTop
                                            layoutVersion++
                                        }
                                    },
                                )
                            }
                            is ArticleBlock.Photo -> {
                                ArticleInlineImage(block.image)
                            }
                        }
                    }
                }
            }
            if (showMiniBar) {
                Column(
                    Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth()
                        .background(Ink),
                ) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            title,
                            color = Paper,
                            style = MaterialTheme.typography.bodyLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .weight(1f)
                                .clickable { scrollScope.launch { scroll.animateScrollTo(0) } },
                        )
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                "−15",
                                color = Paper,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.clickable(onClick = onBack15).padding(vertical = 4.dp),
                            )
                            PlayPauseIcon(
                                playing = playing,
                                modifier = Modifier
                                    .clickable(onClick = onToggle)
                                    .padding(vertical = 4.dp)
                                    .semantics { contentDescription = if (playing) "pause" else "play" },
                            )
                            Text(
                                "+15",
                                color = Paper,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.clickable(onClick = onForward15).padding(vertical = 4.dp),
                            )
                        }
                    }
                    HorizontalDivider(color = Dim.copy(alpha = 0.25f))
                }
            }
        }
    }
}

private sealed interface ArticleBlock {
    data class Paragraph(val start: Int, val end: Int) : ArticleBlock
    data class Photo(val image: ArticleImage) : ArticleBlock
}

private fun buildArticleBlocks(parsed: ParsedArticleText): List<ArticleBlock> {
    val out = ArrayList<ArticleBlock>()
    val plain = parsed.plain
    val images = parsed.images
    var imgIdx = 0
    fun emitImagesBefore(offset: Int) {
        while (imgIdx < images.size && images[imgIdx].offset <= offset) {
            out.add(ArticleBlock.Photo(images[imgIdx]))
            imgIdx++
        }
    }
    var start = 0
    val len = plain.length
    while (start < len) {
        val nl = plain.indexOf('\n', start)
        val end = if (nl < 0) len else nl
        emitImagesBefore(start)
        if (end > start && plain.substring(start, end).isNotBlank()) {
            out.add(ArticleBlock.Paragraph(start, end))
        }
        start = if (nl < 0) len else nl + 1
    }
    emitImagesBefore(Int.MAX_VALUE)
    return out
}

private val articleImageCache = object : LruCache<String, ImageBitmap>(16) {}
private val articleImageHttp by lazy { OkHttpClient() }

@Composable
private fun ArticleInlineImage(image: ArticleImage) {
    var bitmap by remember(image.url) { mutableStateOf(articleImageCache.get(image.url)) }
    LaunchedEffect(image.url) {
        if (bitmap != null) return@LaunchedEffect
        val loaded = withContext(Dispatchers.IO) {
            runCatching {
                val req = Request.Builder().url(image.url).build()
                articleImageHttp.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@use null
                    val bytes = res.body?.bytes() ?: return@use null
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                }
            }.getOrNull()
        }
        if (loaded != null) {
            articleImageCache.put(image.url, loaded)
            bitmap = loaded
        }
    }
    val bmp = bitmap ?: return
    Column(Modifier.fillMaxWidth()) {
        Image(
            bitmap = bmp,
            contentDescription = image.alt.ifBlank { null },
            contentScale = ContentScale.FillWidth,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(6.dp)),
        )
        if (image.alt.isNotBlank()) {
            Spacer(Modifier.height(4.dp))
            Text(image.alt, color = Dim, style = MaterialTheme.typography.bodySmall)
        }
    }
}

private fun highlightedSliceWithLinks(
    parsed: ParsedArticleText,
    sliceStart: Int,
    sliceEnd: Int,
    highlightStart: Int,
    highlightEnd: Int,
    accent: Color,
    onLinkClick: (String) -> Unit,
) = buildAnnotatedString {
    append(parsed.plain.substring(sliceStart, sliceEnd))
    val hStart = maxOf(sliceStart, highlightStart) - sliceStart
    val hEnd = minOf(sliceEnd, highlightEnd) - sliceStart
    if (highlightStart >= 0 && hEnd > hStart && hStart >= 0) {
        addStyle(SpanStyle(color = accent), hStart, hEnd)
    }
    val linkStyle = TextLinkStyles(
        style = SpanStyle(color = accent, textDecoration = TextDecoration.Underline),
    )
    for (link in parsed.links) {
        if (link.end <= sliceStart) continue
        if (link.start >= sliceEnd) break
        val lStart = maxOf(sliceStart, link.start) - sliceStart
        val lEnd = minOf(sliceEnd, link.end) - sliceStart
        if (lEnd > lStart) {
            addLink(
                LinkAnnotation.Clickable(
                    tag = "article_link",
                    styles = linkStyle,
                    linkInteractionListener = { onLinkClick(link.url) },
                ),
                lStart,
                lEnd,
            )
        }
    }
}

private class ReadingSample {
    var placed: Boolean = false
    var playing: Boolean = false
    var moved: Boolean = false
    var positionMs: Long = 0L
    var savedMs: Long = 0L
    var restoredMs: Long = 0L
    var restoreScroll: Int = 0
    var lastSavedAt: Long = 0L
}

private fun highlightedWithLinks(
    parsed: ParsedArticleText,
    start: Int,
    end: Int,
    accent: Color,
    onLinkClick: (String) -> Unit,
) = buildAnnotatedString {
    val text = parsed.plain
    append(text)
    if (start >= 0 && end > start && end <= text.length) {
        addStyle(SpanStyle(color = accent), start, end)
    }
    val linkStyle = TextLinkStyles(
        style = SpanStyle(color = accent, textDecoration = TextDecoration.Underline),
    )
    for (link in parsed.links) {
        if (link.start >= 0 && link.end > link.start && link.end <= text.length) {
            addLink(
                LinkAnnotation.Clickable(
                    tag = "article_link",
                    styles = linkStyle,
                    linkInteractionListener = { onLinkClick(link.url) },
                ),
                link.start,
                link.end,
            )
        }
    }
}

sealed interface ReadEvent {
    data object Home : ReadEvent
    data object List : ReadEvent
    data class Open(val id: String) : ReadEvent
    data class Value(val text: String) : ReadEvent
    data class Pick(val glyph: Char) : ReadEvent
    data object Clear : ReadEvent
    data object Submit : ReadEvent
    data class Slash(val cmd: SlashCommand) : ReadEvent
    data class Browser(val url: String) : ReadEvent
}

@Composable
fun ColumnScope.ReadHost(
    player: Boolean,
    articles: List<ReadArticle>,
    progress: Map<String, ReadProgress>,
    busy: Boolean,
    articleId: String?,
    playback: ReadPlayback,
    speed: Float,
    prompt: Char,
    input: String,
    hardware: Boolean,
    reads: ReadsRepository,
    speaker: ArticleControls,
    onEvent: (ReadEvent) -> Unit,
    audio: Map<String, String> = emptyMap(),
    setAudio: (Map<String, String>) -> Unit = {},
    prepareSpeech: (ReadArticle, Boolean) -> Unit = { _, _ -> },
    settings: () -> xyz.cdr.builderlauncher.data.BuilderSettings = { xyz.cdr.builderlauncher.data.BuilderSettings() },
    backup: BackupService? = null,
) {
    val ctx = LocalContext.current
    val reprocessScope = rememberCoroutineScope()
    val article = articles.find { it.id == articleId }
    val voice by reads.voice.collectAsState()
    var voiceMenu by remember { mutableStateOf(false) }
    var previewUrl by remember(articleId) { mutableStateOf<String?>(null) }
    val downloads = rememberArticleDownloads(
        articles = articles,
        audio = audio,
        setAudio = setAudio,
        prepare = prepareSpeech,
        context = ctx,
        scope = rememberCoroutineScope(),
        settings = settings,
        voice = { reads.voice.value },
        backup = backup,
    )
    val playingThis = playback.articleId == article?.id
    val saved = article?.let { progress[it.id]?.positionMs } ?: 0L
    val pos = if (playingThis) playback.positionMs else saved
    val duration = remember(article?.id, article?.text) {
        article?.let { Reads.durationMs(it.text) } ?: 0L
    }
    val rows = remember(article?.id, article?.text) {
        article?.let { Reads.chunks(it.text) }.orEmpty()
    }
    val chunk = if (playingThis && article != null) {
        rows.getOrNull(Reads.chunkIndexAt(rows, pos))
    } else {
        null
    }
    ReadOverlay(
        player = player,
        articles = articles,
        progress = progress,
        busy = busy,
        article = article,
        positionMs = pos,
        durationMs = duration,
        playing = playingThis && playback.playing,
        fraction = Reads.fraction(pos, duration),
        highlightStart = chunk?.start ?: -1,
        highlightEnd = chunk?.end ?: -1,
        speed = speed,
        prompt = prompt,
        input = input,
        hardware = hardware,
        onBackHome = { onEvent(ReadEvent.Home) },
        onBackList = { onEvent(ReadEvent.List) },
        onOpen = { onEvent(ReadEvent.Open(it.id)) },
        onToggle = {
            val row = article
            if (row != null) {
                PodcastPlayer.pause()
                speaker.toggle(row, saved, speed)
            }
        },
        onSkip = { delta ->
            article?.let { speaker.skip(it, delta, speed) }
        },
        onSeek = { frac ->
            article?.let { speaker.seek(it, Reads.progressAt(frac, duration), speed) }
        },
        onOpenBrowser = { article?.let { onEvent(ReadEvent.Browser(it.url)) } },
        onRemove = {
            val row = article
            if (row != null) {
                if (playback.articleId == row.id) {
                    speaker.pause()
                    ArticleMedia.player?.clear(row.id)
                    ArticlePlaybackService.stop(ctx)
                }
                ArticleDownload(ctx).deleteCached(row.id)
                reads.remove(row.id)
                onEvent(ReadEvent.List)
            }
        },
        onSpeed = { next ->
            reads.setSpeed(next)
            speaker.setSpeed(article, next)
        },
        onValue = { onEvent(ReadEvent.Value(it)) },
        onPick = { onEvent(ReadEvent.Pick(it)) },
        onClearMode = { onEvent(ReadEvent.Clear) },
        onSubmit = { onEvent(ReadEvent.Submit) },
        onSlash = { onEvent(ReadEvent.Slash(it)) },
        audio = audio,
        onDownload = { downloads.queue(it) },
        onRetryAudio = { downloads.retry(it) },
        onReprocess = { row ->
            reprocessScope.launch {
                val fresh = runCatching { reads.fetch(row.url) }.getOrNull()
                if (fresh == null) {
                    Toast.makeText(ctx, Reads.REPROCESS_FAILED, Toast.LENGTH_SHORT).show()
                } else {
                    val merged = Reads.refreshArticle(row, fresh, System.currentTimeMillis())
                    reads.remember(merged)
                    if (merged.text != row.text) {
                        ArticleDownload(ctx).deleteCached(row.id)
                        downloads.retry(merged, force = true)
                    } else if (audio[row.id].orEmpty().startsWith("audio failed")) {
                        downloads.retry(merged)
                    } else {
                        Toast.makeText(ctx, Reads.UP_TO_DATE, Toast.LENGTH_SHORT).show()
                    }
                }
            }
        },
        downloadLabel = { article ->
            val audioLabel = audio[article.id].orEmpty()
            if (!Reads.articleDownloadVisible(audioLabel)) {
                Reads.articleGenerationLabel(
                    audioLabel,
                    ArticleSpeechProgress.bytes[article.id] ?: 0L,
                    Reads.expectedSpeechBytes(Reads.durationMs(article.text)),
                )
            } else {
                downloads.label(article.id)
            }
        },
        downloadVisible = { Reads.articleDownloadVisible(audio[it.id].orEmpty()) },
        downloaded = { downloads.isDownloaded(it.id) },
        voice = {
            ArticleVoiceMenu(
                voice = voice,
                expanded = voiceMenu,
                onExpanded = { voiceMenu = it },
                onPick = { reads.setVoice(it) },
            )
        },
        onReadingPlace = { ms ->
            val id = article?.id
            if (!id.isNullOrBlank()) {
                reads.saveProgress(id, ms)
                AccountSync.pulse()
            }
        },
        onLinkClick = { url ->
            if (Reads.publicUri(url) != null) previewUrl = url
        },
    )
    val openPreview = previewUrl
    if (openPreview != null) {
        ArticleWebPreviewDialog(
            initialUrl = openPreview,
            isSaved = { candidate ->
                val id = Reads.articleId(candidate)
                id != null && articles.any { it.id == id }
            },
            onSaveUrl = { targetUrl ->
                val fetched = runCatching { reads.fetch(targetUrl) }.getOrNull() ?: return@ArticleWebPreviewDialog false
                reads.remember(fetched)
                prepareSpeech(fetched, false)
                AccountSync.pulse()
                true
            },
            onOpenExternal = { url -> onEvent(ReadEvent.Browser(url)) },
            onDismiss = { previewUrl = null },
        )
    }
}

@Composable
fun ColumnScope.ReadOverlay(
    player: Boolean,
    articles: List<ReadArticle>,
    progress: Map<String, ReadProgress>,
    busy: Boolean,
    article: ReadArticle?,
    positionMs: Long,
    durationMs: Long,
    playing: Boolean,
    fraction: Float,
    highlightStart: Int,
    highlightEnd: Int,
    speed: Float,
    prompt: Char,
    input: String,
    hardware: Boolean,
    onBackHome: () -> Unit,
    onBackList: () -> Unit,
    onOpen: (ReadArticle) -> Unit,
    onToggle: () -> Unit,
    onSkip: (Long) -> Unit,
    onSeek: (Float) -> Unit,
    onOpenBrowser: () -> Unit,
    onRemove: () -> Unit,
    onSpeed: (Float) -> Unit,
    onValue: (String) -> Unit,
    onPick: (Char) -> Unit,
    onClearMode: () -> Unit,
    onSubmit: () -> Unit,
    onSlash: (SlashCommand) -> Unit,
    audio: Map<String, String> = emptyMap(),
    onDownload: (ReadArticle) -> Unit = {},
    downloadLabel: (ReadArticle) -> String = { "" },
    downloadVisible: (ReadArticle) -> Boolean = { false },
    downloaded: (ReadArticle) -> Boolean = { false },
    voice: @Composable () -> Unit = {},
    onReadingPlace: (Long) -> Unit = {},
    onRetryAudio: (ReadArticle) -> Unit = {},
    onReprocess: (ReadArticle) -> Unit = {},
    onLinkClick: (String) -> Unit = {},
) {
    var speedMenu by remember(article?.id) { mutableStateOf(false) }
    Column(Modifier.weight(1f)) {
        if (!player) {
            ReadListChrome(
                articles,
                progress,
                busy,
                onBackHome,
                onOpen,
                audio,
                onDownload,
                downloadLabel,
                downloadVisible,
                downloaded,
                onRetryAudio,
                onReprocess,
            )
        } else if (article == null) {
            ScreenBack(Reads.BACK, onBack = onBackList)
            Text("Article gone", color = Dim)
        } else {
            ReadPlayerChrome(
                publication = article.publication,
                title = article.title,
                position = Reads.positionLabel(positionMs, durationMs),
                playing = playing,
                progress = fraction,
                text = article.text,
                highlightStart = highlightStart,
                highlightEnd = highlightEnd,
                onBack = onBackList,
                onToggle = onToggle,
                onBack15 = { onSkip(-Reads.SKIP_MS) },
                onForward15 = { onSkip(Reads.SKIP_MS) },
                onSeek = onSeek,
                onOpen = onOpenBrowser,
                onRemove = onRemove,
                audioLabel = article.id.let { audio[it] }.orEmpty(),
                onDownload = { onDownload(article) },
                downloadLabel = downloadLabel(article),
                downloadVisible = downloadVisible(article),
                downloaded = downloaded(article),
                articleKey = article.id,
                savedPositionMs = positionMs,
                onReadingPlace = onReadingPlace,
                onRetryAudio = { onRetryAudio(article) },
                onReprocess = { onReprocess(article) },
                onLinkClick = onLinkClick,
                speed = {
                    PodcastSpeedMenu(
                        speed = speed,
                        expanded = speedMenu,
                        onExpanded = { speedMenu = it },
                        onPick = onSpeed,
                    )
                },
                voice = voice,
            )
        }
    }
    Spacer(Modifier.height(8.dp))
    CommandBar(
        prompt = prompt,
        value = input,
        hardware = hardware,
        onValue = onValue,
        onPick = onPick,
        onClearMode = onClearMode,
        onSubmit = onSubmit,
        onSlash = onSlash,
        onHub = onBackHome,
    )
}

@Composable
private fun ArticleDownloadMark(
    showButton: Boolean,
    downloaded: Boolean,
    label: String,
    onDownload: () -> Unit,
) {
    if (!showButton && label.isBlank()) return
    Column(horizontalAlignment = Alignment.End) {
        if (showButton) {
            DownloadIcon(
                filled = downloaded,
                modifier = Modifier
                    .semantics { contentDescription = if (downloaded) "downloaded" else "download" }
                    .clickable(onClick = onDownload)
                    .padding(start = 12.dp, top = 6.dp, bottom = 2.dp),
            )
        }
        if (label.isNotBlank()) {
            Text(
                label,
                color = Dim,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
    }
}

@Composable
fun ArticleVoiceMenu(
    voice: String,
    expanded: Boolean,
    onExpanded: (Boolean) -> Unit,
    onPick: (String) -> Unit,
) {
    Box {
        Text(
            Reads.voiceLabel(voice),
            color = Accent,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier
                .clickable { onExpanded(!expanded) }
                .padding(vertical = 8.dp)
                .semantics { contentDescription = "voice" },
        )
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { onExpanded(false) },
            containerColor = Ink,
        ) {
            Reads.VOICES.forEach { (id, label) ->
                Text(
                    label,
                    color = if (Reads.voiceId(voice) == id) Accent else Paper,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            onPick(id)
                            onExpanded(false)
                        }
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
        }
    }
}

@Composable
fun ReadSpeedLabel(speed: Float) {
    Text(
        Podcasts.formatSpeed(speed),
        color = Accent,
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.padding(vertical = 8.dp),
    )
}

internal fun openArticleInBrowser(ctx: Context, url: String) {
    val parsed = Uri.parse(url.trim())
    val scheme = parsed.scheme?.lowercase()
    if (scheme != "http" && scheme != "https") {
        Toast.makeText(ctx, "Unsupported article URL", Toast.LENGTH_SHORT).show()
        return
    }
    val intent = Intent(Intent.ACTION_VIEW, parsed).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        ctx.startActivity(intent)
    } catch (_: Exception) {
        Toast.makeText(ctx, "Cannot open browser", Toast.LENGTH_SHORT).show()
    }
}

internal fun submitReadInput(
    ctx: Context,
    scope: CoroutineScope,
    reads: ReadsRepository,
    readArticles: List<ReadArticle>,
    line: String,
    isReadPlayer: () -> Boolean,
    onClearInput: () -> Unit,
    onBusy: (Boolean) -> Unit,
    onPrepareSpeech: (ReadArticle) -> Unit,
    onOpenArticle: (String) -> Unit,
) {
    val text = line.trim()
    if (text.isEmpty()) {
        onClearInput()
        return
    }
    val index = Reads.indexFromInput(text, readArticles.size)
    if (index != null) {
        onOpenArticle(readArticles[index].id)
        return
    }
    if (Reads.normalizeUrl(text) == null) {
        Toast.makeText(ctx, Reads.NOT_A_URL, Toast.LENGTH_SHORT).show()
        return
    }
    onClearInput()
    scope.launch {
        onBusy(true)
        val article = runCatching { reads.fetch(text) }.getOrNull()
        onBusy(false)
        if (article == null) {
            Toast.makeText(ctx, Reads.FAILED, Toast.LENGTH_SHORT).show()
        } else {
            reads.remember(article)
            onPrepareSpeech(article)
            if (isReadPlayer()) onOpenArticle(article.id)
        }
    }
}
