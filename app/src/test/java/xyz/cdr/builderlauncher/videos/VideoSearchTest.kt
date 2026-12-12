package xyz.cdr.builderlauncher.videos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.ui.FloatingVideoLogic
import xyz.cdr.builderlauncher.ui.Page

class VideoSearchTest {
    @Test
    fun searchBodyEscapesQuotesAndTracksUrl() {
        assertTrue(VideoSearch.searchUrl().contains("/youtubei/v1/search"))
        val body = VideoSearch.searchBody("""rust "async" guide""")
        assertTrue(body.contains("\"clientName\":\"WEB\""))
        assertTrue(body.contains("\\\"async\\\""))
    }

    @Test
    fun safeResolverBaseOnlyAllowsPublicHttpsHosts() {
        assertEquals("https://pipedapi.kavin.rocks", VideoSearch.safeResolverBase("https://pipedapi.kavin.rocks///"))
        assertEquals("https://api.example.com/piped", VideoSearch.safeResolverBase("https://api.example.com/piped/?foo=bar#baz"))
        assertEquals("", VideoSearch.safeResolverBase("http://pipedapi.kavin.rocks"))
        assertEquals("", VideoSearch.safeResolverBase("https://localhost:8443"))
        assertEquals("", VideoSearch.safeResolverBase("https://127.0.0.1"))
        assertEquals("", VideoSearch.safeResolverBase("https://192.168.1.5"))
        assertEquals("", VideoSearch.safeResolverBase("https://10.0.0.1"))
        assertEquals("", VideoSearch.safeResolverBase("https://172.16.0.4"))
        assertEquals("", VideoSearch.safeResolverBase("https://169.254.169.254"))
        assertEquals("", VideoSearch.safeResolverBase("https://user:pass@pipedapi.kavin.rocks"))
        assertEquals("", VideoSearch.safeResolverBase(""))
    }

    @Test
    fun parseSearchResultsSkipsAdsAndShortsAndParsesDuration() {
        val body = """
            {
              "contents": {
                "twoColumnSearchResultsRenderer": {
                  "primaryContents": {
                    "sectionListRenderer": {
                      "contents": [
                        {
                          "adSlotRenderer": {
                            "videoRenderer": {
                              "videoId": "aaaaaaaaaaa",
                              "title": {"simpleText": "Ad Video"}
                            }
                          }
                        },
                        {
                          "reelShelfRenderer": {
                            "items": [
                              {
                                "videoRenderer": {
                                  "videoId": "bbbbbbbbbbb",
                                  "title": {"simpleText": "Short Clip"}
                                }
                              }
                            ]
                          }
                        },
                        {
                          "itemSectionRenderer": {
                            "contents": [
                              {
                                "videoRenderer": {
                                  "videoId": "ccccccccccc",
                                  "isAd": true,
                                  "title": {"simpleText": "Inline Ad"}
                                }
                              },
                              {
                                "videoRenderer": {
                                  "videoId": "ddddddddddd",
                                  "title": {"runs": [{"text": "Sponsored Talk"}]},
                                  "badges": [{"metadataBadgeRenderer": {"label": "Sponsored"}}]
                                }
                              },
                              {
                                "videoRenderer": {
                                  "videoId": "dQw4w9WgXcQ",
                                  "title": {"runs": [{"text": "Real Talk"}]},
                                  "ownerText": {"runs": [{"text": "Channel One"}]},
                                  "lengthText": {"simpleText": "12:34"},
                                  "thumbnail": {"thumbnails": [{"url": "https://i.ytimg.com/1.jpg", "width": 360, "height": 202}]}
                                }
                              },
                              {
                                "videoRenderer": {
                                  "videoId": "dQw4w9WgXcQ",
                                  "title": {"simpleText": "Duplicate"}
                                }
                              }
                            ]
                          }
                        }
                      ]
                    }
                  }
                }
              }
            }
        """.trimIndent()

        val hits = VideoSearch.parseSearchResults(body)
        assertEquals(1, hits.size)
        val hit = hits.single()
        assertEquals("dQw4w9WgXcQ", hit.id)
        assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ", hit.url)
        assertEquals("Real Talk", hit.title)
        assertEquals("Channel One", hit.author)
        assertEquals(754_000L, hit.durationMs)
        assertEquals("https://i.ytimg.com/1.jpg", hit.thumbnailUrl)
    }

