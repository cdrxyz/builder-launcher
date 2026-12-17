import Foundation
import XCTest
@testable import BuilderCore

final class HermesAndCommandTests: XCTestCase {
    func testHermesUrlNormalizationPortMappingAndLanDetection() {
        XCTAssertEqual(HermesCore.hermesApiBaseFromWeb("http://192.168.1.50:9119/"), "http://192.168.1.50:8642")
        XCTAssertEqual(HermesCore.hermesApiBaseFromWeb("http://hermes.local:8787"), "http://hermes.local:8642")
        XCTAssertEqual(HermesCore.hermesApiBaseFromWeb("http://localhost:5173/"), "http://localhost:8642")
        XCTAssertEqual(HermesCore.hermesApiBaseFromWeb("https://hermes.example.com"), "https://hermes.example.com")

        XCTAssertEqual(
            HermesCore.hermesWebUrlWithPrompt("http://192.168.1.50:9119", prompt: "hello world"),
            "http://192.168.1.50:9119?q=hello%20world"
        )
        let longPrompt = String(repeating: "a", count: 2500)
        let capped = HermesCore.hermesWebUrlWithPrompt("http://localhost:9119", prompt: longPrompt)
        XCTAssertTrue(capped.hasSuffix(String(repeating: "a", count: 2000)))
        XCTAssertFalse(capped.hasSuffix(String(repeating: "a", count: 2001)))

        let resolvedFromApi = HermesCore.hermesResolvedUrls(webUrl: "", baseUrl: "http://10.0.0.5:8642/")
        XCTAssertEqual(resolvedFromApi, HermesResolvedUrls(webUrl: "http://10.0.0.5:9119", apiBase: "http://10.0.0.5:8642"))

        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://localhost:9119"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://127.0.0.1:8642"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://10.0.0.12:9119"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://192.168.1.50:9119"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://172.16.5.2:9119"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://172.31.0.1:9119"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://100.100.1.2:9119"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("http://hermes.local:9119"))
        XCTAssertTrue(HermesCore.isLocalOrLanUrl("https://hermes.tail1234.ts.net"))
        XCTAssertFalse(HermesCore.isLocalOrLanUrl("https://hermes.example.com"))
        XCTAssertFalse(HermesCore.isLocalOrLanUrl("http://172.32.0.1:9119"))
    }

    func testHermesSseAndOpenAiReplyParsing() {
        let sse = Data("event: token\ndata: {\"text\":\"WebUI \"}\n\nevent: token\ndata: {\"text\":\"Direct\"}\n\n".utf8)
        XCTAssertEqual(HermesCore.parseHermesSseReply(sse), "WebUI Direct")

        let sseErr = Data("event: error\ndata: {\"error\":\"Unauthorized\"}\n\n".utf8)
        XCTAssertEqual(HermesCore.parseHermesSseReply(sseErr), "Unauthorized")

        let openAi = Data("{\"choices\":[{\"message\":{\"content\":\"Direct LAN Hermes reply\"}}]}".utf8)
        XCTAssertEqual(HermesCore.parseOpenAiChatReply(openAi), "Direct LAN Hermes reply")
    }

    func testHermesModelsCatalogAndStreamActivityParsing() {
        let sel = HermesCore.parseModelValue("@anthropic:claude-sonnet-4-5")
        XCTAssertEqual(sel.model, "claude-sonnet-4-5")
        XCTAssertEqual(sel.providerId, "anthropic")
        XCTAssertEqual(HermesCore.formatModelValue("gpt-4.1", providerId: "openai"), "@openai:gpt-4.1")

        let rawCatalog = Data("""
        {
          "default_model": "claude-sonnet-4-5",
          "groups": [
            {"provider_id": "anthropic", "name": "Anthropic", "models": [{"id": "claude-sonnet-4-5", "name": "Claude Sonnet 4.5"}, {"id": "claude-opus-4", "name": "Claude Opus 4"}]},
            {"provider_id": "openai", "name": "OpenAI", "models": [{"id": "gpt-4.1", "name": "GPT-4.1"}]}
          ]
        }
        """.utf8)
        let catalog = HermesCore.parseModelsCatalog(rawCatalog)
        XCTAssertEqual(catalog.groups.count, 2)
        XCTAssertEqual(catalog.totalModels, 3)
        XCTAssertEqual(HermesCore.modelDisplayLabel("@anthropic:claude-sonnet-4-5", catalog: catalog), "Claude Sonnet 4.5 (Anthropic)")

        let filtered = HermesCore.filterModelGroups(catalog.groups, query: "anthropic opus")
        XCTAssertEqual(filtered.count, 1)
        XCTAssertEqual(filtered.first?.models.first?.bareId, "claude-opus-4")

        let toolEv = HermesCore.parseStreamEvent("tool", rawData: "{\"tid\":\"t1\",\"name\":\"terminal\",\"args\":{\"command\":\"git status\"}}")
        XCTAssertEqual(toolEv, .toolStart(id: "t1", name: "terminal", summary: "git status"))

        let appEv = HermesCore.parseStreamEvent(
            "approval",
            rawData: "{\"pending\":{\"approval_id\":\"a1\",\"command\":\"rm -rf tmp\",\"description\":\"Clean\"}}",
            sessionId: "s1"
        )
        XCTAssertEqual(appEv, .approval(HermesPendingApproval(sessionId: "s1", approvalId: "a1", command: "rm -rf tmp", description: "Clean")))
    }

