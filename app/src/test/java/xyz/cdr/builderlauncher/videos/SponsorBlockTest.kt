package xyz.cdr.builderlauncher.videos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SponsorBlockTest {
    @Test
    fun segmentsUrlValidatesYoutubeIdAndIncludesCategories() {
        val url = SponsorBlock.segmentsUrl("dQw4w9WgXcQ")
        assertTrue(url.startsWith("https://sponsor.ajay.app/api/skipSegments?videoID=dQw4w9WgXcQ&categories="))
        assertTrue(url.contains("sponsor"))
        assertTrue(url.contains("selfpromo"))
        assertTrue(url.contains("intro"))
        assertTrue(url.contains("outro"))
        assertEquals("", SponsorBlock.segmentsUrl("not-valid"))
        assertEquals("", SponsorBlock.segmentsUrl(""))
    }

    @Test
    fun parseSegmentsParsesSortsAndFiltersMalformedEntries() {
        val raw = """
            [
              {"segment": [120.5, 145.0], "category": "outro"},
              {"segment": [10.0, 25.25], "category": "sponsor"},
              {"segment": [50.0, 40.0], "category": "sponsor"},
              {"segment": [-2.0, 5.0], "category": "intro"},
              {"segment": [30.0], "category": "selfpromo"},
              {"segment": [0.0, 6.0], "category": "intro"}
            ]
        """.trimIndent()

        val segments = SponsorBlock.parseSegments(raw)
        assertEquals(3, segments.size)
        assertEquals(SkipSegment(0L, 6_000L, "intro"), segments[0])
        assertEquals(SkipSegment(10_000L, 25_250L, "sponsor"), segments[1])
        assertEquals(SkipSegment(120_500L, 145_000L, "outro"), segments[2])

        assertTrue(SponsorBlock.parseSegments("").isEmpty())
        assertTrue(SponsorBlock.parseSegments("not json").isEmpty())
        assertTrue(SponsorBlock.parseSegments("{}").isEmpty())
    }

    @Test
    fun segmentToSkipGuardsAlreadySkippedIndicesAndEndMargin() {
        val segments = listOf(
            SkipSegment(10_000L, 25_000L, "sponsor"),
            SkipSegment(60_000L, 70_000L, "selfpromo"),
        )
        assertNull(SponsorBlock.segmentToSkip(segments, 9_999L, emptySet()))
        assertEquals(0 to segments[0], SponsorBlock.segmentToSkip(segments, 10_000L, emptySet()))
        assertEquals(0 to segments[0], SponsorBlock.segmentToSkip(segments, 24_000L, emptySet()))
        // Within 250ms of segment end should not micro-skip
        assertNull(SponsorBlock.segmentToSkip(segments, 24_800L, emptySet()))
        // Once skipped, manually scrubbing back into index 0 must NOT re-skip
        assertNull(SponsorBlock.segmentToSkip(segments, 15_000L, setOf(0)))
        // Subsequent unskipped segment still triggers
        assertEquals(1 to segments[1], SponsorBlock.segmentToSkip(segments, 61_000L, setOf(0)))
    }

    @Test
    fun labelForReturnsReadableCategoryLabels() {
        assertEquals("Skipped sponsor", SponsorBlock.labelFor("sponsor"))
        assertEquals("Skipped self-promo", SponsorBlock.labelFor("selfpromo"))
        assertEquals("Skipped reminder", SponsorBlock.labelFor("interaction"))
        assertEquals("Skipped intro", SponsorBlock.labelFor("intro"))
        assertEquals("Skipped outro", SponsorBlock.labelFor("outro"))
        assertEquals("Skipped filler", SponsorBlock.labelFor("filler"))
    }
}
