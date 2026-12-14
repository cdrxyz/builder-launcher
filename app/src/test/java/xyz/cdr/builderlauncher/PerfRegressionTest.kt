package xyz.cdr.builderlauncher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.PodcastEpisode
import xyz.cdr.builderlauncher.podcasts.PodcastHomeRow
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.usage.UsageReader
import java.time.ZoneId

class PerfRegressionTest {
    @Test
    fun readsBinarySearchMatchesTextOverloadsAcrossLongArticle() {
        val longPara = "word ".repeat(120) + "end."
        val text = "First sentence here. Second sentence follows!\n\n$longPara\n\nFinal short sentence?"
        val chunks = Reads.chunks(text)
        assertTrue(chunks.size >= 5)
        val totalDur = chunks.last().endMs

        for (charIdx in listOf(-5, 0, 1, 10, 25, text.length / 2, text.length - 1, text.length, text.length + 10)) {
            assertEquals(
                "charIdx=$charIdx",
                Reads.positionMsAtChar(text, charIdx),
                Reads.positionMsAtChar(chunks, charIdx, totalDur),
            )
        }
        for (ms in listOf(-100L, 0L, 1L, totalDur / 4, totalDur / 2, totalDur - 1, totalDur, totalDur + 5_000L)) {
            assertEquals(
                "ms=$ms",
                Reads.charIndexAtPosition(text, ms),
                Reads.charIndexAtPosition(chunks, ms),
            )
        }
    }

    @Test
    fun readsWordCountZeroAllocEdgeCases() {
        assertEquals(0, Reads.wordCount(""))
        assertEquals(0, Reads.wordCount("   \t\n  --- ... "))
        assertEquals(1, Reads.wordCount("hello"))
        assertEquals(3, Reads.wordCount("  one, --- two!\n\t3rd  "))
    }

    @Test
    fun podcastsHomeRowsTopKFreshPreservesOrderAndTieBreaking() {
        val shows = listOf(PodcastShow("https://a.fm/rss", "A"))
        val episodes = (1..20).map { i ->
            PodcastEpisode(
                id = "ep-$i",
                showId = "https://a.fm/rss",
                title = "Ep $i",
                pubDate = if (i in 15..18) 500L else i.toLong() * 10L,
            )
        }
        val progress = mapOf(
            "ep-19" to EpisodeProgress("ep-19", positionMs = 10_000L, durationMs = 60_000L, lastPlayedAt = 900L),
            "ep-20" to EpisodeProgress("ep-20", positionMs = 60_000L, durationMs = 60_000L, finished = true, lastPlayedAt = 800L),
        )
        val rows = Podcasts.homeRows(shows, episodes, progress)
        val freshIds = rows.filterIsInstance<PodcastHomeRow.Fresh>().map { it.episode.id }
        assertEquals(listOf("ep-15", "ep-16", "ep-17", "ep-18", "ep-14"), freshIds)
    }

    @Test
    fun usageReaderFindRangeIndexBinarySearch() {
        val zone = ZoneId.of("UTC")
        val now = 1_750_000_000_000L
        val ranges = UsageReader.dayRanges(now, 30, zone)
        assertEquals(-1, UsageReader.findRangeIndex(ranges, ranges.first().first - 1))
        assertEquals(-1, UsageReader.findRangeIndex(ranges, ranges.last().second + 1))
        ranges.forEachIndexed { idx, (start, end) ->
            assertEquals(idx, UsageReader.findRangeIndex(ranges, start))
            assertEquals(idx, UsageReader.findRangeIndex(ranges, (start + end) / 2))
            assertEquals(idx, UsageReader.findRangeIndex(ranges, end))
        }
    }
}
