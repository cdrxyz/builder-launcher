package xyz.cdr.builderlauncher.ui.theme

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import xyz.cdr.builderlauncher.usage.ActivityDot
import java.time.DayOfWeek
import java.time.Instant
import java.time.Month
import java.time.ZoneId
import java.time.format.DateTimeFormatterBuilder
import java.time.format.TextStyle
import java.time.temporal.ChronoField
import java.util.Locale

@Composable
fun ThemedList(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val tokens = LocalTokens.current
    val shape = RoundedCornerShape(tokens.radius)
    when (tokens.chrome) {
        ThemeChrome.PLAIN -> Column(
            modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(tokens.listGap),
            content = content,
        )
        ThemeChrome.IOS -> Column(
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(tokens.card),
            content = content,
        )
        else -> Column(
            modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(tokens.listGap),
            content = content,
        )
    }
}

@Composable
fun ThemedRow(
    modifier: Modifier = Modifier,
    last: Boolean = false,
    content: @Composable RowScope.() -> Unit,
) {
    val tokens = LocalTokens.current
    val shape = RoundedCornerShape(tokens.radius)
    val rowMod = when (tokens.chrome) {
        ThemeChrome.TUI -> Modifier.fillMaxWidth()
        ThemeChrome.PLAIN -> Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tokens.card)
            .border(1.dp, tokens.line, shape)
            .padding(horizontal = 14.dp, vertical = 12.dp)
        ThemeChrome.MATERIAL -> Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tokens.card)
            .padding(horizontal = 16.dp, vertical = 14.dp)
        ThemeChrome.IOS -> Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 11.dp)
    }
    Column(modifier.fillMaxWidth()) {
        Row(rowMod, verticalAlignment = Alignment.CenterVertically, content = content)
        when (tokens.chrome) {
            ThemeChrome.IOS -> if (!last) {
                HorizontalDivider(
                    thickness = 0.5.dp,
                    color = Line.copy(alpha = 0.75f),
                    modifier = Modifier.padding(start = 16.dp),
                )
            }
            else -> Unit
        }
    }
}

@Composable
fun ThemedChip(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
) {
    val tokens = LocalTokens.current
    val accent = LocalAccent.current
    val click = if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier
    when (tokens.chrome) {
        ThemeChrome.TUI -> Text(
            label,
            color = if (selected) accent else Dim,
            style = MaterialTheme.typography.bodyMedium,
            modifier = modifier.then(click).padding(vertical = 6.dp, horizontal = 2.dp),
        )
        ThemeChrome.PLAIN -> {
            val pill = RoundedCornerShape(999.dp)
            Text(
                label,
                color = if (selected) tokens.onAccent else Dim,
                style = MaterialTheme.typography.bodyMedium.copy(
                    fontSize = 13.sp,
                    fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                ),
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = modifier
                    .clip(pill)
                    .then(click)
                    .background(if (selected) accent else Color.Transparent)
                    .then(if (!selected) Modifier.border(1.dp, Line, pill) else Modifier)
                    .padding(horizontal = 12.dp, vertical = 5.dp),
            )
        }
        ThemeChrome.MATERIAL -> {
            val shape = RoundedCornerShape(8.dp)
            Text(
                label,
                color = if (selected) tokens.onSecondaryContainer else Dim,
                style = MaterialTheme.typography.bodyMedium.copy(
                    fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                ),
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = modifier
                    .clip(shape)
                    .then(click)
                    .background(if (selected) tokens.secondaryContainer else Color.Transparent)
                    .then(if (!selected) Modifier.border(1.dp, Line, shape) else Modifier)
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            )
        }
        ThemeChrome.IOS -> {
            val shape = RoundedCornerShape(8.dp)
            Text(
                label,
                color = if (selected) Color.White else Paper,
                style = MaterialTheme.typography.bodyMedium.copy(
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                ),
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = modifier
                    .clip(shape)
                    .then(click)
                    .background(if (selected) accent else Color.Transparent)
                    .padding(horizontal = 11.dp, vertical = 6.dp),
            )
        }
    }
}

