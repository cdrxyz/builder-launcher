import Foundation
import XCTest
@testable import BuilderCore

final class PerformanceAndParityTests: XCTestCase {
    private func fixturesURL() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // BuilderCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // Core
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // repo root
            .appendingPathComponent("omarchy/tests/fixtures/merge.json")
    }

    func testJsonValueParseAndEncodeParityWithFoundation() throws {
        let sample: JsonValue = .object([
            "zKey": .string("https://example.com/a/b/c?x=1&y=2"),
            "aKey": .bool(true),
            "bKey": .bool(false),
            "one": .number(1),
            "zero": .number(0),
            "negZero": .number(-0.0),
            "intVal": .number(42),
            "negInt": .number(-123456789),
            "maxSafeInt": .number(9_007_199_254_740_991),
            "minSafeInt": .number(-9_007_199_254_740_991),
            "floatVal": .number(3.14159),
            "nullVal": .null,
            "emptyArr": .array([]),
            "emptyObj": .object([:]),
            "nested": .array([
                .bool(true),
                .bool(false),
                .number(0),
                .number(1),
                .null,
                .object(["inner": .string("quote\" backslash\\ slash/ tab\t nl\n cr\r 日本語 🎉 café")]),
            ]),
        ])

        let fastData = try sample.encodeData(sortedKeys: true, prettyPrinted: false)
        let fastString = String(decoding: fastData, as: UTF8.self)

        // Verify withoutEscapingSlashes and sortedKeys
        XCTAssertTrue(fastString.contains("\"https://example.com/a/b/c?x=1&y=2\""))
        XCTAssertFalse(fastString.contains("\\/"))
        XCTAssertTrue(fastString.hasPrefix("{\"aKey\":true,\"bKey\":false,"))
        XCTAssertTrue(fastString.contains("\"intVal\":42,"))
        XCTAssertTrue(fastString.contains("\"maxSafeInt\":9007199254740991,"))
        XCTAssertTrue(fastString.contains("\"minSafeInt\":-9007199254740991,"))

        // Verify parity against Foundation JSONEncoder with matching formatting
        let refEncoder = JSONEncoder()
        refEncoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let refData = try refEncoder.encode(sample)
        XCTAssertEqual(fastData, refData, "Direct UTF-8 encoder should match JSONEncoder output")

        // Verify control character escaping (\b, \f, \u00xx) round-trips through both JsonValue.parse and JSONDecoder
        let ctrlVal: JsonValue = .object([
            "ctrl": .string("bs\u{0008} ff\u{000C} low\u{0001}\u{001F}"),
        ])
        let ctrlData = try ctrlVal.encodeData(sortedKeys: true)
        let ctrlStr = String(decoding: ctrlData, as: UTF8.self)
        XCTAssertTrue(ctrlStr.contains("\\b"))
        XCTAssertTrue(ctrlStr.contains("\\f"))
        XCTAssertTrue(ctrlStr.contains("\\u0001\\u001f"))
        XCTAssertTrue(jsonEqual(try JsonValue.parse(ctrlData), ctrlVal))
        XCTAssertTrue(jsonEqual(try JSONDecoder().decode(JsonValue.self, from: ctrlData), ctrlVal))

        // Verify parse distinguishes booleans from 0/1 numbers cleanly
        let parsed = try JsonValue.parse(fastData)
        XCTAssertEqual(parsed["aKey"], .bool(true))
        XCTAssertEqual(parsed["bKey"], .bool(false))
        XCTAssertEqual(parsed["one"], .number(1))
        XCTAssertEqual(parsed["zero"], .number(0))
        XCTAssertNotEqual(parsed["one"], .bool(true))
        XCTAssertNotEqual(parsed["zero"], .bool(false))
        XCTAssertEqual(parsed["nullVal"], .null)
        XCTAssertEqual(parsed["maxSafeInt"]?.int64Value, 9_007_199_254_740_991)
        XCTAssertEqual(parsed["minSafeInt"]?.int64Value, -9_007_199_254_740_991)
        XCTAssertTrue(jsonEqual(parsed, sample))

        // Verify pretty-printed output round-trips cleanly
        let prettyData = try sample.encodeData(sortedKeys: true, prettyPrinted: true)
        let prettyStr = String(decoding: prettyData, as: UTF8.self)
        XCTAssertTrue(prettyStr.contains("\n  \"aKey\" : true"))
        let reparsedPretty = try JsonValue.parse(prettyData)
        XCTAssertTrue(jsonEqual(reparsedPretty, sample))

        // Verify fragmentsAllowed parsing (top-level primitives)
        XCTAssertEqual(try JsonValue.parse("true"), .bool(true))
        XCTAssertEqual(try JsonValue.parse("false"), .bool(false))
        XCTAssertEqual(try JsonValue.parse("0"), .number(0))
        XCTAssertEqual(try JsonValue.parse("1"), .number(1))
        XCTAssertEqual(try JsonValue.parse("null"), .null)
        XCTAssertEqual(try JsonValue.parse("\"hello\""), .string("hello"))

        // Verify extreme finite floats round-trip
        let extremeFloats: JsonValue = .object(["small": .number(1e-6), "large": .number(1e20)])
        let extremeReparsed = try JsonValue.parse(try extremeFloats.encodeData())
        XCTAssertTrue(jsonEqual(extremeReparsed, extremeFloats))

        // Verify non-finite numbers throw on encode and malformed JSON throws on parse
        XCTAssertThrowsError(try JsonValue.number(.nan).encodeData())
        XCTAssertThrowsError(try JsonValue.number(.infinity).encodeData())
        XCTAssertThrowsError(try JsonValue.number(-.infinity).encodeData())
        XCTAssertThrowsError(try JsonValue.parse(Data()))
        XCTAssertThrowsError(try JsonValue.parse("{invalid"))
    }

    func testJsonValueRoundTripParityAcrossAllMergeFixtures() throws {
        let url = fixturesURL()
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
        let data = try Data(contentsOf: url)

        let parsed = try JsonValue.parse(data)
        let decodedViaFoundation = try JSONDecoder().decode(JsonValue.self, from: data)
        XCTAssertTrue(jsonEqual(parsed, decodedViaFoundation))

        let fastEncoded = try parsed.encodeData(sortedKeys: true)
        let refEncoder = JSONEncoder()
        refEncoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let refEncoded = try refEncoder.encode(parsed)
        XCTAssertEqual(fastEncoded, refEncoded)

        let reparsed = try JsonValue.parse(fastEncoded)
        XCTAssertTrue(jsonEqual(reparsed, parsed))
    }

    func testTimedTextXmlAndChannelFeedEdgeCases() {
        // Test single/double quotes, uppercase attrs, whitespace around '=', and substring collision ("restart" vs "start")
        let srv1 = """
        <transcript>
          <text restart="999" START = '1.5' dur = "2.25">Hello &amp; &#39;world&#x27;</text>
          <text dur="1.0" start="4.0"><i>Tagged</i> cue</text>
          <text start="6.0">No dur cue</text>
        </transcript>
        """
        let cues = VideoCaptions.parseTimedTextXml(srv1)
        XCTAssertEqual(cues.count, 3)
        XCTAssertEqual(cues[0], CaptionCue(startMs: 1500, endMs: 3750, text: "Hello & 'world'"))
        XCTAssertEqual(cues[1], CaptionCue(startMs: 4000, endMs: 5000, text: "Tagged cue"))
        XCTAssertEqual(cues[2], CaptionCue(startMs: 6000, endMs: 8000, text: "No dur cue"))

        let srv3 = "<timedtext><body><p W=\"1\" T = '2500' d='1200'><s>Part 1</s> <s>Part 2</s></p></body></timedtext>"
        let srv3Cues = VideoCaptions.parseTimedTextXml(srv3)
        XCTAssertEqual(srv3Cues, [CaptionCue(startMs: 2500, endMs: 3700, text: "Part 1 Part 2")])

        let feedXml = Data("""
        <?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
          <yt:channelId>UCtestChannel01</yt:channelId>
          <title>Shop &amp; Craft</title>
          <entry>
            <yt:videoId>dQw4w9WgXcQ</yt:videoId>
            <title>Episode 1</title>
            <author><name>Host A</name></author>
            <published>2026-10-01T10:00:00Z</published>
          </entry>
          <entry>
            <yt:videoId>abcdefghijk</yt:videoId>
            <title>Episode 2 &lt;HD&gt;</title>
            <published>2026-10-02T10:00:00Z</published>
          </entry>
        </feed>
        """.utf8)
        let feed = VideoCore.parseYouTubeChannelFeed(feedXml)
        XCTAssertEqual(feed.channelId, "UCtestChannel01")
        XCTAssertEqual(feed.title, "Shop & Craft")
        XCTAssertEqual(feed.videos.count, 2)
        XCTAssertEqual(feed.videos[0].author, "Host A")
        XCTAssertEqual(feed.videos[1].title, "Episode 2 <HD>")
        XCTAssertEqual(feed.videos[1].author, "Shop & Craft")
    }

    func testActiveCaptionBinarySearchEdgeCasesAndParity() {
        // Empty and negative timestamps
        XCTAssertEqual(VideoCaptions.activeCaption(in: [], atMs: 1000), "")
        let basic = [
            CaptionCue(startMs: 1000, endMs: 3000, text: "First"),
            CaptionCue(startMs: 5000, endMs: 7000, text: "Second"),
        ]
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: -1), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 0), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 999), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 1000), "First")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 2999), "First")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 3000), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 4999), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 5000), "Second")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 7000), "")
        XCTAssertEqual(VideoCaptions.activeCaption(in: basic, atMs: 99_999), "")

        // Overlapping cues: order preservation + duplicate text deduplication
        let overlapping = [
            CaptionCue(startMs: 1000, endMs: 5000, text: "Line A"),
            CaptionCue(startMs: 2000, endMs: 4000, text: "Line B"),
            CaptionCue(startMs: 2500, endMs: 3500, text: "Line A"),
        ]
        XCTAssertEqual(VideoCaptions.activeCaption(in: overlapping, atMs: 1500), "Line A")
        XCTAssertEqual(VideoCaptions.activeCaption(in: overlapping, atMs: 3000), "Line A\nLine B")
        XCTAssertEqual(VideoCaptions.activeCaption(in: overlapping, atMs: 4500), "Line A")

        // Long background cue spanning multiple short cues
        let nested = [
            CaptionCue(startMs: 0, endMs: 20_000, text: "Background"),
            CaptionCue(startMs: 2000, endMs: 3000, text: "Short 1"),
            CaptionCue(startMs: 5000, endMs: 6000, text: "Short 2"),
        ]
        XCTAssertEqual(VideoCaptions.activeCaption(in: nested, atMs: 5500), "Background\nShort 2")
        XCTAssertEqual(VideoCaptions.activeCaption(in: nested, atMs: 10_000), "Background")

        // Large 5,000-cue parity check against brute-force reference scan
        var largeCues: [CaptionCue] = []
        largeCues.reserveCapacity(5000)
        for i in 0..<5000 {
            let start = Int64(i * 1000)
            let dur: Int64 = (i % 7 == 0) ? 2500 : 800
            largeCues.append(CaptionCue(startMs: start, endMs: start + dur, text: "Cue #\(i)"))
        }

        func referenceLinearActive(_ cues: [CaptionCue], atMs posMs: Int64) -> String {
            guard !cues.isEmpty, posMs >= 0 else { return "" }
            var lines: [String] = []
            for cue in cues {
                if cue.startMs > posMs { break }
                if posMs >= cue.startMs && posMs < cue.endMs {
                    if !lines.contains(cue.text) {
                        lines.append(cue.text)
                    }
                }
            }
            return lines.joined(separator: "\n")
        }

        let probePoints: [Int64] = [-10, 0, 500, 800, 999, 1000, 7500, 14_200, 2_500_000, 2_500_799, 2_500_800, 4_999_500, 5_005_000]
        for t in probePoints {
            XCTAssertEqual(
                VideoCaptions.activeCaption(in: largeCues, atMs: t),
                referenceLinearActive(largeCues, atMs: t),
                "Mismatch at \(t)ms"
            )
        }
        for step in 0..<100 {
            let t = Int64(step) * 49_937
            XCTAssertEqual(
                VideoCaptions.activeCaption(in: largeCues, atMs: t),
                referenceLinearActive(largeCues, atMs: t),
                "Mismatch at \(t)ms"
            )
        }
    }

    func testPerformanceTimings() throws {
        // 1. Realistic ~200KB vault JSON parse + encode
        var items: [JsonValue] = []
        items.reserveCapacity(500)
        for i in 0..<500 {
            items.append(.object([
                "id": .string("task-\(i)"),
                "type": .string(i % 10 == 0 ? "note" : "todo"),
                "text": .string("Task item #\(i) with https://example.com/item/\(i) and \"quotes\" & details"),
                "done": .bool(i % 3 == 0),
                "createdAt": .int64(1_700_000_000_000 + Int64(i * 1000)),
                "updatedAt": .int64(1_700_000_500_000 + Int64(i * 1000)),
            ]))
        }
        var marks: [JsonValue] = []
        marks.reserveCapacity(300)
        for i in 0..<300 {
            marks.append(.object([
                "habitId": .string("habit-\(i % 10)"),
                "slotAt": .int64(1_700_000_000_000 + Int64(i * 86_400_000)),
                "done": .bool(true),
                "updatedAt": .int64(1_700_000_000_000 + Int64(i * 1000)),
            ]))
        }
        var videos: [JsonValue] = []
        videos.reserveCapacity(100)
        for i in 0..<100 {
            videos.append(.object([
                "id": .string("v0000000\(String(format: "%04d", i))"),
                "url": .string("https://www.youtube.com/watch?v=0000000\(String(format: "%04d", i))"),
                "title": .string("Saved video #\(i)"),
                "author": .string("Channel \(i % 12)"),
                "durationMs": .int64(1_800_000),
            ]))
        }
        let vault: JsonValue = .object([
            "version": .int(1),
            "exportedAt": .int64(1_700_001_000_000),
            "items": .array(items),
            "habitMarks": .array(marks),
            "videos": .object(["videos": .array(videos), "progress": .array([]), "channels": .array([])]),
        ])

        let encodedOnce = try vault.encodeData(sortedKeys: true)
        let t0 = ProcessInfo.processInfo.systemUptime
        var checksum = 0
        for _ in 0..<20 {
            let parsed = try JsonValue.parse(encodedOnce)
            let reencoded = try parsed.encodeData(sortedKeys: true)
            checksum &+= reencoded.count
        }
        let jsonMs = (ProcessInfo.processInfo.systemUptime - t0) * 1000.0
        print(String(format: "[Perf] JsonValue parse+encode 20x (%d bytes): %.2f ms", encodedOnce.count, jsonMs))
        XCTAssertGreaterThan(checksum, 0)
        XCTAssertLessThan(jsonMs, 10_000.0)

        // 2. 1-hour timedtext XML (3,600 cues)
        var xmlParts: [String] = ["<transcript>"]
        xmlParts.reserveCapacity(3602)
        for i in 0..<3600 {
            xmlParts.append("<text start=\"\(i).25\" dur=\"1.8\">Caption line #\(i) &amp; detail</text>")
        }
        xmlParts.append("</transcript>")
        let bigXml = xmlParts.joined()

        let t1 = ProcessInfo.processInfo.systemUptime
        let parsedCues = VideoCaptions.parseTimedTextXml(bigXml)
        let xmlMs = (ProcessInfo.processInfo.systemUptime - t1) * 1000.0
        print(String(format: "[Perf] parseTimedTextXml 3600 cues: %.2f ms", xmlMs))
        XCTAssertEqual(parsedCues.count, 3600)
        XCTAssertLessThan(xmlMs, 5_000.0)

        // 3. 10,000 activeCaption binary-search lookups over 5,000 cues
        var cues5k: [CaptionCue] = []
        cues5k.reserveCapacity(5000)
        for i in 0..<5000 {
            let s = Int64(i * 1000)
            cues5k.append(CaptionCue(startMs: s, endMs: s + 1500, text: "Subtitle \(i)"))
        }
        let t2 = ProcessInfo.processInfo.systemUptime
        var nonEmpty = 0
        for i in 0..<10_000 {
            let pos = Int64((i * 499) % 5_000_000)
            if !VideoCaptions.activeCaption(in: cues5k, atMs: pos).isEmpty {
                nonEmpty += 1
            }
        }
        let lookupMs = (ProcessInfo.processInfo.systemUptime - t2) * 1000.0
        print(String(format: "[Perf] activeCaption 10000 lookups over 5000 cues: %.2f ms (hits=%d)", lookupMs, nonEmpty))
        XCTAssertGreaterThan(nonEmpty, 0)
        XCTAssertLessThan(lookupMs, 2_000.0)
    }

    func testMeasureJsonRoundTripPerformance() throws {
        let url = fixturesURL()
        let data = try Data(contentsOf: url)
        measure {
            if let parsed = try? JsonValue.parse(data) {
                _ = try? parsed.encodeData(sortedKeys: true)
            }
        }
    }
}
