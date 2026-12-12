package xyz.cdr.builderlauncher.videos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VideosTest {
    @Test
    fun aYoutubeLinkBecomesAnId() {
        assertEquals("dQw4w9WgXcQ", Videos.youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", Videos.youtubeId("https://youtu.be/dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ", Videos.youtubeId("https://www.youtube.com/shorts/dQw4w9WgXcQ"))
        assertEquals("jfKfPfyJRdk", Videos.youtubeId("https://www.youtube.com/live/jfKfPfyJRdk?si=abc"))
        assertEquals("", Videos.youtubeId("not a video"))
    }

    @Test
    fun pickExtractsLiveHlsAndDashManifestsWithoutProgressiveFormats() {
        val hlsBody = """
            {
              "playabilityStatus": {"status": "OK"},
              "videoDetails": {
                "videoId": "jfKfPfyJRdk",
                "channelId": "UCSJ4gkVC6NrvII8umztf0Ow",
                "title": "lofi hip hop radio",
                "author": "Lofi Girl",
                "lengthSeconds": "0",
                "isLive": true,
                "isLiveContent": true
              },
              "streamingData": {
                "hlsManifestUrl": "https://manifest.googlevideo.com/api/manifest/hls_variant/expire/123/file/index.m3u8"
              }
            }
        """.trimIndent()
        val picked = Videos.pick(hlsBody, Videos.IOS_UA)
        assertTrue(picked != null)
        assertEquals("vjfKfPfyJRdk", picked!!.id)
        assertTrue(picked.isLive)
        assertEquals(0L, picked.durationMs)
        assertTrue(picked.muxed)
        assertEquals(Videos.IOS_UA, picked.userAgent)
        assertTrue(Videos.isHlsUrl(picked.videoUrl))
        assertEquals(picked.videoUrl, picked.audioUrl)
        assertEquals(picked.videoUrl, picked.hlsUrl)
        assertTrue(picked.qualities.isEmpty())
        assertEquals("", VideoDownloads.bestDownloadUrl(picked))
        // PoToken must not be appended as query string onto manifest.googlevideo.com HLS URLs
        val proved = VideoProofs.apply(picked, "tok")
        assertEquals(picked.videoUrl, proved.videoUrl)

        val dashBody = """
            {
              "playabilityStatus": {"status": "OK"},
              "videoDetails": {
                "videoId": "jfKfPfyJRdk",
                "title": "Live News",
                "author": "News",
                "lengthSeconds": "0",
                "isLiveContent": true
              },
              "streamingData": {
                "dashManifestUrl": "https://manifest.googlevideo.com/api/manifest/dash/expire/123"
              }
            }
        """.trimIndent()
        val pickedDash = Videos.pick(dashBody)
        assertTrue(pickedDash != null)
        assertTrue(pickedDash!!.isLive)
        assertTrue(Videos.isDashUrl(pickedDash.videoUrl))
        assertEquals(pickedDash.videoUrl, pickedDash.dashUrl)
        assertEquals("", VideoDownloads.bestDownloadUrl(pickedDash))
    }

    @Test
    fun aPlayerResponseKeepsAudioSeparateFromThePicture() {
        val picked = Videos.pick(
            """
            {"playabilityStatus":{"status":"OK"},
             "videoDetails":{"videoId":"dQw4w9WgXcQ","title":"Song","author":"Artist","lengthSeconds":"213"},
             "streamingData":{"formats":[{"mimeType":"video/mp4; codecs=\"avc1, mp4a.40.2\"","bitrate":400000,"url":"https://example.test/muxed"}],
             "adaptiveFormats":[
               {"mimeType":"audio/webm; codecs=\"opus\"","bitrate":160000,"url":"https://example.test/opus"},
               {"mimeType":"audio/mp4; codecs=\"mp4a.40.2\"","bitrate":128000,"url":"https://example.test/audio"},
               {"mimeType":"video/mp4; codecs=\"avc1\"","bitrate":1000000,"url":"https://example.test/720"}
             ]}}
            """.trimIndent(),
        )
        assertEquals("https://example.test/audio", picked?.audioUrl)
        assertEquals("https://example.test/muxed", picked?.videoUrl)
        assertTrue(picked?.muxed == true)
        assertEquals(213000L, picked?.durationMs)
        assertEquals(null, Videos.pick("""{"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in"}}"""))
        val attempts = Videos.playerAttempts("dQw4w9WgXcQ")
        assertEquals(4, attempts.size)
        assertEquals(Videos.ANDROID_VR_UA, attempts[0].first)
        assertTrue(attempts[0].second.contains("\"clientName\":\"ANDROID_VR\""))
        assertTrue(attempts[0].second.contains("\"androidSdkVersion\":32"))
        assertEquals(Videos.PLAYER_UA, attempts[1].first)
        assertTrue(attempts[1].second.contains("\"clientName\":\"ANDROID\""))
        assertEquals(Videos.IOS_UA, attempts[2].first)
        assertTrue(attempts[2].second.contains("\"clientName\":\"IOS\""))
        assertEquals(Videos.TV_EMBEDDED_UA, attempts[3].first)
        assertTrue(attempts[3].second.contains("\"clientName\":\"TVHTML5_SIMPLY_EMBEDDED_PLAYER\""))
        assertTrue(attempts[3].second.contains("\"embedUrl\":\"https://www.youtube.com/\""))
    }

    @Test
    fun pickExtractsQualitiesChaptersDescriptionAndThumbnail() {
        val body = """
            {
              "playabilityStatus": {"status": "OK"},
              "videoDetails": {
                "videoId": "dQw4w9WgXcQ",
                "channelId": "UC_x5XG1OV2P6uZZ5FSM9Ttw",
                "title": "Deep Dive",
                "author": "Builder",
                "lengthSeconds": "600",
                "shortDescription": "Intro paragraph\n0:00 Intro\n1:30 - Architecture\nMain Demo (5:00)\n12:00 Beyond Duration",
                "thumbnail": {
                  "thumbnails": [
                    {"url": "https://i.ytimg.com/small.jpg", "width": 168, "height": 94},
                    {"url": "https://i.ytimg.com/max.jpg", "width": 1280, "height": 720}
                  ]
                }
              },
              "captions": {
                "playerCaptionsTracklistRenderer": {
                  "captionTracks": [
                    {"baseUrl": "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en", "languageCode": "en", "name": {"simpleText": "English"}},
                    {"baseUrl": "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&kind=asr", "languageCode": "en", "kind": "asr", "name": {"runs": [{"text": "English (auto-generated)"}]}}
                  ]
                }
              },
              "streamingData": {
                "formats": [
                  {"mimeType": "video/mp4; codecs=\"avc1.42001E, mp4a.40.2\"", "height": 360, "bitrate": 400000, "url": "https://example.test/360-muxed"}
                ],
                "adaptiveFormats": [
                  {"mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 128000, "url": "https://example.test/audio"},
                  {"mimeType": "video/mp4; codecs=\"av01.0.08M.08\"", "height": 1080, "bitrate": 3500000, "url": "https://example.test/1080-av1"},
                  {"mimeType": "video/mp4; codecs=\"avc1.640028\"", "height": 1080, "bitrate": 2400000, "url": "https://example.test/1080-h264"},
                  {"mimeType": "video/webm; codecs=\"vp9\"", "height": 720, "bitrate": 1800000, "url": "https://example.test/720-vp9"},
                  {"mimeType": "video/mp4; codecs=\"avc1.4d401f\"", "height": 720, "bitrate": 1400000, "url": "https://example.test/720-h264"},
                  {"mimeType": "video/mp4; codecs=\"avc1.42001E\"", "height": 360, "bitrate": 500000, "url": "https://example.test/360-adaptive"}
                ]
              }
            }
        """.trimIndent()
        val picked = Videos.pick(body)
        assertTrue(picked != null)
        assertEquals("https://i.ytimg.com/max.jpg", picked!!.thumbnailUrl)
        assertTrue(picked.description.contains("Intro paragraph"))
        assertEquals(listOf("1080p", "720p", "360p"), picked.qualities.map { it.label })
        assertEquals("https://example.test/1080-h264", picked.qualities[0].videoUrl)
        assertEquals("https://example.test/audio", picked.qualities[0].audioUrl)
        assertFalse(picked.qualities[0].muxed)
        assertEquals("https://example.test/720-h264", picked.qualities[1].videoUrl)
        assertEquals("https://example.test/360-muxed", picked.qualities[2].videoUrl)
        assertTrue(picked.qualities[2].muxed)
        assertEquals(3, picked.chapters.size)
        assertEquals(VideoChapter("Intro", 0L), picked.chapters[0])
        assertEquals(VideoChapter("Architecture", 90_000L), picked.chapters[1])
        assertEquals(VideoChapter("Main Demo", 300_000L), picked.chapters[2])
        assertEquals("UC_x5XG1OV2P6uZZ5FSM9Ttw", picked.channelId)
        assertEquals(2, picked.captionTracks.size)
        assertEquals("en", picked.captionTracks[0].languageCode)
        assertEquals("English", picked.captionTracks[0].name)
        assertFalse(picked.captionTracks[0].isAuto)
        assertTrue(picked.captionTracks[1].isAuto)

        val proved = VideoProofs.apply(picked, "tok")
        assertTrue(proved.qualities[0].videoUrl.endsWith("?pot=tok"))
        assertTrue(proved.qualities[0].audioUrl.endsWith("?pot=tok"))
    }

    @Test
    fun formatTimeAndResumePositionHandleBoundaries() {
        assertEquals("0:00", Videos.formatTime(0L))
        assertEquals("1:05", Videos.formatTime(65_000L))
        assertEquals("1:02:03", Videos.formatTime(3_723_000L))
        assertEquals(42_000L, Videos.resumePositionMs(42_000L, 120_000L))
        assertEquals(0L, Videos.resumePositionMs(118_000L, 120_000L))
        assertEquals(0L, Videos.resumePositionMs(-5L, 120_000L))
    }

    @Test
    fun aProofRequestCarriesTheTokenAndNotASignIn() {
        val page = """
            "visitorData":"Cgtabc","INNERTUBE_CLIENT_VERSION":"2.1"
            \x22bgChallenge\x22:\x7b\x22interpreterUrl\x22:\x7b\x22privateDoNotAccessOrElseTrustedResourceUrlWrappedValue\x22:\x22\/\/www.google.com\/js\/th\/abc.js\x22\x7d,\x22program\x22:\x22prog\x22,\x22globalName\x22:\x22trayride\x22
        """.trimIndent()
        val challenge = VideoProofs.parse(page)
        assertEquals("Cgtabc", challenge?.visitorData)
        assertEquals("2.1", challenge?.clientVersion)
        assertEquals("https://www.google.com/js/th/abc.js", challenge?.interpreterUrl)
        assertEquals("prog", challenge?.program)
        assertEquals("trayride", challenge?.globalName)
        val proof = VideoProof("Cgtabc", "2.1", "player", "stream")
        val body = VideoProofs.webPlayerBody("dQw4w9WgXcQ", proof)
        assertTrue(body.contains("\"poToken\":\"player\""))
        assertTrue(body.contains("visitorData"))
        assertFalse(body.contains("sign in"))
        assertEquals(
            "https://rr.googlevideo.com/videoplayback?id=1&pot=stream",
            VideoProofs.withStreamProof("https://rr.googlevideo.com/videoplayback?id=1", "stream"),
        )
    }

    @Test
    fun savingAVideoReplacesTheSameId() {
        val first = Videos.add(emptyList(), SavedVideo("vdQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "Old"), 1)
        val next = Videos.add(first, SavedVideo("vdQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "New"), 2)
        assertEquals(1, next.size)
        assertEquals("New", next.single().title)
        val merged = Videos.mergeBackup(
            VideoBackup(videos = listOf(next.single()), deletedIds = listOf("gone")),
            VideoBackup(deletedIds = listOf("vdQw4w9WgXcQ")),
            restoredIds = setOf("vdQw4w9WgXcQ"),
        )
        assertFalse(merged.videos.isEmpty())
        assertFalse(merged.deletedIds.contains("vdQw4w9WgXcQ"))
    }

    @Test
    fun mergingVideoProgressPicksNewerPlayTieBreaksPositionAndDropsDeleted() {
        val keep = SavedVideo("vKeep", "https://www.youtube.com/watch?v=aaaaaaaaaaa", "Keep", addedAt = 50L)
        val tie = SavedVideo("vTie", "https://www.youtube.com/watch?v=bbbbbbbbbbb", "Tie", addedAt = 50L)
        val drop = SavedVideo("vDrop", "https://www.youtube.com/watch?v=ccccccccccc", "Drop", addedAt = 50L)
        val readd = SavedVideo("vReadd", "https://www.youtube.com/watch?v=ddddddddddd", "Readd", addedAt = 250L)

        val a = VideoBackup(
            videos = listOf(keep, tie, readd),
            progress = listOf(
                VideoProgress("vKeep", positionMs = 45_000L, durationMs = 120_000L, lastPlayedAt = 280L),
                VideoProgress("vTie", positionMs = 15_000L, durationMs = 60_000L, lastPlayedAt = 200L),
                VideoProgress("vReadd", positionMs = 8_000L, durationMs = 90_000L, lastPlayedAt = 260L),
            ),
            deletedIds = listOf("vDrop"),
            deletedAt = mapOf("vDrop" to 200L),
        )
        val b = VideoBackup(
            videos = listOf(keep, tie, drop),
            progress = listOf(
                VideoProgress("vKeep", positionMs = 12_000L, durationMs = 120_000L, lastPlayedAt = 150L),
                VideoProgress("vTie", positionMs = 30_000L, durationMs = 60_000L, lastPlayedAt = 200L),
                VideoProgress("vDrop", positionMs = 25_000L, durationMs = 60_000L, lastPlayedAt = 190L),
                VideoProgress("vReadd", positionMs = 2_000L, durationMs = 90_000L, lastPlayedAt = 90L),
            ),
            deletedIds = listOf("vReadd"),
            deletedAt = mapOf("vReadd" to 100L),
        )

        val merged = Videos.mergeBackup(a, b)
        val byId = merged.progress.associateBy { it.videoId }
        assertEquals(setOf("vKeep", "vTie", "vReadd"), byId.keys)
        assertEquals(45_000L, byId["vKeep"]?.positionMs)
        assertEquals(30_000L, byId["vTie"]?.positionMs)
        assertEquals(8_000L, byId["vReadd"]?.positionMs)

        // Equal lastPlayedAt and equal positionMs keeps `a` (e.g. a's durationMs).
        val tieSamePos = Videos.mergeBackup(
            VideoBackup(
                videos = listOf(keep),
                progress = listOf(VideoProgress("vKeep", positionMs = 10_000L, durationMs = 60_000L, lastPlayedAt = 100L)),
            ),
            VideoBackup(
                videos = listOf(keep),
                progress = listOf(VideoProgress("vKeep", positionMs = 10_000L, durationMs = 90_000L, lastPlayedAt = 100L)),
            ),
        )
        assertEquals(60_000L, tieSamePos.progress.single().durationMs)
    }

    @Test
    fun channelFeedUrlAndAtomParserExtractChannelAndVideos() {
        assertEquals(
            "https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw",
            Videos.channelFeedUrl("UC_x5XG1OV2P6uZZ5FSM9Ttw"),
        )
        assertEquals("", Videos.channelFeedUrl("   "))

        val xml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
              <yt:channelId>UC_x5XG1OV2P6uZZ5FSM9Ttw</yt:channelId>
              <title>Cedar &amp; Oak</title>
              <entry>
                <id>yt:video:dQw4w9WgXcQ</id>
                <yt:videoId>dQw4w9WgXcQ</yt:videoId>
                <title>Joinery &quot;Basics&quot; &amp; More &#39;26</title>
                <link rel="alternate" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"/>
                <author><name>Cedar &amp; Oak</name></author>
                <published>2026-01-15T12:00:00+00:00</published>
                <media:group>
                  <media:thumbnail url="https://i4.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" width="480" height="360"/>
                </media:group>
              </entry>
            </feed>
        """.trimIndent()
        val feed = Videos.parseYouTubeChannelFeed(xml)
        assertEquals("UC_x5XG1OV2P6uZZ5FSM9Ttw", feed.channelId)
        assertEquals("Cedar & Oak", feed.title)
        assertEquals("https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw", feed.feedUrl)
        assertEquals(1, feed.videos.size)
        val first = feed.videos.single()
        assertEquals("dQw4w9WgXcQ", first.id)
        assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ", first.url)
        assertEquals("Joinery \"Basics\" & More '26", first.title)
        assertEquals("Cedar & Oak", first.author)
        assertEquals(1768478400000L, first.publishedAt)
        assertEquals("https://i4.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", first.thumbnailUrl)
    }

    @Test
    fun mergingChannelsDeduplicatesTombstonesRevivesAndSorts() {
        val chA = SavedChannel("UC_A", "Alpha", Videos.channelFeedUrl("UC_A"), subscribedAt = 200L, lastCheckedAt = 210L)
        val chBOld = SavedChannel("UC_B", "Beta Old", Videos.channelFeedUrl("UC_B"), subscribedAt = 150L, lastCheckedAt = 310L)
        val chBNew = SavedChannel("UC_B", "Beta New", Videos.channelFeedUrl("UC_B"), subscribedAt = 200L, lastCheckedAt = 250L)
        val chGone = SavedChannel("UC_GONE", "Gone", Videos.channelFeedUrl("UC_GONE"), subscribedAt = 100L)
        val chRevive = SavedChannel("UC_REVIVE", "Revived", Videos.channelFeedUrl("UC_REVIVE"), subscribedAt = 350L, lastCheckedAt = 360L)

        val a = VideoBackup(
            channels = listOf(chBNew, chA, chRevive),
            deletedChannelIds = listOf("UC_GONE"),
            deletedChannelsAt = mapOf("UC_GONE" to 200L),
        )
        val b = VideoBackup(
            channels = listOf(chBOld, chGone),
            deletedChannelIds = listOf("UC_REVIVE", "UC_Z"),
            deletedChannelsAt = mapOf("UC_REVIVE" to 250L, "UC_Z" to 260L),
        )

        val merged = Videos.mergeBackup(a, b)
        assertEquals(listOf("UC_REVIVE", "UC_A", "UC_B"), merged.channels.map { it.channelId })
        val mergedB = merged.channels.first { it.channelId == "UC_B" }
        assertEquals("Beta New", mergedB.title)
        assertEquals(310L, mergedB.lastCheckedAt)
        assertEquals(listOf("UC_GONE", "UC_Z"), merged.deletedChannelIds)
        assertFalse(merged.deletedChannelsAt.containsKey("UC_REVIVE"))
    }
}
