package xyz.cdr.builderlauncher.ui

import android.view.SurfaceView
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.launch
import xyz.cdr.builderlauncher.podcasts.PodcastPlaybackService
import xyz.cdr.builderlauncher.podcasts.PodcastPlayer
import xyz.cdr.builderlauncher.read.ArticleMedia
import xyz.cdr.builderlauncher.read.ArticlePlaybackService
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.videos.PickedVideo
import xyz.cdr.builderlauncher.videos.SavedVideo
import xyz.cdr.builderlauncher.videos.VideoMedia
import xyz.cdr.builderlauncher.videos.VideoPlaybackService
import xyz.cdr.builderlauncher.videos.VideoPlayer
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
) {
    val repo = VideoMedia.videos ?: return
    val player = VideoMedia.player ?: return
    val saved by repo.videos.collectAsState()
    val playback by player.state.collectAsState()
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Text("<", color = Paper, modifier = Modifier.clickable(onClick = onBack).padding(vertical = 8.dp))
        Text(if (openId == null) Videos.TITLE else saved.find { it.id == openId }?.title ?: Videos.TITLE, color = Paper)
        if (openId != null) {
            val video = saved.find { it.id == openId }
            if (!playback.audioOnly && playback.videoId == openId) {
                DisposableEffect(player, openId) {
                    onDispose { player.attach(null) }
                }
                AndroidView(
                    factory = { SurfaceView(it).also(player::attach) },
                    modifier = Modifier.fillMaxWidth().height(220.dp).padding(vertical = 8.dp),
                )
            }
            Text(
                if (playback.playing && playback.videoId == openId) "pause" else "play",
                color = Paper,
                modifier = Modifier.clickable {
                    if (video == null) return@clickable
                    if (playback.videoId == video.id && playback.playing) {
                        player.pause()
                    } else if (playback.videoId == video.id && !playback.audioOnly && player.canResume()) {
                        pauseOtherMedia(ctx)
                        player.resume()
                        VideoPlaybackService.start(ctx, video.title)
                    } else {
                        val startMs = if (playback.videoId == video.id) playback.positionMs else 0L
                        scope.launch { playSaved(ctx, repo, player, video, audioOnly = false, startMs = startMs) }
                    }
                }.padding(vertical = 8.dp),
            )
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (saved.isEmpty()) {
                    item(key = "empty") {
                        Text(Videos.EMPTY, color = Dim, modifier = Modifier.padding(vertical = 8.dp))
                    }
                }
                items(saved, key = { it.id }) { video ->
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
                            Text(video.title, color = Paper)
                            if (video.author.isNotBlank()) Text(video.author, color = Dim)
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

fun submitSavedVideo(
    scope: kotlinx.coroutines.CoroutineScope,
    context: android.content.Context,
    line: String,
    onSaved: (String) -> Unit,
) {
    val videos = VideoMedia.videos ?: return
    val player = VideoMedia.player ?: return
    val raw = line.trim()
    if (raw.isEmpty()) return
    scope.launch {
        val picked = videos.resolve(raw) ?: run {
            Toast.makeText(context, Videos.FAILED, Toast.LENGTH_SHORT).show()
            return@launch
        }
        val saved = SavedVideo(
            id = picked.id,
            url = Videos.canonicalUrl(Videos.youtubeId(raw)),
            title = picked.title,
            author = picked.author,
            durationMs = picked.durationMs,
        )
        videos.remember(saved)
        onSaved(saved.id)
        playSaved(context, videos, player, saved, audioOnly = false, resolved = picked)
    }
}

suspend fun playSaved(
    context: android.content.Context,
    videos: VideosRepository,
    player: VideoPlayer,
    video: SavedVideo,
    audioOnly: Boolean,
    resolved: PickedVideo? = null,
    startMs: Long = 0L,
) {
    val picked = resolved ?: videos.resolve(video.url)
    if (picked == null || picked.audioUrl.isBlank()) {
        Toast.makeText(context, Videos.FAILED, Toast.LENGTH_SHORT).show()
        return
    }
    pauseOtherMedia(context)
    player.play(video, picked, audioOnly, startMs)
    VideoPlaybackService.start(context, video.title)
}

internal fun pauseOtherMedia(context: android.content.Context) {
    PodcastPlayer.pause()
    PodcastPlaybackService.stop(context)
    ArticleMedia.player?.pause()
    ArticleMedia.speaker?.pause()
    ArticlePlaybackService.stop(context)
}