@Composable
fun ThemedSegmented(
    labels: List<String>,
    selected: Int,
    modifier: Modifier = Modifier,
    onSelect: (Int) -> Unit = {},
) {
    val tokens = LocalTokens.current
    val accent = LocalAccent.current
    when (tokens.chrome) {
        ThemeChrome.TUI -> Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            labels.forEachIndexed { index, label ->
                ThemedChip(label = label, selected = index == selected, onClick = { onSelect(index) })
            }
        }
        ThemeChrome.PLAIN -> Column(modifier.fillMaxWidth()) {
            Row(Modifier.fillMaxWidth()) {
                labels.forEachIndexed { index, label ->
                    val active = index == selected
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clickable { onSelect(index) },
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            label.uppercase(),
                            color = if (active) Paper else Dim,
                            style = MaterialTheme.typography.labelSmall.copy(
                                fontSize = 12.sp,
                                letterSpacing = 1.2.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                            ),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(vertical = 10.dp, horizontal = 4.dp),
                        )
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .height(2.dp)
                                .background(if (active) accent else Color.Transparent),
                        )
                    }
                }
            }
            HorizontalDivider(thickness = 0.75.dp, color = Line)
        }
        ThemeChrome.MATERIAL -> {
            val pill = RoundedCornerShape(24.dp)
            Row(
                modifier
                    .fillMaxWidth()
                    .height(IntrinsicSize.Min)
                    .clip(pill)
                    .border(1.dp, Line, pill),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                labels.forEachIndexed { index, label ->
                    val active = index == selected
                    if (index > 0) {
                        Box(
                            Modifier
                                .width(1.dp)
                                .fillMaxHeight()
                                .background(Line),
                        )
                    }
                    val showCheck = active && labels.size <= 3
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .background(if (active) tokens.secondaryContainer else Color.Transparent)
                            .clickable { onSelect(index) }
                            .padding(vertical = 8.dp, horizontal = if (labels.size >= 4) 3.dp else 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            if (showCheck) "✓ $label" else label,
                            color = if (active) tokens.onSecondaryContainer else Paper,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                fontSize = if (labels.size >= 4) 13.sp else 14.sp,
                                fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                            ),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
        ThemeChrome.IOS -> {
            val trackShape = RoundedCornerShape(9.dp)
            val thumbShape = RoundedCornerShape(7.dp)
            Row(
                modifier
                    .fillMaxWidth()
                    .clip(trackShape)
                    .background(tokens.secondaryContainer)
                    .padding(2.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                labels.forEachIndexed { index, label ->
                    val active = index == selected
                    val thumbBorder = if (active) {
                        Modifier.border(
                            0.5.dp,
                            Color.Black.copy(alpha = if (tokens.light) 0.08f else 0.3f),
                            thumbShape,
                        )
                    } else {
                        Modifier
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(thumbShape)
                            .background(if (active) tokens.onSecondaryContainer else Color.Transparent)
                            .then(thumbBorder)
                            .clickable { onSelect(index) }
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            label,
                            color = Paper,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                fontSize = 13.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                            ),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun ThemedBadge(text: String, tone: Color, modifier: Modifier = Modifier) {
    val tokens = LocalTokens.current
    when (tokens.chrome) {
        ThemeChrome.TUI -> Text(
            text,
            color = tone,
            style = MaterialTheme.typography.bodyMedium,
            modifier = modifier,
        )
        ThemeChrome.PLAIN -> {
            val shape = RoundedCornerShape(999.dp)
            Text(
                text,
                color = tone,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 12.sp,
                    letterSpacing = 0.sp,
                    fontWeight = FontWeight.Medium,
                ),
                modifier = modifier
                    .clip(shape)
                    .background(tone.copy(alpha = 0.14f))
                    .border(1.dp, tone.copy(alpha = 0.65f), shape)
                    .padding(horizontal = 9.dp, vertical = 2.dp),
            )
        }
        ThemeChrome.MATERIAL -> {
            val shape = RoundedCornerShape(8.dp)
            Text(
                text,
                color = tone,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 12.sp,
                    letterSpacing = 0.1.sp,
                    fontWeight = FontWeight.SemiBold,
                ),
                modifier = modifier
                    .clip(shape)
                    .background(tone.copy(alpha = 0.14f))
                    .padding(horizontal = 10.dp, vertical = 3.dp),
            )
        }
        ThemeChrome.IOS -> {
            val shape = RoundedCornerShape(6.dp)
            Text(
                text,
                color = Color.White,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 13.sp,
                    letterSpacing = (-0.1).sp,
                    fontWeight = FontWeight.SemiBold,
                ),
                modifier = modifier
                    .clip(shape)
                    .background(tone)
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            )
        }
    }
}

@Composable
fun ThemedPlayer(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    val tokens = LocalTokens.current
    val chrome = when (tokens.chrome) {
        ThemeChrome.TUI -> Modifier.fillMaxWidth().padding(vertical = 6.dp)
        ThemeChrome.PLAIN -> {
            val shape = RoundedCornerShape(12.dp)
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(tokens.card)
                .border(1.dp, Line, shape)
                .padding(horizontal = 14.dp, vertical = 12.dp)
        }
        ThemeChrome.MATERIAL -> {
            val shape = RoundedCornerShape(20.dp)
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(tokens.card)
                .padding(horizontal = 16.dp, vertical = 14.dp)
        }
        ThemeChrome.IOS -> {
            val shape = RoundedCornerShape(14.dp)
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(tokens.card)
                .border(0.5.dp, Line.copy(alpha = 0.45f), shape)
                .padding(horizontal = 16.dp, vertical = 12.dp)
        }
    }
    Row(modifier.then(chrome), verticalAlignment = Alignment.CenterVertically, content = content)
}

@Composable
fun ThemedSectionLabel(title: String) {
    val tokens = LocalTokens.current
    when (tokens.chrome) {
        ThemeChrome.TUI -> Column(
            Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 2.dp),
        ) {
            HorizontalDivider(color = Line)
            Text(
                title,
                color = Dim,
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.padding(top = 8.dp),
            )
        }
        ThemeChrome.PLAIN -> Text(
            title.uppercase(),
            color = Dim,
            style = MaterialTheme.typography.labelSmall.copy(
                fontSize = 11.sp,
                letterSpacing = 1.2.sp,
                fontWeight = FontWeight.Medium,
            ),
            modifier = Modifier.padding(top = 14.dp, start = 4.dp, bottom = 6.dp),
        )
        ThemeChrome.MATERIAL -> Text(
            title.replaceFirstChar { it.uppercase() },
            color = Accent,
            style = MaterialTheme.typography.bodyMedium.copy(
                fontWeight = FontWeight.Medium,
                letterSpacing = 0.1.sp,
            ),
            modifier = Modifier.padding(top = 14.dp, start = 4.dp, bottom = 6.dp),
        )
        ThemeChrome.IOS -> Text(
            title.uppercase(),
            color = Dim,
            style = MaterialTheme.typography.labelSmall.copy(
                fontSize = 12.sp,
                letterSpacing = 0.4.sp,
            ),
            modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 6.dp),
        )
    }
}

@Composable
fun ThemedPlayWell(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val tokens = LocalTokens.current
    when (tokens.chrome) {
        ThemeChrome.PLAIN -> Box(
            modifier
                .padding(start = 12.dp)
                .size(36.dp)
                .clip(CircleShape)
                .background(Accent),
            contentAlignment = Alignment.Center,
        ) { content() }
        ThemeChrome.MATERIAL -> Box(
            modifier
                .padding(start = 12.dp)
                .size(42.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(Accent),
            contentAlignment = Alignment.Center,
        ) { content() }
        ThemeChrome.IOS -> Box(
            modifier
                .padding(start = 12.dp)
                .size(36.dp)
                .clip(CircleShape)
                .background(tokens.field),
            contentAlignment = Alignment.Center,
        ) { content() }
        ThemeChrome.TUI -> Box(modifier, contentAlignment = Alignment.Center) { content() }
    }
}

@Composable
fun ThemedSettingsGroup(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val tokens = LocalTokens.current
    when (tokens.chrome) {
        ThemeChrome.TUI -> Column(modifier.fillMaxWidth(), content = content)
        ThemeChrome.PLAIN -> Column(
            modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            content = content,
        )
        ThemeChrome.MATERIAL -> {
            val shape = RoundedCornerShape(20.dp)
            Column(
                modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(tokens.card)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                content = content,
            )
        }
        ThemeChrome.IOS -> {
            val shape = RoundedCornerShape(12.dp)
            Column(
                modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(tokens.card)
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                content = content,
            )
        }
    }
}

@Composable
fun ThemedSettingsDivider() {
    val tokens = LocalTokens.current
    when (tokens.chrome) {
        ThemeChrome.TUI -> Unit
        ThemeChrome.PLAIN -> HorizontalDivider(
            thickness = 0.75.dp,
            color = Line,
            modifier = Modifier.padding(vertical = 12.dp),
        )
        ThemeChrome.MATERIAL -> HorizontalDivider(
            thickness = 1.dp,
            color = Line.copy(alpha = 0.55f),
            modifier = Modifier.padding(vertical = 12.dp),
        )
        ThemeChrome.IOS -> HorizontalDivider(
            thickness = 0.5.dp,
            color = Line.copy(alpha = 0.75f),
            modifier = Modifier.padding(vertical = 10.dp),
        )
    }
}

enum class MinimalGlyph {
    CALENDAR,
    CHECKLIST,
    NOTE,
    CLOCK,
    PODCASTS,
    HUB,
}

@Composable
fun MinimalCard(
    modifier: Modifier = Modifier,
    content: @Composable RowScope.() -> Unit,
) {
    val tokens = LocalTokens.current
    val shape = RoundedCornerShape(tokens.radius)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tokens.card)
            .border(1.dp, tokens.line, shape)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

@Composable
fun MinimalSettingCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val tokens = LocalTokens.current
    val shape = RoundedCornerShape(tokens.radius)
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(tokens.card)
            .border(1.dp, tokens.line, shape)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        content = content,
    )
}

@Composable
fun MinimalCountPill(
    count: Int,
    modifier: Modifier = Modifier,
) {
    val tokens = LocalTokens.current
    val pill = RoundedCornerShape(999.dp)
    Box(
        modifier = modifier
            .clip(pill)
            .background(Accent)
            .padding(horizontal = 9.dp, vertical = 2.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            count.toString(),
            color = tokens.onAccent,
            style = MaterialTheme.typography.labelSmall.copy(
                fontSize = 12.sp,
                letterSpacing = 0.sp,
                fontWeight = FontWeight.SemiBold,
            ),
        )
    }
}

@Composable
fun MinimalActivityDots(
    dots: List<ActivityDot>,
    modifier: Modifier = Modifier,
) {
    val paper = Paper
    val accent = Accent
    val idle = Line
    Row(
        modifier = modifier
            .fillMaxWidth()
            .semantics { contentDescription = "daily activity dots" },
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        dots.forEach { state ->
            val color = when (state) {
                ActivityDot.PRODUCTIVE -> paper
                ActivityDot.DISTRACTING -> accent
                ActivityDot.IDLE -> idle
            }
            Box(
                Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(color),
            )
        }
    }
}

@Composable
fun MinimalGlyphIcon(
    kind: MinimalGlyph,
    color: Color,
    size: Dp = 18.dp,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val strokeW = (this.size.minDimension * 0.085f).coerceAtLeast(1.3.dp.toPx())
        val stroke = Stroke(width = strokeW, cap = StrokeCap.Round, join = StrokeJoin.Round)
        when (kind) {
            MinimalGlyph.CALENDAR -> {
                val top = h * 0.22f
                drawRoundRect(
                    color = color,
                    topLeft = Offset(w * 0.14f, top),
                    size = Size(w * 0.72f, h * 0.66f),
                    cornerRadius = CornerRadius(w * 0.14f),
                    style = stroke,
                )
                drawLine(color, Offset(w * 0.34f, h * 0.12f), Offset(w * 0.34f, top + h * 0.08f), strokeW, StrokeCap.Round)
                drawLine(color, Offset(w * 0.66f, h * 0.12f), Offset(w * 0.66f, top + h * 0.08f), strokeW, StrokeCap.Round)
                drawLine(color, Offset(w * 0.16f, h * 0.44f), Offset(w * 0.84f, h * 0.44f), strokeW)
            }
            MinimalGlyph.CHECKLIST -> {
                drawCircle(
                    color = color,
                    radius = w * 0.36f,
                    center = Offset(w / 2f, h / 2f),
                    style = stroke,
                )
                val check = Path().apply {
                    moveTo(w * 0.34f, h * 0.51f)
                    lineTo(w * 0.46f, h * 0.63f)
                    lineTo(w * 0.68f, h * 0.38f)
                }
                drawPath(check, color = color, style = stroke)
            }
            MinimalGlyph.NOTE -> {
                drawRoundRect(
                    color = color,
                    topLeft = Offset(w * 0.20f, h * 0.12f),
                    size = Size(w * 0.60f, h * 0.76f),
                    cornerRadius = CornerRadius(w * 0.12f),
                    style = stroke,
                )
                drawLine(color, Offset(w * 0.34f, h * 0.36f), Offset(w * 0.66f, h * 0.36f), strokeW, StrokeCap.Round)
                drawLine(color, Offset(w * 0.34f, h * 0.52f), Offset(w * 0.66f, h * 0.52f), strokeW, StrokeCap.Round)
                drawLine(color, Offset(w * 0.34f, h * 0.68f), Offset(w * 0.54f, h * 0.68f), strokeW, StrokeCap.Round)
            }
            MinimalGlyph.CLOCK -> {
                val c = Offset(w / 2f, h / 2f)
                drawCircle(color = color, radius = w * 0.38f, center = c, style = stroke)
                drawLine(color, c, Offset(w * 0.50f, h * 0.28f), strokeW, StrokeCap.Round)
                drawLine(color, c, Offset(w * 0.66f, h * 0.56f), strokeW, StrokeCap.Round)
            }
            MinimalGlyph.PODCASTS -> {
                val band = Path().apply {
                    moveTo(w * 0.20f, h * 0.56f)
                    cubicTo(w * 0.20f, h * 0.14f, w * 0.80f, h * 0.14f, w * 0.80f, h * 0.56f)
                }
                drawPath(band, color = color, style = stroke)
                drawRoundRect(
                    color = color,
                    topLeft = Offset(w * 0.14f, h * 0.52f),
                    size = Size(w * 0.18f, h * 0.32f),
                    cornerRadius = CornerRadius(w * 0.08f),
                    style = stroke,
                )
                drawRoundRect(
                    color = color,
                    topLeft = Offset(w * 0.68f, h * 0.52f),
                    size = Size(w * 0.18f, h * 0.32f),
                    cornerRadius = CornerRadius(w * 0.08f),
                    style = stroke,
                )
            }
            MinimalGlyph.HUB -> {
                drawRoundRect(
                    color = color,
                    topLeft = Offset(w * 0.14f, h * 0.18f),
                    size = Size(w * 0.72f, h * 0.54f),
                    cornerRadius = CornerRadius(w * 0.16f),
                    style = stroke,
                )
                val tail = Path().apply {
                    moveTo(w * 0.34f, h * 0.72f)
                    lineTo(w * 0.24f, h * 0.86f)
                    lineTo(w * 0.50f, h * 0.72f)
                }
                drawPath(tail, color = color, style = stroke)
            }
        }
    }
}

