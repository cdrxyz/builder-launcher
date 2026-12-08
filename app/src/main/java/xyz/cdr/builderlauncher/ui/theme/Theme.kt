package xyz.cdr.builderlauncher.ui.theme

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import xyz.cdr.builderlauncher.data.AccentColor
import xyz.cdr.builderlauncher.data.UiTheme
import xyz.cdr.builderlauncher.data.UiTone

enum class ThemeChrome { TUI, PLAIN, MATERIAL, IOS }

data class ThemeTokens(
    val ink: Color,
    val paper: Color,
    val dim: Color,
    val prompt: Color,
    val onAccent: Color,
    val line: Color,
    val gain: Color,
    val loss: Color,
    val field: Color,
    val card: Color,
    val secondaryContainer: Color,
    val onSecondaryContainer: Color,
    val font: FontFamily,
    val light: Boolean,
    val radius: Dp,
    val searchRadius: Dp,
    val chartRadius: Dp,
    val listGap: Dp,
    val chrome: ThemeChrome,
) {
    val tui: Boolean get() = chrome == ThemeChrome.TUI
}

object ThemeCatalog {
    val Cyberpunk = ThemeTokens(
        ink = Color(0xFF0B0B0B),
        paper = Color(0xFFE8E4D9),
        dim = Color(0xFF8A867C),
        prompt = Color(0xFF00FF41),
        onAccent = Color(0xFF0B0B0B),
        line = Color(0xFF2A2A2A),
        gain = Color(AccentColor.argb(AccentColor.DEFAULT_UP_HEX)),
        loss = Color(AccentColor.argb(AccentColor.DEFAULT_DOWN_HEX)),
        field = Color(0xFF0B0B0B),
        card = Color(0xFF0B0B0B),
        secondaryContainer = Color(0xFF161616),
        onSecondaryContainer = Color(0xFFE8E4D9),
        font = FontFamily.Monospace,
        light = false,
        radius = 0.dp,
        searchRadius = 0.dp,
        chartRadius = 0.dp,
        listGap = 10.dp,
        chrome = ThemeChrome.TUI,
    )

    val CyberpunkLight = Cyberpunk.copy(
        ink = Color(0xFFF4F1E8),
        paper = Color(0xFF1A1A1A),
        dim = Color(0xFF6A665C),
        prompt = Color(0xFF008C28),
        onAccent = Color(0xFFF4F1E8),
        line = Color(0xFFD4CFC4),
        field = Color(0xFFF4F1E8),
        card = Color(0xFFF4F1E8),
        secondaryContainer = Color(0xFFEBE6DA),
        onSecondaryContainer = Color(0xFF1A1A1A),
        light = true,
    )

    // Minimal OS (Minimal Phone 2): pure OLED black / warm e-ink paper, 1dp outlined 12dp cards, vermilion coral accent.
    val Plain = ThemeTokens(
        ink = Color(0xFF000000),
        paper = Color(0xFFF5F5F5),
        dim = Color(0xFF888888),
        prompt = Color(0xFFF05232),
        onAccent = Color(0xFFFFFFFF),
        line = Color(0xFF2E2E2E),
        gain = Color(0xFF4CAF6A),
        loss = Color(0xFFF05232),
        field = Color(0xFF0A0A0A),
        card = Color(0xFF050505),
        secondaryContainer = Color(0xFF1A1A1A),
        onSecondaryContainer = Color(0xFFF5F5F5),
        font = FontFamily.SansSerif,
        light = false,
        radius = 12.dp,
        searchRadius = 18.dp,
        chartRadius = 3.dp,
        listGap = 8.dp,
        chrome = ThemeChrome.PLAIN,
    )

    val PlainLight = Plain.copy(
        ink = Color(0xFFFAF9F6),
        paper = Color(0xFF111111),
        dim = Color(0xFF636360),
        prompt = Color(0xFFE04828),
        onAccent = Color(0xFFFFFFFF),
        line = Color(0xFFD6D5CF),
        gain = Color(0xFF2E7D45),
        loss = Color(0xFFE04828),
        field = Color(0xFFF2F1EC),
        card = Color(0xFFFFFFFF),
        secondaryContainer = Color(0xFFEBEAE4),
        onSecondaryContainer = Color(0xFF111111),
        light = true,
    )

