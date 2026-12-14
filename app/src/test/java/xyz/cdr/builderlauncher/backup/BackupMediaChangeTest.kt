package xyz.cdr.builderlauncher.backup

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.stocks.WatchItem

class BackupMediaChangeTest {
    @Test
    fun mediaChangedFalseForProgressAndLocalWrites() {
        val base = BackupDocument(
            exportedAt = 100L,
            items = listOf(LocalItem("t1", "todo", "Buy milk", createdAt = 10L)),
            watchlist = listOf(WatchItem("AAPL", "Apple", addedAt = 10L)),
            podcasts = PodcastBackup(
                shows = listOf(PodcastShow("https://example.com/rss", "Show A")),
                progress = listOf(EpisodeProgress("ep1", positionMs = 1_000L, lastPlayedAt = 50L)),
            ),
        )
        val afterCheckpoint = base.copy(
            exportedAt = 200L,
            items = base.items + LocalItem("t2", "todo", "Ship fix", createdAt = 20L),
            watchlist = listOf(WatchItem("aapl", "Apple", price = 210.5, addedAt = 10L)),
            podcasts = base.podcasts.copy(
                shows = listOf(PodcastShow("HTTPS://EXAMPLE.COM/RSS", "Show A")),
                progress = listOf(EpisodeProgress("ep1", positionMs = 15_000L, lastPlayedAt = 180L)),
            ),
        )
        assertFalse(BackupService.mediaChanged(base, afterCheckpoint))
    }

    @Test
    fun mediaChangedTrueWhenShowsOrWatchlistChange() {
        val base = BackupDocument(
            exportedAt = 100L,
            watchlist = listOf(WatchItem("AAPL", "Apple", addedAt = 10L)),
            podcasts = PodcastBackup(
                shows = listOf(PodcastShow("https://example.com/rss", "Show A")),
            ),
        )
        val addedShow = base.copy(
            podcasts = base.podcasts.copy(
                shows = base.podcasts.shows + PodcastShow("https://other.example/feed", "Show B"),
            ),
        )
        val addedTicker = base.copy(
            watchlist = base.watchlist + WatchItem("MSFT", "Microsoft", addedAt = 20L),
        )
        val swappedTicker = base.copy(
            watchlist = listOf(WatchItem("NVDA", "Nvidia", addedAt = 20L)),
        )
        assertTrue(BackupService.mediaChanged(base, addedShow))
        assertTrue(BackupService.mediaChanged(base, addedTicker))
        assertTrue(BackupService.mediaChanged(base, swappedTicker))
    }

    @Test
    fun backupStampsFastPathAndCopyOnWriteRoundStamps() {
        val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
        val doc = BackupDocument(
            exportedAt = 1_750_000_000_000L,
            items = listOf(LocalItem("i1", "todo", "Test", createdAt = 100L, updatedAt = 200L)),
        )
        val raw = json.encodeToString(doc)
        assertEquals(doc, BackupStamps.decodeDocument(raw, json))

        val parsed = json.parseToJsonElement(raw)
        assertSame(parsed, BackupStamps.roundStamps(parsed))

        val fractional = """{"exportedAt":1750000000000.6,"items":[{"id":"i1","kind":"todo","text":"Test","createdAt":100.4,"updatedAt":200.5}]}"""
        val healed = BackupStamps.decodeDocument(fractional, json)
        assertEquals(1_750_000_000_001L, healed.exportedAt)
        assertEquals(100L, healed.items.single().createdAt)
        assertEquals(201L, healed.items.single().updatedAt)

        val obj = JsonObject(mapOf("updatedAt" to JsonPrimitive(100.6), "other" to JsonPrimitive("keep")))
        val rounded = BackupStamps.roundStamps(obj) as JsonObject
        assertEquals(JsonPrimitive(101L), rounded["updatedAt"])
    }
}