    @Test
    fun parsePipedStreamsExtractsQualitiesChaptersAndErrors() {
        assertNull(VideoSearch.parsePipedStreams("dQw4w9WgXcQ", """{"error":"Video unavailable"}"""))

        val body = """
            {
              "title": "Piped Talk",
              "uploader": "Creator",
              "uploaderUrl": "/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw",
              "duration": 300,
              "description": "Details here",
              "thumbnailUrl": "https://piped.test/thumb.jpg",
              "subtitles": [
                {"url": "https://piped.test/en.vtt", "code": "en", "name": "English", "autoGenerated": false},
                {"url": "https://piped.test/es.vtt", "code": "es", "name": "Spanish", "autoGenerated": true}
              ],
              "chapters": [
                {"title": "Part Two", "start": 120},
                {"title": "Start", "start": 0}
              ],
              "audioStreams": [
                {"url": "https://piped.test/audio.m4a", "mimeType": "audio/mp4", "bitrate": 128000}
              ],
              "videoStreams": [
                {"url": "https://piped.test/720.mp4", "mimeType": "video/mp4", "codec": "avc1", "height": 720, "bitrate": 1500000, "videoOnly": true},
                {"url": "https://piped.test/360.mp4", "mimeType": "video/mp4", "codec": "avc1", "height": 360, "bitrate": 500000, "videoOnly": false}
              ]
            }
        """.trimIndent()
        val picked = VideoSearch.parsePipedStreams("dQw4w9WgXcQ", body)
        assertTrue(picked != null)
        assertEquals("vdQw4w9WgXcQ", picked!!.id)
        assertEquals("Piped Talk", picked.title)
        assertEquals("Creator", picked.author)
        assertEquals(300_000L, picked.durationMs)
        assertEquals("https://piped.test/audio.m4a", picked.audioUrl)
        assertEquals("https://piped.test/360.mp4", picked.videoUrl)
        assertTrue(picked.muxed)
        assertEquals(listOf("720p", "360p"), picked.qualities.map { it.label })
        assertEquals(listOf("Start", "Part Two"), picked.chapters.map { it.title })
        assertEquals(120_000L, picked.chapters[1].startMs)
        assertEquals("UC_x5XG1OV2P6uZZ5FSM9Ttw", picked.channelId)
        assertEquals(2, picked.captionTracks.size)

        val liveBody = """
            {
              "title": "Live Stream",
              "uploader": "Live Channel",
              "duration": -1,
              "livestream": true,
              "hls": "https://piped.test/live/index.m3u8",
              "audioStreams": [],
              "videoStreams": []
            }
        """.trimIndent()
        val livePicked = VideoSearch.parsePipedStreams("jfKfPfyJRdk", liveBody)
        assertTrue(livePicked != null)
        assertTrue(livePicked!!.isLive)
        assertEquals(0L, livePicked.durationMs)
        assertEquals("https://piped.test/live/index.m3u8", livePicked.videoUrl)
        assertEquals("https://piped.test/live/index.m3u8", livePicked.audioUrl)
        assertEquals("https://piped.test/live/index.m3u8", livePicked.hlsUrl)
        assertTrue(livePicked.muxed)
        assertEquals("https://piped.test/en.vtt", picked.captionTracks[0].url)
        assertFalse(picked.captionTracks[0].isAuto)
        assertTrue(picked.captionTracks[1].isAuto)
    }

