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
}
