package xyz.cdr.builderlauncher.ui

import android.view.SurfaceView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.videos.VideoPlayback
import xyz.cdr.builderlauncher.videos.VideoPlayer
import kotlin.math.abs
import kotlin.math.roundToInt

object FloatingVideoLogic {
    val SPEEDS = listOf(0.8f, 1.0f, 1.2f, 1.5f, 1.8f, 2.0f)

    fun shouldShowFloating(
        inPip: Boolean,
        page: Page,
        playback: VideoPlayback,
        dismissed: Boolean,
    ): Boolean = !inPip &&
        page != Page.VideoPlayer &&
        !playback.videoId.isNullOrBlank() &&
        !playback.audioOnly &&
        playback.hasPicture &&
        !dismissed

    fun shouldAutoEnterPip(playback: VideoPlayback): Boolean =
        !playback.videoId.isNullOrBlank() &&
            playback.playing &&
            !playback.audioOnly &&
            playback.hasPicture

    fun clampOffset(
        x: Float,
        y: Float,
        maxX: Float,
        maxY: Float,
    ): Pair<Float, Float> = x.coerceIn(0f, maxX.coerceAtLeast(0f)) to y.coerceIn(0f, maxY.coerceAtLeast(0f))

    fun nextSpeed(current: Float): Float =
        SPEEDS.firstOrNull { it > current + 0.01f } ?: SPEEDS.first()

    fun formatSpeed(speed: Float): String {
        val rounded = (speed * 10f).roundToInt() / 10f
        return if (abs(rounded - rounded.roundToInt()) < 0.01f) {
            "${rounded.roundToInt()}×"
        } else {
            "${rounded}×"
        }
    }
}

@Composable
fun PipVideoSurface(
    player: VideoPlayer,
    modifier: Modifier = Modifier,
) {
    var surfaceRef by remember { mutableStateOf<SurfaceView?>(null) }
    DisposableEffect(player) {
        onDispose { player.detach(surfaceRef) }
    }
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(Color.Black),
        contentAlignment = Alignment.Center,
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
}

@Composable
fun FloatingVideoOverlay(
    player: VideoPlayer,
    playback: VideoPlayback,
    onTogglePlay: () -> Unit,
    onExpand: () -> Unit,
    onPip: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .zIndex(5f),
    ) {
        val density = LocalDensity.current
        val cardWidthDp = 192.dp
        val cardHeightDp = 108.dp
        val cardWidthPx = with(density) { cardWidthDp.toPx() }
        val cardHeightPx = with(density) { cardHeightDp.toPx() }
        val marginPx = with(density) { 12.dp.toPx() }
        val bottomReservePx = with(density) { 88.dp.toPx() }
        val maxX = (constraints.maxWidth.toFloat() - cardWidthPx).coerceAtLeast(0f)
        val maxY = (constraints.maxHeight.toFloat() - cardHeightPx).coerceAtLeast(0f)

        var positioned by remember { mutableStateOf(false) }
        var offsetX by remember { mutableFloatStateOf(0f) }
        var offsetY by remember { mutableFloatStateOf(0f) }

        LaunchedEffect(maxX, maxY) {
            if (!positioned && (maxX > 0f || maxY > 0f)) {
                val (initX, initY) = FloatingVideoLogic.clampOffset(
                    x = maxX - marginPx,
                    y = maxY - bottomReservePx,
                    maxX = maxX,
                    maxY = maxY,
                )
                offsetX = initX
                offsetY = initY
                positioned = true
            } else if (positioned) {
                val (clampedX, clampedY) = FloatingVideoLogic.clampOffset(offsetX, offsetY, maxX, maxY)
                offsetX = clampedX
                offsetY = clampedY
            }
        }

        var surfaceRef by remember(playback.videoId) { mutableStateOf<SurfaceView?>(null) }
        DisposableEffect(player, playback.videoId) {
            onDispose { player.detach(surfaceRef) }
        }

        val shape = RoundedCornerShape(8.dp)
        Box(
            modifier = Modifier
                .offset { IntOffset(offsetX.roundToInt(), offsetY.roundToInt()) }
                .size(width = cardWidthDp, height = cardHeightDp)
                .clip(shape)
                .background(Color.Black)
                .border(1.dp, Line, shape)
                .pointerInput(maxX, maxY) {
                    detectDragGestures { change, dragAmount ->
                        change.consume()
                        val (nextX, nextY) = FloatingVideoLogic.clampOffset(
                            x = offsetX + dragAmount.x,
                            y = offsetY + dragAmount.y,
                            maxX = maxX,
                            maxY = maxY,
                        )
                        offsetX = nextX
                        offsetY = nextY
                    }
                },
        ) {
            AndroidView(
                factory = { context ->
                    SurfaceView(context).also { view ->
                        view.setZOrderMediaOverlay(true)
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
            Row(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.72f))
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (playback.playing) "❚❚" else "▶",
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier
                        .semantics { contentDescription = if (playback.playing) "pause video" else "play video" }
                        .clickable(onClick = onTogglePlay)
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                )
                Text(
                    text = "open",
                    color = Accent,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier
                        .semantics { contentDescription = "expand video" }
                        .clickable(onClick = onExpand)
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                )
                Text(
                    text = "pip",
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier
                        .semantics { contentDescription = "picture in picture" }
                        .clickable(onClick = onPip)
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                )
                Text(
                    text = "×",
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier
                        .semantics { contentDescription = "close floating video" }
                        .clickable(onClick = onClose)
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                )
            }
        }
    }
}
