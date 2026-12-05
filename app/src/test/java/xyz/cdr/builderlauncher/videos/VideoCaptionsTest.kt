package xyz.cdr.builderlauncher.videos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VideoCaptionsTest {
    @Test
    fun parsesWebVttWithMetadataTagsAndEntities() {
        val vtt = """
            WEBVTT
            Kind: captions
            Language: en

            NOTE This is a comment block

            1
            00:00:01.000 --> 00:00:03.500 align:start position:0%
            <c>Hello &amp; welcome</c>
            to <i>Builder</i>

            00:05.250 --> 00:08.000
            Second &quot;cue&quot;
        """.trimIndent()

        val cues = VideoCaptions.parse(vtt)
        assertEquals(2, cues.size)
        assertEquals(CaptionCue(1_000L, 3_500L, "Hello & welcome\nto Builder"), cues[0])
        assertEquals(CaptionCue(5_250L, 8_000L, "Second \"cue\""), cues[1])
    }

    @Test
    fun parsesYouTubeSrv1TimedTextXml() {
        val xml = """
            <?xml version="1.0" encoding="utf-8" ?>
            <transcript>
              <text start="1.2" dur="2.5">First &amp;amp; line</text>
              <text start="4.0">Missing duration</text>
              <text start="10.0" dur="1.5">Final &#39;line&#39;</text>
            </transcript>
        """.trimIndent()

        val cues = VideoCaptions.parse(xml)
        assertEquals(3, cues.size)
        assertEquals(1_200L, cues[0].startMs)
        assertEquals(3_700L, cues[0].endMs)
        assertEquals("First &amp; line", cues[0].text)
        assertEquals(4_000L, cues[1].startMs)
        assertEquals(8_000L, cues[1].endMs)
        assertEquals("Missing duration", cues[1].text)
        assertEquals(10_000L, cues[2].startMs)
        assertEquals(11_500L, cues[2].endMs)
        assertEquals("Final 'line'", cues[2].text)
    }

    @Test
    fun parsesYouTubeSrv3ParagraphXml() {
        val xml = """
            <timedtext format="3">
              <body>
                <p t="2000" d="1500"><s>Hello </s><s>world</s></p>
                <p t="5000">Trailing cue</p>
              </body>
            </timedtext>
        """.trimIndent()

        val cues = VideoCaptions.parse(xml)
        assertEquals(2, cues.size)
        assertEquals(CaptionCue(2_000L, 3_500L, "Hello world"), cues[0])
        assertEquals(CaptionCue(5_000L, 7_000L, "Trailing cue"), cues[1])
    }

    @Test
    fun activeCueTextHandlesBoundariesGapsAndOverlaps() {
        val cues = listOf(
            CaptionCue(1_000L, 3_000L, "One"),
            CaptionCue(5_000L, 10_000L, "Long"),
            CaptionCue(6_000L, 8_000L, "Short"),
        )
        assertEquals("", VideoCaptions.activeCueText(emptyList(), 1_000L))
        assertEquals("", VideoCaptions.activeCueText(cues, -100L))
        assertEquals("", VideoCaptions.activeCueText(cues, 999L))
        assertEquals("One", VideoCaptions.activeCueText(cues, 1_000L))
        assertEquals("One", VideoCaptions.activeCueText(cues, 2_999L))
        assertEquals("", VideoCaptions.activeCueText(cues, 3_000L))
        assertEquals("", VideoCaptions.activeCueText(cues, 4_000L))
        assertEquals("Long", VideoCaptions.activeCueText(cues, 5_500L))
        assertEquals("Long\nShort", VideoCaptions.activeCueText(cues, 6_500L))
        assertEquals("Long", VideoCaptions.activeCueText(cues, 8_500L))
        assertEquals("", VideoCaptions.activeCueText(cues, 10_000L))
    }

    @Test
    fun pickDefaultTrackPrefersManualEnglishOverAutoAndOtherLanguages() {
        val fr = CaptionTrack("fr", "French", "https://example.test/fr", isAuto = false)
        val enAuto = CaptionTrack("en", "English (auto)", "https://example.test/en-auto", isAuto = true)
        val enManual = CaptionTrack("en-US", "English", "https://example.test/en", isAuto = false)

        assertNull(VideoCaptions.pickDefaultTrack(emptyList()))
        assertEquals(enManual, VideoCaptions.pickDefaultTrack(listOf(fr, enAuto, enManual)))
        assertEquals(enAuto, VideoCaptions.pickDefaultTrack(listOf(fr, enAuto)))
        assertEquals(fr, VideoCaptions.pickDefaultTrack(listOf(fr)))
    }
}
