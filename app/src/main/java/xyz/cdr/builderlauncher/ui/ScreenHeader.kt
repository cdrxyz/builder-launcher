package xyz.cdr.builderlauncher.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import xyz.cdr.builderlauncher.ui.theme.Accent
import xyz.cdr.builderlauncher.ui.theme.Line
import xyz.cdr.builderlauncher.ui.theme.LocalTokens
import xyz.cdr.builderlauncher.ui.theme.Paper
import xyz.cdr.builderlauncher.ui.theme.ThemeChrome

@Composable
fun ScreenHeader(
    title: String,
    leading: @Composable BoxScope.() -> Unit,
    trailing: @Composable BoxScope.() -> Unit = {},
) {
    val displayTitle = title.replaceFirstChar { it.uppercase() }
    when (LocalTokens.current.chrome) {
        ThemeChrome.TUI -> Box(Modifier.fillMaxWidth()) {
            Box(Modifier.align(Alignment.CenterStart), content = leading)
            Text(title, color = Accent, modifier = Modifier.align(Alignment.Center))
            Box(Modifier.align(Alignment.CenterEnd), content = trailing)
        }
        ThemeChrome.PLAIN -> Row(
            Modifier.fillMaxWidth().padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(content = leading)
            Spacer(Modifier.width(10.dp))
            Text(
                title.lowercase(),
                color = Paper,
                style = MaterialTheme.typography.titleLarge.copy(
                    fontSize = 21.sp,
                    fontWeight = FontWeight.Medium,
                    letterSpacing = (-0.3).sp,
                ),
                modifier = Modifier.weight(1f),
            )
            Box(content = trailing)
        }
        ThemeChrome.MATERIAL -> Row(
            Modifier.fillMaxWidth().padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(content = leading)
            Spacer(Modifier.width(12.dp))
            Text(
                displayTitle,
                color = Paper,
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.weight(1f),
            )
            Box(content = trailing)
        }
        ThemeChrome.IOS -> Column(Modifier.fillMaxWidth()) {
            Box(Modifier.fillMaxWidth()) {
                Box(Modifier.align(Alignment.CenterStart), content = leading)
                Box(Modifier.align(Alignment.CenterEnd), content = trailing)
            }
            Text(
                displayTitle,
                color = Paper,
                style = MaterialTheme.typography.headlineLarge.copy(
                    fontSize = 32.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.6).sp,
                ),
                modifier = Modifier.padding(top = 4.dp, bottom = 6.dp),
            )
        }
    }
}

@Composable
fun ScreenBack(
    label: String = "<",
    onBack: (() -> Unit)? = null,
    description: String = "back",
) {
    val chrome = LocalTokens.current.chrome
    val resolvedLabel = when {
        chrome == ThemeChrome.IOS && label == "<" -> "‹ Back"
        chrome == ThemeChrome.PLAIN && label == "<" -> "‹"
        chrome == ThemeChrome.MATERIAL && label == "<" -> "←"
        else -> label
    }
    val clickMod = Modifier
        .then(
            if (onBack != null) {
                Modifier
                    .semantics { contentDescription = description }
                    .clickable { onBack() }
            } else {
                Modifier
            },
        )
        .padding(vertical = 6.dp)
    if (chrome == ThemeChrome.TUI) {
        Text(label, color = Accent, modifier = clickMod)
    } else {
        Text(
            resolvedLabel,
            color = if (chrome == ThemeChrome.PLAIN) Paper else Accent,
            style = when (chrome) {
                ThemeChrome.PLAIN -> MaterialTheme.typography.titleLarge.copy(fontSize = 24.sp, fontWeight = FontWeight.Normal)
                ThemeChrome.IOS -> MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Normal)
                else -> MaterialTheme.typography.bodyLarge
            },
            modifier = clickMod,
        )
    }
}