@Composable
fun MinimalQuickTiles(
    onOpenNotes: () -> Unit = {},
    onOpenClock: () -> Unit = {},
    onOpenPodcasts: () -> Unit = {},
    onOpenHub: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val tokens = LocalTokens.current
    val shape = RoundedCornerShape(tokens.radius)
    val tiles = listOf(
        Triple(MinimalGlyph.NOTE, "Note", onOpenNotes),
        Triple(MinimalGlyph.CLOCK, "Clock", onOpenClock),
        Triple(MinimalGlyph.PODCASTS, "Podcasts", onOpenPodcasts),
        Triple(MinimalGlyph.HUB, "Hub", onOpenHub),
    )
    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        tiles.forEach { (glyph, label, action) ->
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clickable(onClick = action),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp)
                        .clip(shape)
                        .background(tokens.card)
                        .border(1.dp, tokens.line, shape),
                    contentAlignment = Alignment.Center,
                ) {
                    MinimalGlyphIcon(kind = glyph, color = Paper, size = 22.dp)
                }
                Spacer(Modifier.height(5.dp))
                Text(
                    label,
                    color = Dim,
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontSize = 11.sp,
                        letterSpacing = 0.sp,
                        fontWeight = FontWeight.Normal,
                    ),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

private val PEEK_DATE_PATTERNS = listOf(
    "EEE d MMM",
    "EEE d LLL",
    "EEE, d MMM",
    "EEEE d MMMM",
    "EEE MMM d",
)