    // Android Material 3 (Material You): tonal surface ladder, pill SearchBar, FilterChips & SegmentedButton.
    val Material = ThemeTokens(
        ink = Color(0xFFFEF7FF),
        paper = Color(0xFF1D1B20),
        dim = Color(0xFF49454F),
        prompt = Color(0xFF6750A4),
        onAccent = Color(0xFFFFFFFF),
        line = Color(0xFFCAC4D0),
        gain = Color(0xFF146C2E),
        loss = Color(0xFFB3261E),
        field = Color(0xFFECE6F0),
        card = Color(0xFFF3EDF7),
        secondaryContainer = Color(0xFFE8DEF8),
        onSecondaryContainer = Color(0xFF1D192B),
        font = FontFamily.SansSerif,
        light = true,
        radius = 16.dp,
        searchRadius = 28.dp,
        chartRadius = 8.dp,
        listGap = 8.dp,
        chrome = ThemeChrome.MATERIAL,
    )

    val MaterialDark = Material.copy(
        ink = Color(0xFF141218),
        paper = Color(0xFFE6E0E9),
        dim = Color(0xFFCAC4D0),
        prompt = Color(0xFFD0BCFF),
        onAccent = Color(0xFF381E72),
        line = Color(0xFF49454F),
        gain = Color(0xFF6DD58C),
        loss = Color(0xFFF2B8B5),
        field = Color(0xFF2B2930),
        card = Color(0xFF211F26),
        secondaryContainer = Color(0xFF4A4458),
        onSecondaryContainer = Color(0xFFE8DEF8),
        light = false,
    )

    // Apple iOS (HIG): systemGroupedBackground, white/elevated inset grouped cards, UISearchBar, systemBlue.
    val Ios = ThemeTokens(
        ink = Color(0xFFF2F2F7),
        paper = Color(0xFF000000),
        dim = Color(0xFF6C6C70),
        prompt = Color(0xFF007AFF),
        onAccent = Color(0xFFFFFFFF),
        line = Color(0xFFC6C6C8),
        gain = Color(0xFF34C759),
        loss = Color(0xFFFF3B30),
        field = Color(0xFFE3E3E8),
        card = Color(0xFFFFFFFF),
        secondaryContainer = Color(0xFFE3E3E8),
        onSecondaryContainer = Color(0xFFFFFFFF),
        font = FontFamily.SansSerif,
        light = true,
        radius = 12.dp,
        searchRadius = 12.dp,
        chartRadius = 4.dp,
        listGap = 0.dp,
        chrome = ThemeChrome.IOS,
    )

    val IosDark = Ios.copy(
        ink = Color(0xFF000000),
        paper = Color(0xFFFFFFFF),
        dim = Color(0xFF98989F),
        prompt = Color(0xFF0A84FF),
        onAccent = Color(0xFFFFFFFF),
        line = Color(0xFF38383A),
        gain = Color(0xFF30D158),
        loss = Color(0xFFFF453A),
        field = Color(0xFF1C1C1E),
        card = Color(0xFF1C1C1E),
        secondaryContainer = Color(0xFF1C1C1E),
        onSecondaryContainer = Color(0xFF636366),
        light = false,
    )

    fun tokens(theme: UiTheme, tone: UiTone = theme.defaultTone): ThemeTokens = when (theme) {
        UiTheme.CYBERPUNK -> if (tone == UiTone.LIGHT) CyberpunkLight else Cyberpunk
        UiTheme.PLAIN -> if (tone == UiTone.LIGHT) PlainLight else Plain
        UiTheme.MATERIAL -> if (tone == UiTone.DARK) MaterialDark else Material
        UiTheme.IOS -> if (tone == UiTone.DARK) IosDark else Ios
    }
}

