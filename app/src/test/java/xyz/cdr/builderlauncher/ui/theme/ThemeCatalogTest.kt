package xyz.cdr.builderlauncher.ui.theme

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import androidx.compose.ui.unit.dp
import xyz.cdr.builderlauncher.data.UiTheme
import xyz.cdr.builderlauncher.data.UiTone

class ThemeCatalogTest {
    @Test
    fun plainUsesMinimalOsChrome() {
        assertEquals(ThemeChrome.PLAIN, ThemeCatalog.Plain.chrome)
        assertFalse(ThemeCatalog.Plain.tui)
        assertEquals(12.dp, ThemeCatalog.Plain.radius)
        assertEquals(18.dp, ThemeCatalog.Plain.searchRadius)
        assertEquals(8.dp, ThemeCatalog.Plain.listGap)
        assertEquals(16.dp, ThemeCatalog.Material.radius)
        assertEquals(28.dp, ThemeCatalog.Material.searchRadius)
        assertEquals(8.dp, ThemeCatalog.Material.chartRadius)
        assertEquals(0.dp, ThemeCatalog.Ios.listGap)
        assertTrue(ThemeCatalog.Cyberpunk.tui)
    }

    @Test
    fun eachThemeHasLightAndDark() {
        assertFalse(ThemeCatalog.tokens(UiTheme.CYBERPUNK, UiTone.DARK).light)
        assertTrue(ThemeCatalog.tokens(UiTheme.CYBERPUNK, UiTone.LIGHT).light)
        assertFalse(ThemeCatalog.tokens(UiTheme.PLAIN, UiTone.DARK).light)
        assertTrue(ThemeCatalog.tokens(UiTheme.PLAIN, UiTone.LIGHT).light)
        assertTrue(ThemeCatalog.tokens(UiTheme.MATERIAL, UiTone.LIGHT).light)
        assertFalse(ThemeCatalog.tokens(UiTheme.MATERIAL, UiTone.DARK).light)
        assertTrue(ThemeCatalog.tokens(UiTheme.IOS, UiTone.LIGHT).light)
        assertFalse(ThemeCatalog.tokens(UiTheme.IOS, UiTone.DARK).light)
        assertEquals(ThemeChrome.TUI, ThemeCatalog.tokens(UiTheme.CYBERPUNK, UiTone.LIGHT).chrome)
        assertEquals(ThemeChrome.IOS, ThemeCatalog.tokens(UiTheme.IOS, UiTone.DARK).chrome)
    }

    @Test
    fun minimalPeekDateHandlesNonEnglishLocales() {
        assertEquals("monday,\nseptember 7", minimalPeekDate("Mon 7 Sep", java.util.Locale.US))

        val utc = java.time.ZoneOffset.UTC
        val epochMs = java.time.LocalDate.of(2026, 9, 7).atStartOfDay(utc).toInstant().toEpochMilli()

        val deRaw = java.text.SimpleDateFormat("EEE d MMM", java.util.Locale.GERMAN)
            .apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }
            .format(java.util.Date(epochMs))
        val deExpected = "montag,\nseptember 7"
        assertEquals(deExpected, minimalPeekDate(deRaw, java.util.Locale.GERMAN))
        assertEquals(deExpected, minimalPeekDate(epochMs, utc, java.util.Locale.GERMAN))

        val jaRaw = java.text.SimpleDateFormat("EEE d MMM", java.util.Locale.JAPANESE)
            .apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }
            .format(java.util.Date(epochMs))
        val jaExpected = "月曜日,\n9月 7"
        assertEquals(jaExpected, minimalPeekDate(jaRaw, java.util.Locale.JAPANESE))
        assertEquals(jaExpected, minimalPeekDate(epochMs, utc, java.util.Locale.JAPANESE))

        // English string still resolves cleanly even when device locale is non-English.
        assertEquals("monday,\nseptember 7", minimalPeekDate("Mon 7 Sep", java.util.Locale.GERMAN))
    }
}
