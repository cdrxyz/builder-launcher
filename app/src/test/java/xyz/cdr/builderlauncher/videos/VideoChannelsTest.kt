package xyz.cdr.builderlauncher.videos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoChannelsTest {
    @Test
    fun extractChannelIdHandlesRawIdUrlsAndFeeds() {
        val id = "UC_x5XG1OV2P6uZZ5FSM9Ttw"
        assertEquals(id, VideoChannels.extractChannelId(id))
        assertEquals(id, VideoChannels.extractChannelId("https://www.youtube.com/channel/$id"))
        assertEquals(id, VideoChannels.extractChannelId("/channel/$id"))
        assertEquals(id, VideoChannels.extractChannelId("https://www.youtube.com/feeds/videos.xml?channel_id=$id"))
        assertEquals("", VideoChannels.extractChannelId("https://www.youtube.com/@handle"))
        assertEquals("", VideoChannels.extractChannelId("plain query"))
    }

    @Test
    fun normalizeChannelUrlSupportsHandlesIdsAndYouTubeUrls() {
        val id = "UC_x5XG1OV2P6uZZ5FSM9Ttw"
        assertEquals("https://www.youtube.com/channel/$id", VideoChannels.normalizeChannelUrl(id))
        assertEquals("https://www.youtube.com/@veritasium", VideoChannels.normalizeChannelUrl("@veritasium"))
        assertEquals("https://www.youtube.com/@veritasium", VideoChannels.normalizeChannelUrl("youtube.com/@veritasium"))
        assertEquals("https://www.youtube.com/c/SomeCreator", VideoChannels.normalizeChannelUrl("https://m.youtube.com/c/SomeCreator"))
        assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ", VideoChannels.normalizeChannelUrl("https://youtu.be/dQw4w9WgXcQ"))
        assertEquals("", VideoChannels.normalizeChannelUrl("https://example.com/@veritasium"))
        assertEquals("", VideoChannels.normalizeChannelUrl("   "))
    }

    @Test
    fun looksLikeChannelInputDistinguishesChannelsFromSearchAndVideos() {
        assertTrue(VideoChannels.looksLikeChannelInput("UC_x5XG1OV2P6uZZ5FSM9Ttw"))
        assertTrue(VideoChannels.looksLikeChannelInput("@veritasium"))
        assertTrue(VideoChannels.looksLikeChannelInput("https://www.youtube.com/@veritasium"))
        assertTrue(VideoChannels.looksLikeChannelInput("https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw"))
        assertTrue(VideoChannels.looksLikeChannelInput("https://www.youtube.com/c/Builder"))
        assertTrue(VideoChannels.looksLikeChannelInput("https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw"))

        assertFalse(VideoChannels.looksLikeChannelInput("rust async tutorial"))
        assertFalse(VideoChannels.looksLikeChannelInput("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))
        assertFalse(VideoChannels.looksLikeChannelInput("https://example.com/@notyoutube"))
    }

    @Test
    fun extractChannelIdFromHtmlFindsCanonicalAndJsonIds() {
        val id = "UC_x5XG1OV2P6uZZ5FSM9Ttw"
        assertEquals(id, VideoChannels.extractChannelIdFromHtml("""{"externalId":"$id"}"""))
        assertEquals(id, VideoChannels.extractChannelIdFromHtml("""{"channelId":"$id"}"""))
        assertEquals(
            id,
            VideoChannels.extractChannelIdFromHtml("""<link rel="canonical" href="https://www.youtube.com/channel/$id">"""),
        )
        assertEquals("", VideoChannels.extractChannelIdFromHtml("<html>no channel here</html>"))
    }

    @Test
    fun downloadsHelpersNormalizeKeysAndPickBestMuxedMp4() {
        assertEquals("dQw4w9WgXcQ", VideoDownloads.storageKey("dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", VideoDownloads.storageKey("vdQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", VideoDownloads.storageKey("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))

        val picked = PickedVideo(
            id = "vdQw4w9WgXcQ",
            title = "Demo",
            author = "Author",
            durationMs = 60_000L,
            audioUrl = "https://example.test/audio.m4a",
            videoUrl = "https://example.test/360.mp4",
            muxed = true,
            qualities = listOf(
                VideoQuality("1080p", 1080, "https://example.test/1080.mp4", "https://example.test/audio.m4a", muxed = false, videoType = "video/mp4"),
                VideoQuality("720p", 720, "https://example.test/720-muxed.mp4", "https://example.test/720-muxed.mp4", muxed = true, videoType = "video/mp4"),
                VideoQuality("360p", 360, "https://example.test/360-muxed.mp4", "https://example.test/360-muxed.mp4", muxed = true, videoType = "video/mp4"),
            ),
        )
        assertEquals("https://example.test/720-muxed.mp4", VideoDownloads.bestDownloadUrl(picked))
    }
}