val LocalTokens = staticCompositionLocalOf { ThemeCatalog.Cyberpunk }
val LocalAccent = staticCompositionLocalOf { ThemeCatalog.Cyberpunk.prompt }

val Ink: Color
    @Composable
    @ReadOnlyComposable
    get() = LocalTokens.current.ink

val Paper: Color
    @Composable
    @ReadOnlyComposable
    get() = LocalTokens.current.paper

val Dim: Color
    @Composable
    @ReadOnlyComposable
    get() = LocalTokens.current.dim

val Line: Color
    @Composable
    @ReadOnlyComposable
    get() = LocalTokens.current.line

val Gain: Color
    @Composable
    @ReadOnlyComposable
    get() = LocalTokens.current.gain

val Loss: Color
    @Composable
    @ReadOnlyComposable
    get() = LocalTokens.current.loss

val Accent: Color
    @Composable
    @ReadOnlyComposable
    get() = LocalAccent.current

fun accentColor(hex: String?): Color = Color(AccentColor.argb(hex))

private fun typeFor(tokens: ThemeTokens): Typography = when (tokens.chrome) {
    ThemeChrome.TUI -> Typography(
        bodyLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Normal,
            fontSize = 16.sp,
            lineHeight = 22.sp,
            color = tokens.paper,
        ),
        bodyMedium = TextStyle(
            fontFamily = tokens.font,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = tokens.paper,
        ),
        labelSmall = TextStyle(
            fontFamily = tokens.font,
            fontSize = 12.sp,
            color = tokens.dim,
        ),
        headlineLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Medium,
            fontSize = 36.sp,
            color = tokens.paper,
        ),
        titleLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Medium,
            fontSize = 22.sp,
            color = tokens.paper,
        ),
    )
    ThemeChrome.PLAIN -> Typography(
        bodyLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Normal,
            fontSize = 16.sp,
            lineHeight = 22.sp,
            letterSpacing = (-0.1).sp,
            color = tokens.paper,
        ),
        bodyMedium = TextStyle(
            fontFamily = tokens.font,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = tokens.paper,
        ),
        labelSmall = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Medium,
            fontSize = 11.sp,
            letterSpacing = 0.8.sp,
            color = tokens.dim,
        ),
        headlineLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Light,
            fontSize = 38.sp,
            letterSpacing = (-0.8).sp,
            color = tokens.paper,
        ),
        titleLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Medium,
            fontSize = 20.sp,
            letterSpacing = (-0.2).sp,
            color = tokens.paper,
        ),
    )
    ThemeChrome.MATERIAL -> Typography(
        bodyLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Normal,
            fontSize = 16.sp,
            lineHeight = 24.sp,
            letterSpacing = 0.15.sp,
            color = tokens.paper,
        ),
        bodyMedium = TextStyle(
            fontFamily = tokens.font,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            letterSpacing = 0.2.sp,
            color = tokens.paper,
        ),
        labelSmall = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Medium,
            fontSize = 12.sp,
            letterSpacing = 0.4.sp,
            color = tokens.dim,
        ),
        headlineLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Normal,
            fontSize = 36.sp,
            lineHeight = 44.sp,
            color = tokens.paper,
        ),
        titleLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Normal,
            fontSize = 22.sp,
            lineHeight = 28.sp,
            color = tokens.paper,
        ),
    )
    ThemeChrome.IOS -> Typography(
        bodyLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Normal,
            fontSize = 17.sp,
            lineHeight = 22.sp,
            letterSpacing = (-0.2).sp,
            color = tokens.paper,
        ),
        bodyMedium = TextStyle(
            fontFamily = tokens.font,
            fontSize = 14.sp,
            lineHeight = 19.sp,
            letterSpacing = (-0.1).sp,
            color = tokens.paper,
        ),
        labelSmall = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Normal,
            fontSize = 12.sp,
            letterSpacing = 0.2.sp,
            color = tokens.dim,
        ),
        headlineLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.Bold,
            fontSize = 34.sp,
            letterSpacing = (-0.6).sp,
            color = tokens.paper,
        ),
        titleLarge = TextStyle(
            fontFamily = tokens.font,
            fontWeight = FontWeight.SemiBold,
            fontSize = 20.sp,
            letterSpacing = (-0.3).sp,
            color = tokens.paper,
        ),
    )
}

