package xyz.cdr.builderlauncher.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import xyz.cdr.builderlauncher.data.AccentColor
import xyz.cdr.builderlauncher.data.AccentSwatch
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Dim
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.LocalTokens
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.ui.theme.ThemeChrome

@Composable
fun AccentPicker(
    hex: String,
    onPick: ((String) -> Unit)? = null,
) {
    val chrome = LocalTokens.current.chrome
    val swatchShape = when (chrome) {
        ThemeChrome.TUI -> RectangleShape
        ThemeChrome.PLAIN, ThemeChrome.MATERIAL, ThemeChrome.IOS -> CircleShape
    }
    val swatches = if (chrome == ThemeChrome.PLAIN) {
        listOf(AccentSwatch("coral", if (LocalTokens.current.light) "#E04828" else "#F05232")) +
            AccentColor.presets.take(5)
    } else {
        AccentColor.presets
    }
    Column {
        Text("Accent", color = Dim, style = MaterialTheme.typography.labelSmall)
        Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(vertical = 8.dp),
        ) {
            swatches.forEach { swatch ->
                val selected = AccentColor.same(hex, swatch.hex)
                Box(
                    modifier = Modifier
                        .size(if (chrome == ThemeChrome.TUI) 22.dp else 24.dp)
                        .clip(swatchShape)
                        .border(
                            if (selected && chrome != ThemeChrome.TUI) 2.dp else 1.dp,
                            if (selected) Paper else Line,
                            swatchShape,
                        )
                        .background(Color(AccentColor.argb(swatch.hex)))
                        .then(
                            if (onPick != null) {
                                Modifier.clickable { onPick(AccentColor.normalize(swatch.hex)) }
                            } else {
                                Modifier
                            },
                        )
                        .semantics { contentDescription = swatch.name },
                )
            }
        }
        val labelName = AccentColor.nameOf(hex)
            ?: if (AccentColor.same(hex, "#F05232") || AccentColor.same(hex, "#E04828")) "coral" else "custom"
        Text(
            labelName,
            color = Accent,
            style = MaterialTheme.typography.bodyMedium,
        )
        Text(
            "Cursor, the > prompt, and the > on links like all notes.",
            color = Dim,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(top = 6.dp),
        )
    }
}
