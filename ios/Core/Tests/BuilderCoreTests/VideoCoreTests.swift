import Foundation
import XCTest
@testable import BuilderCore

final class VideoCoreTests: XCTestCase {
    func testYouTubeIdsAndChannelUrls() {
        XCTAssertEqual(VideoCore.youtubeId("dQw4w9WgXcQ"), "dQw4w9WgXcQ")
        XCTAssertEqual(VideoCore.youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42"), "dQw4w9WgXcQ")
        XCTAssertEqual(VideoCore.youtubeId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ")
        XCTAssertEqual(VideoCore.youtubeId("https://m.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ")
        XCTAssertEqual(VideoCore.savedVideoId("https://youtu.be/dQw4w9WgXcQ"), "vdQw4w9WgXcQ")
        XCTAssertEqual(VideoCore.savedVideoId("not a video"), "")
        XCTAssertEqual(VideoCore.canonicalVideoUrl("dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ")

        XCTAssertEqual(
            VideoCore.channelFeedUrl("UC_x5XG1OV2P6uZZ5FSM9Ttw"),
            "https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw"
        )
        XCTAssertEqual(VideoCore.extractChannelId("https://www.youtube.com/channel/UCchan1234567890"), "UCchan1234567890")
        XCTAssertTrue(VideoCore.looksLikeChannelUrl("https://youtube.com/@cedarworkshop"))
        XCTAssertTrue(VideoCore.looksLikeChannelUrl("UCchan1234567890"))
        XCTAssertFalse(VideoCore.looksLikeChannelUrl("https://example.com/watch"))

        XCTAssertEqual(VideoCore.formatDurationClock(90_000), "1:30")
        XCTAssertEqual(VideoCore.formatDurationClock(3_661_000), "1:01:01")
    }

    func testInnerTubeRequestsPlayerAndSearch() throws {
        let attempts = VideoCore.innerTubePlayerAttempts(videoId: "dQw4w9WgXcQ")
        XCTAssertEqual(attempts.map(\.client), ["ANDROID_VR", "ANDROID", "IOS", "TV_EMBEDDED"])
        XCTAssertTrue(attempts[0].url.absoluteString.contains("/youtubei/v1/player"))

        let searchReq = VideoCore.innerTubeSearchRequest(query: "woodworking")
        XCTAssertTrue(searchReq.url.absoluteString.contains("/youtubei/v1/search"))
        let searchBody = try JsonValue.parse(searchReq.body)
        XCTAssertEqual(searchBody["query"]?.stringValue, "woodworking")

        let playerJson = Data("""
        {
          "playabilityStatus": {"status": "OK"},
          "videoDetails": {
            "videoId": "dQw4w9WgXcQ",
            "title": "Shop Tour",
            "author": "Cedar Workshop",
            "channelId": "UCinner123",
            "lengthSeconds": "300",
            "shortDescription": "0:00 Intro\\n1:30 Workbench\\n4:59 Outro"
          },
          "streamingData": {
            "formats": [
              {"url": "https://cdn.example/360.mp4", "mimeType": "video/mp4; codecs=\\"avc1, mp4a\\"", "height": 360, "bitrate": 500000}
            ],
            "adaptiveFormats": [
              {"url": "https://cdn.example/1080.mp4", "mimeType": "video/mp4; codecs=\\"avc1.640028\\"", "height": 1080, "bitrate": 3000000},
              {"url": "https://cdn.example/audio.m4a", "mimeType": "audio/mp4; codecs=\\"mp4a.40.2\\"", "bitrate": 128000}
            ]
          },
          "captions": {
            "playerCaptionsTracklistRenderer": {
              "captionTracks": [
                {"baseUrl": "https://www.youtube.com/api/timedtext?v=1", "languageCode": "en", "name": {"simpleText": "English"}, "kind": "asr"}
              ]
            }
          }
        }
        """.utf8)
        let resolved = VideoCore.parseInnerTubePlayer(playerJson)
        XCTAssertTrue(resolved.ok)
        XCTAssertEqual(resolved.id, "dQw4w9WgXcQ")
        XCTAssertEqual(resolved.channelId, "UCinner123")
        XCTAssertEqual(resolved.qualities.map(\.height), [1080, 360])
        XCTAssertEqual(resolved.videoUrl, "https://cdn.example/1080.mp4")
        XCTAssertEqual(resolved.audioUrl, "https://cdn.example/audio.m4a")
        XCTAssertEqual(resolved.chapters.count, 3)
        XCTAssertEqual(resolved.chapters[1], VideoChapter(title: "Workbench", startMs: 90_000))
        XCTAssertEqual(resolved.captionTracks.count, 1)
        XCTAssertTrue(resolved.captionTracks[0].isAuto)

        let searchJson = Data("""
        {
          "contents": [
            {"videoRenderer": {"videoId": "dQw4w9WgXcQ", "title": {"runs": [{"text": "Joinery Basics"}]}, "ownerText": {"simpleText": "Shop"}, "lengthText": {"simpleText": "10:05"}}},
            {"videoRenderer": {"videoId": "abcdefghijk", "isAd": true, "title": {"simpleText": "Sponsored"}}}
          ]
        }
        """.utf8)
        let hits = VideoCore.parseInnerTubeSearch(searchJson)
        XCTAssertEqual(hits.count, 1)
        XCTAssertEqual(hits[0].id, "dQw4w9WgXcQ")
        XCTAssertEqual(hits[0].durationMs, 605_000)
    }

    func testPipedStreamsAndSearch() {
        let pipedStreams = Data("""
        {
          "title": "Piped Talk",
          "uploader": "Speaker",
          "uploaderUrl": "/channel/UCpiped123",
          "duration": 120,
          "audioStreams": [{"url": "/audio.m4a", "mimeType": "audio/mp4", "bitrate": 128000}],
          "videoStreams": [{"url": "/720.mp4", "mimeType": "video/mp4", "codec": "avc1", "height": 720, "bitrate": 1500000, "videoOnly": false}]
        }
        """.utf8)
        let res = VideoCore.parsePipedStreams(pipedStreams, id: "dQw4w9WgXcQ", resolverOrigin: "https://piped.example")
        XCTAssertTrue(res.ok)
        XCTAssertEqual(res.channelId, "UCpiped123")
        XCTAssertEqual(res.videoUrl, "https://piped.example/720.mp4")
        XCTAssertTrue(res.muxed)

        let pipedSearch = Data("""
        {"items": [
          {"type": "stream", "url": "/watch?v=dQw4w9WgXcQ", "title": "Result 1", "uploaderName": "Author", "duration": 65},
          {"type": "stream", "isShort": true, "url": "/watch?v=abcdefghijk", "title": "Short"}
        ]}
        """.utf8)
        let hits = VideoCore.parsePipedSearch(pipedSearch)
        XCTAssertEqual(hits.count, 1)
        XCTAssertEqual(hits[0].id, "dQw4w9WgXcQ")
        XCTAssertEqual(hits[0].durationMs, 65_000)
    }

    func testCaptionsWebVttXmlAndActiveCue() {
        let vtt = "\u{FEFF}WEBVTT\n\nNOTE comment\n\n1\n00:01.000 --> 00:03.500 align:start\n<c>Hello</c> &amp; <i>welcome</i>\n\n00:00:04.000 --> 00:00:06.250\nLine one\nLine two &#39;ok&#39;\n"
        let cues = VideoCaptions.parseWebVtt(vtt)
        XCTAssertEqual(cues.count, 2)
        XCTAssertEqual(cues[0], CaptionCue(startMs: 1000, endMs: 3500, text: "Hello & welcome"))
        XCTAssertEqual(cues[1], CaptionCue(startMs: 4000, endMs: 6250, text: "Line one\nLine two 'ok'"))
        XCTAssertEqual(VideoCaptions.activeCaption(in: cues, atMs: 999), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: cues, atMs: 1000), "Hello & welcome")
        XCTAssertEqual(VideoCaptions.activeCaption(in: cues, atMs: 3500), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: cues, atMs: 5000), "Line one\nLine two 'ok'")

        let srv1 = "<transcript><text start=\"1.5\" dur=\"2.0\">First &quot;cue&quot;</text><text start=\"4.0\">Fallback dur</text></transcript>"
        let srv1Cues = VideoCaptions.parseTimedTextXml(srv1)
        XCTAssertEqual(srv1Cues.count, 2)
        XCTAssertEqual(srv1Cues[0], CaptionCue(startMs: 1500, endMs: 3500, text: "First \"cue\""))
        XCTAssertEqual(srv1Cues[1], CaptionCue(startMs: 4000, endMs: 6000, text: "Fallback dur"))

        let srv3 = Data("<timedtext><body><p t=\"2000\" d=\"1500\"><s>Nested</s> <s>srv3</s></p></body></timedtext>".utf8)
        let srv3Cues = VideoCaptions.parseCaptions(srv3)
        XCTAssertEqual(srv3Cues, [CaptionCue(startMs: 2000, endMs: 3500, text: "Nested srv3")])
    }

    func testSponsorBlockAndAtomChannelFeed() {
        let sbJson = Data("""
        [
          {"segment": [30.0, 45.5], "category": "outro"},
          {"segment": [10.0, 20.0], "category": "sponsor"},
          {"segment": [15.0, 10.0], "category": "invalid"}
        ]
        """.utf8)
        let segs = VideoCore.parseSponsorBlockSegments(sbJson)
        XCTAssertEqual(segs, [
            SponsorSegment(startMs: 10_000, endMs: 20_000, category: "sponsor"),
            SponsorSegment(startMs: 30_000, endMs: 45_500, category: "outro"),
        ])

        let feedXml = Data("""
        <?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
          <yt:channelId>UCchan1234567890</yt:channelId>
          <title>Cedar Workshop</title>
          <entry>
            <id>yt:video:dQw4w9WgXcQ</id>
            <yt:videoId>dQw4w9WgXcQ</yt:videoId>
            <title>Joinery &amp; Planes</title>
            <author><name>Cedar Workshop</name></author>
            <published>2026-11-01T12:00:00+00:00</published>
            <media:thumbnail url="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"/>
          </entry>
          <entry>
            <id>yt:video:abcdefghijk</id>
            <title>Second Video</title>
            <link rel="alternate" href="https://www.youtube.com/watch?v=abcdefghijk"/>
            <published>2026-11-02T12:00:00+00:00</published>
          </entry>
        </feed>
        """.utf8)
        let feed = VideoCore.parseYouTubeChannelFeed(feedXml)
        XCTAssertEqual(feed.channelId, "UCchan1234567890")
        XCTAssertEqual(feed.title, "Cedar Workshop")
        XCTAssertEqual(feed.videos.count, 2)
        XCTAssertEqual(feed.videos[0].id, "dQw4w9WgXcQ")
        XCTAssertEqual(feed.videos[0].title, "Joinery & Planes")
        XCTAssertEqual(feed.videos[1].id, "abcdefghijk")
        XCTAssertEqual(feed.videos[1].author, "Cedar Workshop")
        XCTAssertTrue(feed.videos[1].publishedAt > feed.videos[0].publishedAt)
    }
}