@Composable
fun Modifier.inputChrome(): Modifier {
    val tokens = LocalTokens.current
    val shape = RoundedCornerShape(tokens.radius)
    return when (tokens.chrome) {
        ThemeChrome.TUI -> this
        ThemeChrome.PLAIN -> this
            .clip(shape)
            .background(tokens.field)
            .border(1.dp, tokens.line, shape)
            .padding(horizontal = 14.dp, vertical = 6.dp)
        ThemeChrome.MATERIAL -> this
            .clip(RoundedCornerShape(12.dp))
            .background(tokens.field)
            .border(1.dp, tokens.line.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
            .padding(horizontal = 14.dp, vertical = 6.dp)
        ThemeChrome.IOS -> this
            .clip(RoundedCornerShape(10.dp))
            .background(tokens.field)
            .padding(horizontal = 12.dp, vertical = 6.dp)
    }
}

@Composable
fun Modifier.commandBarChrome(): Modifier {
    val tokens = LocalTokens.current
    val accent = LocalAccent.current
    val pill = RoundedCornerShape(tokens.searchRadius)
    return when (tokens.chrome) {
        ThemeChrome.TUI -> this
        ThemeChrome.PLAIN -> this
            .clip(pill)
            .background(tokens.field)
            .border(1.dp, tokens.line, pill)
            .padding(horizontal = 16.dp, vertical = 4.dp)
        ThemeChrome.MATERIAL -> this
            .clip(pill)
            .background(tokens.field)
            .padding(horizontal = 16.dp, vertical = 4.dp)
        ThemeChrome.IOS -> this
            .clip(pill)
            .background(tokens.field)
            .padding(horizontal = 14.dp, vertical = 4.dp)
    }
}

@Composable
fun FieldRule() {
    if (LocalTokens.current.tui) {
        HorizontalDivider(color = Line)
    }
}

@Composable
fun CommandBarRule() {
    if (LocalTokens.current.tui) {
        HorizontalDivider(color = Line, modifier = Modifier.padding(top = 8.dp))
    }
}

@Composable
fun BuilderTheme(
    theme: UiTheme = UiTheme.CYBERPUNK,
    tone: UiTone = theme.defaultTone,
    accent: Color? = null,
    content: @Composable () -> Unit,
) {
    val tokens = ThemeCatalog.tokens(theme, tone)
    val resolvedAccent = accent ?: tokens.prompt
    val colors = if (tokens.light) {
        lightColorScheme(
            background = tokens.ink,
            surface = tokens.ink,
            onBackground = tokens.paper,
            onSurface = tokens.paper,
            primary = resolvedAccent,
            onPrimary = tokens.onAccent,
            secondary = tokens.dim,
            secondaryContainer = tokens.secondaryContainer,
            onSecondaryContainer = tokens.onSecondaryContainer,
            outline = tokens.line,
        )
    } else {
        darkColorScheme(
            background = tokens.ink,
            surface = tokens.ink,
            onBackground = tokens.paper,
            onSurface = tokens.paper,
            primary = resolvedAccent,
            onPrimary = tokens.onAccent,
            secondary = tokens.dim,
            secondaryContainer = tokens.secondaryContainer,
            onSecondaryContainer = tokens.onSecondaryContainer,
            outline = tokens.line,
        )
    }
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val controller = WindowCompat.getInsetsController(window, view)
            controller.isAppearanceLightStatusBars = tokens.light
            controller.isAppearanceLightNavigationBars = tokens.light
        }
    }
    CompositionLocalProvider(
        LocalTokens provides tokens,
        LocalAccent provides resolvedAccent,
    ) {
        MaterialTheme(
            colorScheme = colors,
            typography = typeFor(tokens),
            content = content,
        )
    }
}