    @Test
    fun parsePipedSearchFiltersShortsAndNonStreams() {
        val body = """
            {
              "items": [
                {"type": "channel", "url": "/channel/abc", "title": "Skip Channel"},
                {"type": "stream", "isShort": true, "url": "/watch?v=aaaaaaaaaaa", "title": "Skip Short"},
                {"type": "stream", "isShort": false, "url": "/watch?v=dQw4w9WgXcQ", "title": "Full Video", "uploaderName": "Author", "duration": 95, "thumbnail": "https://piped.test/t.jpg"}
              ]
            }
        """.trimIndent()
        val hits = VideoSearch.parsePipedSearch(body)
        assertEquals(1, hits.size)
        assertEquals("dQw4w9WgXcQ", hits[0].id)
        assertEquals("Full Video", hits[0].title)
        assertEquals("Author", hits[0].author)
        assertEquals(95_000L, hits[0].durationMs)
        assertEquals("https://piped.test/t.jpg", hits[0].thumbnailUrl)
    }

    @Test
    fun floatingVideoLogicControlsVisibilityPipClampAndSpeeds() {
        val playingVideo = VideoPlayback(
            videoId = "vdQw4w9WgXcQ",
            title = "Talk",
            playing = true,
            audioOnly = false,
            hasPicture = true,
        )
        assertTrue(FloatingVideoLogic.shouldShowFloating(inPip = false, page = Page.Home, playback = playingVideo, dismissed = false))
        assertFalse(FloatingVideoLogic.shouldShowFloating(inPip = true, page = Page.Home, playback = playingVideo, dismissed = false))
        assertFalse(FloatingVideoLogic.shouldShowFloating(inPip = false, page = Page.VideoPlayer, playback = playingVideo, dismissed = false))
        assertFalse(FloatingVideoLogic.shouldShowFloating(inPip = false, page = Page.Home, playback = playingVideo, dismissed = true))
        assertFalse(FloatingVideoLogic.shouldShowFloating(inPip = false, page = Page.Home, playback = playingVideo.copy(audioOnly = true), dismissed = false))
        assertFalse(FloatingVideoLogic.shouldShowFloating(inPip = false, page = Page.Home, playback = playingVideo.copy(hasPicture = false), dismissed = false))

        assertTrue(FloatingVideoLogic.shouldAutoEnterPip(playingVideo))
        assertFalse(FloatingVideoLogic.shouldAutoEnterPip(playingVideo.copy(playing = false)))
        assertFalse(FloatingVideoLogic.shouldAutoEnterPip(playingVideo.copy(audioOnly = true)))
        assertFalse(FloatingVideoLogic.shouldAutoEnterPip(playingVideo.copy(hasPicture = false)))

        assertEquals(0f to 200f, FloatingVideoLogic.clampOffset(-20f, 350f, 100f, 200f))
        assertEquals(50f to 60f, FloatingVideoLogic.clampOffset(50f, 60f, 100f, 200f))
        assertEquals(0f to 0f, FloatingVideoLogic.clampOffset(10f, 10f, -5f, -5f))

        assertEquals(1.0f, FloatingVideoLogic.nextSpeed(0.8f), 0.001f)
        assertEquals(1.2f, FloatingVideoLogic.nextSpeed(1.0f), 0.001f)
        assertEquals(1.5f, FloatingVideoLogic.nextSpeed(1.2f), 0.001f)
        assertEquals(1.8f, FloatingVideoLogic.nextSpeed(1.5f), 0.001f)
        assertEquals(2.0f, FloatingVideoLogic.nextSpeed(1.8f), 0.001f)
        assertEquals(0.8f, FloatingVideoLogic.nextSpeed(2.0f), 0.001f)
        assertEquals("1×", FloatingVideoLogic.formatSpeed(1.0f))
        assertEquals("1.5×", FloatingVideoLogic.formatSpeed(1.5f))
        assertEquals("2×", FloatingVideoLogic.formatSpeed(2.0f))
    }
}