    func testCommandMathRoutingAndHabits() {
        XCTAssertFalse(CommandCore.looksLikeMath("500"))
        XCTAssertEqual(CommandCore.evaluateMath("2+2"), "4")
        XCTAssertEqual(CommandCore.evaluateMath("(10 + 5) * 3 / 5"), "9")
        XCTAssertEqual(CommandCore.evaluateMath("1000000000 * 1000"), "1000000000000")
        XCTAssertEqual(CommandCore.evaluateMath("1 / 0"), "")

        XCTAssertEqual(CommandCore.slashCommand("notes"), "notes")
        XCTAssertEqual(CommandCore.slashCommand("no"), "notes")
        XCTAssertEqual(CommandCore.slashCommand("pods"), "podcasts")
        XCTAssertEqual(CommandCore.slashCommand("ai"), "chat")
        XCTAssertEqual(CommandCore.slashCommand("s"), "")

        XCTAssertEqual(CommandCore.classifyCommand("/no"), .route("notes"))
        XCTAssertEqual(CommandCore.classifyCommand("?what time is it"), .ask("what time is it"))
        XCTAssertEqual(CommandCore.classifyCommand("=6 * 7"), .math(expression: "6 * 7", result: "42"))
        XCTAssertEqual(CommandCore.classifyCommand("12 * 12"), .math(expression: "12 * 12", result: "144"))
        XCTAssertEqual(CommandCore.classifyCommand("Buy cedar"), .task("Buy cedar"))

        let daily = CommandCore.parseHabit("stretch daily")
        XCTAssertEqual(daily, HabitDraft(name: "stretch", kind: "daily", everyMinutes: 0, times: [480]))
        XCTAssertEqual(daily.map(CommandCore.formatHabitSchedule), "daily")

        let noon = CommandCore.parseHabit("daily at noon Vitamin D")
        XCTAssertEqual(noon, HabitDraft(name: "Vitamin D", kind: "daily", everyMinutes: 0, times: [720]))
        XCTAssertEqual(noon.map(CommandCore.formatHabitSchedule), "daily at 12pm")

        let interval = CommandCore.parseHabit("water every 4 hours")
        XCTAssertEqual(interval, HabitDraft(name: "water", kind: "interval", everyMinutes: 240, times: [480]))
        XCTAssertEqual(interval.map(CommandCore.formatHabitSchedule), "every 4 hours")

        let multi = CommandCore.parseHabit("meds 08:30 20:00")
        XCTAssertEqual(multi, HabitDraft(name: "meds", kind: "times", everyMinutes: 0, times: [510, 1200]))
        XCTAssertEqual(multi.map(CommandCore.formatHabitSchedule), "8:30am and 8pm")

        var utcCal = Calendar(identifier: .gregorian)
        utcCal.timeZone = TimeZone(secondsFromGMT: 0)!
        let sun = utcCal.date(from: DateComponents(year: 2026, month: 11, day: 15, hour: 12))!
        let weekly = CommandCore.parseHabit("trash weekly on Tuesday", now: sun, calendar: utcCal)
        XCTAssertEqual(weekly, HabitDraft(name: "trash", kind: "weekly", everyMinutes: 0, times: [480], startDate: "2026-11-17"))
        XCTAssertEqual(weekly.map(CommandCore.formatHabitSchedule), "weekly on Tuesday")

        let monthly = CommandCore.parseHabit("rent monthly on the 1st at 9am", now: sun, calendar: utcCal)
        XCTAssertEqual(monthly, HabitDraft(name: "rent", kind: "monthly", everyMinutes: 0, times: [540], startDate: "2026-12-01"))
        XCTAssertEqual(monthly.map(CommandCore.formatHabitSchedule), "monthly on the 1st at 9am")

        let yearly = CommandCore.parseHabit("taxes yearly every Feb 28", now: sun, calendar: utcCal)
        XCTAssertEqual(yearly, HabitDraft(name: "taxes", kind: "yearly", everyMinutes: 0, times: [480], startDate: "2027-02-28"))
        XCTAssertEqual(yearly.map(CommandCore.formatHabitSchedule), "yearly on Feb 28")

        let isoStart = CommandCore.parseHabit("rent monthly starting 2027-01-01", now: sun, calendar: utcCal)
        XCTAssertEqual(isoStart?.startDate, "2027-01-01")

        let furnace = CommandCore.parseHabit("Change furnace filter every month", now: sun, calendar: utcCal)
        XCTAssertEqual(furnace, HabitDraft(name: "Change furnace filter", kind: "monthly", everyMinutes: 0, times: [480], startDate: "2026-11-15"))
        XCTAssertEqual(CommandCore.parseHabit("Change furnace filter once a month", now: sun, calendar: utcCal)?.kind, "monthly")
    }
}