fun minimalPeekDate(
    epochMs: Long,
    zone: ZoneId = ZoneId.systemDefault(),
    locale: Locale = Locale.getDefault(),
): String {
    val date = Instant.ofEpochMilli(epochMs).atZone(zone).toLocalDate()
    val dayName = date.dayOfWeek.getDisplayName(TextStyle.FULL, locale).lowercase(locale)
    val monthName = date.month.getDisplayName(TextStyle.FULL, locale).lowercase(locale)
    return "$dayName,\n$monthName ${date.dayOfMonth}"
}

fun minimalPeekDate(raw: String, locale: Locale = Locale.getDefault()): String {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return ""
    val locales = buildList {
        add(locale)
        if (locale != Locale.US) add(Locale.US)
    }
    for (loc in locales) {
        for (pattern in PEEK_DATE_PATTERNS) {
            val parsed = runCatching {
                DateTimeFormatterBuilder()
                    .parseCaseInsensitive()
                    .appendPattern(pattern)
                    .toFormatter(loc)
                    .parse(trimmed)
            }.getOrNull() ?: continue
            val dow = runCatching { DayOfWeek.from(parsed) }.getOrNull() ?: continue
            val month = runCatching { Month.from(parsed) }.getOrNull() ?: continue
            val day = runCatching { parsed.get(ChronoField.DAY_OF_MONTH) }.getOrNull() ?: continue
            val dayName = dow.getDisplayName(TextStyle.FULL, loc).lowercase(loc)
            val monthName = month.getDisplayName(TextStyle.FULL, loc).lowercase(loc)
            return "$dayName,\n$monthName $day"
        }
    }
    val parts = trimmed.split(Regex("\\s+"))
    if (parts.size < 3) return trimmed.lowercase(locale)
    return "${parts[0].lowercase(locale).removeSuffix(",")},\n${parts[2].lowercase(locale)} ${parts[1]}"
}
