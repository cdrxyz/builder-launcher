import Foundation
import XCTest
@testable import BuilderCore

final class VaultMergeFixtureTests: XCTestCase {
    private func fixturesURL() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // BuilderCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // Core
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // repo root
            .appendingPathComponent("omarchy/tests/fixtures/merge.json")
    }

    func testMergeAndSlimMatchAll29CrossPlatformFixtures() throws {
        let url = fixturesURL()
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path), "Missing fixture file at \(url.path)")
        let data = try Data(contentsOf: url)
        let root = try JsonValue.parse(data)
        guard let fixtures = root.arrayValue else {
            XCTFail("merge.json root is not an array")
            return
        }
        XCTAssertEqual(fixtures.count, 29, "Expected 29 cross-platform merge fixtures")

        for (index, fixture) in fixtures.enumerated() {
            let name = fixture["name"]?.stringValue ?? "#\(index + 1)"
            guard let a = fixture["a"],
                  let b = fixture["b"],
                  let expectedAB = fixture["ab"],
                  let expectedBA = fixture["ba"],
                  let expectedSlimA = fixture["slimA"]
            else {
                XCTFail("Fixture '\(name)' missing required fields")
                continue
            }

            let actualAB = VaultMerge.mergeDocs(a, b)
            XCTAssertTrue(
                jsonEqual(actualAB, expectedAB),
                "Fixture \(index + 1) '\(name)' (a,b) mismatch:\nactual:   \((try? actualAB.encodeString()) ?? "")\nexpected: \((try? expectedAB.encodeString()) ?? "")"
            )

            let actualBA = VaultMerge.mergeDocs(b, a)
            XCTAssertTrue(
                jsonEqual(actualBA, expectedBA),
                "Fixture \(index + 1) '\(name)' (b,a) mismatch:\nactual:   \((try? actualBA.encodeString()) ?? "")\nexpected: \((try? expectedBA.encodeString()) ?? "")"
            )

            let actualSlim = VaultMerge.slimDoc(a)
            XCTAssertTrue(
                jsonEqual(actualSlim, expectedSlimA),
                "Fixture \(index + 1) '\(name)' slimA mismatch:\nactual:   \((try? actualSlim.encodeString()) ?? "")\nexpected: \((try? expectedSlimA.encodeString()) ?? "")"
            )
        }
    }

    func testMutationHelpersAndStripAiCredentials() {
        var doc = VaultMerge.emptyDoc(nowMs: 1000)
        doc = VaultMerge.addTask(doc, text: "Buy cedar", nowMs: 2000)
        let open = VaultMerge.openTodos(doc)
        XCTAssertEqual(open.count, 1)
        let taskId = open[0]["id"]?.stringValue ?? ""
        XCTAssertFalse(taskId.isEmpty)

        doc = VaultMerge.editTask(doc, id: taskId, text: "Buy western red cedar", nowMs: 2500)
        XCTAssertEqual(VaultMerge.openTodos(doc).first?["text"]?.stringValue, "Buy western red cedar")

        doc = VaultMerge.toggleTask(doc, id: taskId, nowMs: 3000)
        XCTAssertEqual(VaultMerge.openTodos(doc).count, 0)
        XCTAssertEqual(VaultMerge.doneTodos(doc).count, 1)

        // Reopen stamps updatedAt so merge preserves open state.
        doc = VaultMerge.toggleTask(doc, id: taskId, nowMs: 4000)
        XCTAssertEqual(VaultMerge.openTodos(doc).count, 1)
        XCTAssertEqual(VaultMerge.openTodos(doc).first?["updatedAt"]?.doubleValue, 4000)

        doc = VaultMerge.deleteItem(doc, id: taskId, nowMs: 5000)
        XCTAssertEqual(VaultMerge.openTodos(doc).count, 0)
        XCTAssertEqual(doc["deletedIds"]?[0]?.stringValue, taskId)

        doc = VaultMerge.addNote(doc, title: "Shop notes", nowMs: 6000)
        let noteId = VaultMerge.notesOf(doc).first?["id"]?.stringValue ?? ""
        doc = VaultMerge.updateNote(doc, id: noteId, text: "# Shop notes\nPlane iron", nowMs: 6500)
        XCTAssertEqual(VaultMerge.notesOf(doc).first?["text"]?.stringValue, "# Shop notes\nPlane iron")

        // Video & channel helpers
        doc = VaultMerge.upsertVideo(
            doc,
            id: "vdQw4w9WgXcQ",
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            title: "Demo",
            author: "Author",
            durationMs: 60_000,
            nowMs: 7000
        )
        doc = VaultMerge.upsertVideoProgress(doc, videoId: "vdQw4w9WgXcQ", positionMs: 12_000, durationMs: 60_000, nowMs: 7100)
        XCTAssertEqual(doc["videos"]?["videos"]?.arrayValue?.count, 1)
        XCTAssertEqual(doc["videos"]?["progress"]?[0]?["positionMs"]?.doubleValue, 12_000)

        doc = VaultMerge.upsertChannel(doc, channelId: "UC_B", title: "Beta", nowMs: 7200, lastCheckedAt: 7250)
        doc = VaultMerge.upsertChannel(doc, channelId: "UC_A", title: "Alpha", nowMs: 7200)
        XCTAssertEqual(doc["videos"]?["channels"]?[0]?["channelId"]?.stringValue, "UC_A")
        XCTAssertEqual(doc["videos"]?["channels"]?[1]?["channelId"]?.stringValue, "UC_B")

        doc = VaultMerge.deleteChannel(doc, channelId: "UC_A", nowMs: 7300)
        XCTAssertEqual(doc["videos"]?["channels"]?.arrayValue?.count, 1)
        XCTAssertEqual(doc["videos"]?["deletedChannelIds"]?[0]?.stringValue, "UC_A")

        doc = VaultMerge.deleteVideo(doc, id: "vdQw4w9WgXcQ", nowMs: 7400)
        XCTAssertEqual(doc["videos"]?["videos"]?.arrayValue?.count, 0)
        XCTAssertEqual(doc["videos"]?["progress"]?.arrayValue?.count, 0)

        // Habit toggle
        doc = VaultMerge.toggleHabitCompletion(doc, habitId: "h1", slotAt: 86_400_000, nowMs: 7500)
        XCTAssertEqual(doc["habitMarks"]?[0]?["done"]?.boolValue, true)
        doc = VaultMerge.toggleHabitCompletion(doc, habitId: "h1", slotAt: 86_400_000, nowMs: 7600)
        XCTAssertEqual(doc["habitMarks"]?[0]?["done"]?.boolValue, false)

        // Strip AI credentials
        doc["settings"] = .object([
            "apiKey": .string("sk-secret"),
            "oauthAccess": .string("tok"),
            "oauthRefresh": .string("ref"),
            "weatherPlace": .string("Kitchener"),
        ])
        let stripped = VaultMerge.stripAiCredentials(doc)
        XCTAssertNil(stripped["settings"]?["apiKey"])
        XCTAssertNil(stripped["settings"]?["oauthAccess"])
        XCTAssertNil(stripped["settings"]?["oauthRefresh"])
        XCTAssertEqual(stripped["settings"]?["weatherPlace"]?.stringValue, "Kitchener")
    }

    func testMergeSettingsProviderSwitchIsolatesCredentials() {
        let older: JsonValue = .object([
            "version": .number(1),
            "exportedAt": .number(1_000),
            "settings": .object([
                "provider": .string("XAI"),
                "apiKey": .string("xai-secret-key"),
                "oauthAccess": .string("xai-access"),
                "oauthRefresh": .string("xai-refresh"),
                "oauthAccount": .string("user@example.com"),
                "oauthExpiresAt": .number(9_999_999),
                "oauthExpiresAtEpochMs": .number(9_999_999),
                "weatherPlace": .string("Toronto"),
            ]),
        ])
        let newerSwitched: JsonValue = .object([
            "version": .number(1),
            "exportedAt": .number(2_000),
            "settings": .object([
                "provider": .string("ANTHROPIC"),
                "model": .string("claude-sonnet-4-5"),
            ]),
        ])

        let switchedMerged = VaultMerge.mergeDocs(older, newerSwitched)
        let switchedSettings = switchedMerged["settings"]?.objectValue ?? [:]
        XCTAssertEqual(switchedSettings["provider"]?.stringValue, "ANTHROPIC")
        XCTAssertEqual(switchedSettings["model"]?.stringValue, "claude-sonnet-4-5")
        XCTAssertEqual(switchedSettings["weatherPlace"]?.stringValue, "Toronto")
        XCTAssertNil(switchedSettings["apiKey"])
        XCTAssertNil(switchedSettings["oauthAccess"])
        XCTAssertNil(switchedSettings["oauthRefresh"])
        XCTAssertNil(switchedSettings["oauthAccount"])
        XCTAssertNil(switchedSettings["oauthExpiresAt"])
        XCTAssertNil(switchedSettings["oauthExpiresAtEpochMs"])

        // Switching provider with a new key keeps the new key and drops old OAuth tokens.
        let newerWithKey: JsonValue = .object([
            "version": .number(1),
            "exportedAt": .number(3_000),
            "settings": .object([
                "provider": .string("OPENAI"),
                "apiKey": .string("sk-openai-new"),
            ]),
        ])
        let switchedWithKeyMerged = VaultMerge.mergeDocs(older, newerWithKey)
        XCTAssertEqual(switchedWithKeyMerged["settings"]?["provider"]?.stringValue, "OPENAI")
        XCTAssertEqual(switchedWithKeyMerged["settings"]?["apiKey"]?.stringValue, "sk-openai-new")
        XCTAssertNil(switchedWithKeyMerged["settings"]?["oauthAccess"])
        XCTAssertNil(switchedWithKeyMerged["settings"]?["oauthRefresh"])

        // Same provider with blank incoming key still preserves existing credentials.
        let newerSameProvider: JsonValue = .object([
            "version": .number(1),
            "exportedAt": .number(2_500),
            "settings": .object([
                "provider": .string("XAI"),
                "apiKey": .string(""),
                "model": .string("grok-4.6"),
            ]),
        ])
        let sameProviderMerged = VaultMerge.mergeDocs(older, newerSameProvider)
        XCTAssertEqual(sameProviderMerged["settings"]?["apiKey"]?.stringValue, "xai-secret-key")
        XCTAssertEqual(sameProviderMerged["settings"]?["oauthRefresh"]?.stringValue, "xai-refresh")
    }

    func testNewIdProducesUniqueIdsWithinSameMillisecond() {
        let fixedMs: Int64 = 1_700_000_000_000
        var ids = Set<String>()
        for _ in 0..<50 {
            let id = VaultMerge.newId(nowMs: fixedMs)
            XCTAssertFalse(id.isEmpty)
            ids.insert(id)
        }
        XCTAssertEqual(ids.count, 50)
    }

    func testCanonicalVaultKeysAndArticleProgressUpdatedAtMerge() {
        let iosDoc: JsonValue = .object([
            "version": .number(1),
            "exportedAt": .number(5_000),
            "settings": .object([
                "weatherPlace": .string("Kitchener, Ontario, Canada"),
                "weatherUnits": .string("IMPERIAL"),
                "sponsorBlockEnabled": .bool(true),
                "captionsEnabled": .bool(false),
                "videoResolverUrl": .string("https://piped.example"),
            ]),
            "reads": .object([
                "articles": .array([
                    .object([
                        "id": .string("r0123456789abcdef"),
                        "url": .string("https://example.com/post"),
                        "title": .string("Post"),
                        "text": .string("Hello world"),
                        "addedAt": .number(1_000),
                    ]),
                ]),
                "progress": .array([
                    .object([
                        "articleId": .string("r0123456789abcdef"),
                        "positionMs": .number(45_000),
                        "durationMs": .number(120_000),
                        "updatedAt": .number(5_000),
                    ]),
                ]),
                "deletedIds": .array([]),
                "deletedAt": .object([:]),
            ]),
        ])

        let androidDoc: JsonValue = .object([
            "version": .number(1),
            "exportedAt": .number(3_000),
            "settings": .object([
                "weatherPlace": .string("Toronto"),
                "weatherUnits": .string("METRIC"),
                "sponsorBlockEnabled": .bool(false),
                "captionsEnabled": .bool(true),
                "videoResolverUrl": .string(""),
            ]),
            "reads": .object([
                "articles": .array([
                    .object([
                        "id": .string("r0123456789abcdef"),
                        "url": .string("https://example.com/post"),
                        "title": .string("Post"),
                        "text": .string("Hello world"),
                        "addedAt": .number(1_000),
                    ]),
                ]),
                "progress": .array([
                    .object([
                        "articleId": .string("r0123456789abcdef"),
                        "positionMs": .number(12_000),
                        "durationMs": .number(120_000),
                        "updatedAt": .number(3_000),
                    ]),
                ]),
                "deletedIds": .array([]),
                "deletedAt": .object([:]),
            ]),
        ])

        let merged = VaultMerge.slimDoc(VaultMerge.mergeDocs(iosDoc, androidDoc))
        XCTAssertEqual(merged["settings"]?["weatherPlace"]?.stringValue, "Kitchener, Ontario, Canada")
        XCTAssertEqual(merged["settings"]?["weatherUnits"]?.stringValue, "IMPERIAL")
        XCTAssertEqual(merged["settings"]?["sponsorBlockEnabled"]?.boolValue, true)
        XCTAssertEqual(merged["settings"]?["captionsEnabled"]?.boolValue, false)
        XCTAssertEqual(merged["settings"]?["videoResolverUrl"]?.stringValue, "https://piped.example")
        XCTAssertEqual(merged["reads"]?["progress"]?[0]?["positionMs"]?.doubleValue, 45_000)
        XCTAssertEqual(merged["reads"]?["progress"]?[0]?["updatedAt"]?.doubleValue, 5_000)
    }
}
