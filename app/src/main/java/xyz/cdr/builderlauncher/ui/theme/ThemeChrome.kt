package xyz.cdr.builderlauncher.ui.theme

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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun ThemedList(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val tokens = LocalTokens.current
    val shape = RoundedCornerShape(tokens.radius)
    when (tokens.chrome) {
        ThemeChrome.PLAIN -> Column(
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(tokens.card)
                .border(1.dp, tokens.line, shape),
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
            .padding(horizontal = 16.dp, vertical = 12.dp)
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
            ThemeChrome.PLAIN -> if (!last) {
                HorizontalDivider(
                    thickness = 0.75.dp,
                    color = Line,
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
            }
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
                    .padding(horizontal = 13.dp, vertical = 6.dp),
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
        ThemeChrome.PLAIN -> {
            val track = RoundedCornerShape(999.dp)
            Row(
                modifier
                    .fillMaxWidth()
                    .clip(track)
                    .background(tokens.field)
                    .border(1.dp, Line, track)
                    .padding(3.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                labels.forEachIndexed { index, label ->
                    val active = index == selected
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(track)
                            .background(if (active) accent else Color.Transparent)
                            .clickable { onSelect(index) }
                            .padding(vertical = 7.dp, horizontal = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            label,
                            color = if (active) tokens.onAccent else Dim,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                            ),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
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
            val shape = RoundedCornerShape(6.dp)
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
                    .background(tone.copy(alpha = 0.12f))
                    .border(0.75.dp, tone.copy(alpha = 0.55f), shape)
                    .padding(horizontal = 8.dp, vertical = 2.dp),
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
            val shape = RoundedCornerShape(16.dp)
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(tokens.card)
                .border(1.dp, Line, shape)
                .padding(horizontal = 16.dp, vertical = 12.dp)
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
        ThemeChrome.PLAIN -> {
            val shape = RoundedCornerShape(14.dp)
            Column(
                modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(tokens.card)
                    .border(1.dp, Line, shape)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                content = content,
            )
        }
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
