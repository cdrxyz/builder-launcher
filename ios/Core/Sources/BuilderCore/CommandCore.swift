import Foundation

public enum CommandIntent: Equatable, Hashable, Sendable {
    case empty
    case route(String)
    case ask(String)
    case math(expression: String, result: String)
    case task(String)
}

public struct HabitDraft: Equatable, Hashable, Sendable {
    public let name: String
    public let kind: String
    public let everyMinutes: Int
    public let times: [Int]

    public init(name: String, kind: String, everyMinutes: Int, times: [Int]) {
        self.name = name
        self.kind = kind
        self.everyMinutes = everyMinutes
        self.times = times
    }
}

/// Safe math evaluator, command bar classification (`/route`, `?question`, `=math`, plain task),
/// and habit schedule parser/formatter matching `omarchy/src/library.cpp` and `website/public/web/habits.js`.
public enum CommandCore {
    public static let defaultHabitMinute = 8 * 60
    public static let dayMinutes = 24 * 60

    public static let slashNames: [String] = [
        "articles", "clock", "habits", "help", "home", "keybindings",
        "notes", "podcasts", "pull", "push", "settings", "stocks",
        "tasks", "videos", "weather",
    ]

    private static let slashAliases: [String: String] = [
        "habit": "habits",
        "note": "notes",
        "stock": "stocks",
        "podcast": "podcasts",
        "pods": "podcasts",
        "article": "articles",
        "video": "videos",
        "setting": "settings",
        "backup": "settings",
        "todo": "tasks",
        "todos": "tasks",
        "ai": "chat",
        "ask": "chat",
        "chat": "chat",
        "keys": "keybindings",
        "shortcuts": "keybindings",
        "keybinding": "keybindings",
        "bindings": "keybindings",
    ]

    private static let mathCharsRegex = try! NSRegularExpression(pattern: "^[0-9.\\s+\\-*/()]+$")
    private static let mathOpRegex = try! NSRegularExpression(pattern: "[+\\-*/]")
    private static let habitIntervalRegex = try! NSRegularExpression(
        pattern: "\\bevery\\s+(\\d+)\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b",
        options: .caseInsensitive
    )
    private static let habitNamedRegex = try! NSRegularExpression(
        pattern: "(?<![A-Za-z0-9])(noon|midday|midnight)\\b",
        options: .caseInsensitive
    )
    private static let habitAmPmRegex = try! NSRegularExpression(
        pattern: "(?<![A-Za-z0-9])(\\d{1,2})(?::([0-5]\\d))?\\s*(am|pm|a|p)\\b",
        options: .caseInsensitive
    )
    private static let habitColonRegex = try! NSRegularExpression(
        pattern: "(?<![A-Za-z0-9])([01]?\\d|2[0-3]):([0-5]\\d)\\b"
    )
    private static let habitCompactRegex = try! NSRegularExpression(
        pattern: "(?<![A-Za-z0-9])(\\d{3,4})\\b"
    )
    private static let habitDailyWordRegex = try! NSRegularExpression(
        pattern: "\\b(?:daily|every\\s+day|everyday)\\b",
        options: .caseInsensitive
    )
    private static let habitFillerRegex = try! NSRegularExpression(
        pattern: "\\b(?:starting at|starts at|from|at|and|daily|every\\s+day|everyday)\\b|[,]+",
        options: .caseInsensitive
    )

    // MARK: - Slash Routing & Command Classification

    public static func slashCommand(_ query: String) -> String {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return "" }
        if let aliased = slashAliases[q] { return aliased }
        if slashNames.contains(q) { return q }
        let hits = slashNames.filter { $0.hasPrefix(q) }
        return hits.count == 1 ? hits[0] : ""
    }

    public static func classifyCommand(_ raw: String) -> CommandIntent {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .empty }

        if trimmed.hasPrefix("/") {
            let token = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            let resolved = slashCommand(token)
            return resolved.isEmpty ? .route(token.lowercased()) : .route(resolved)
        }
        if trimmed.hasPrefix("?") {
            let question = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            return .ask(question)
        }
        if trimmed.hasPrefix("=") {
            let expr = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            let result = evaluateMath(expr)
            if !result.isEmpty {
                return .math(expression: expr, result: result)
            }
            return .task(trimmed)
        }
        let mathResult = evaluateMath(trimmed)
        if !mathResult.isEmpty {
            return .math(expression: trimmed, result: mathResult)
        }
        return .task(trimmed)
    }

    // MARK: - Safe Math Evaluator

    public static func looksLikeMath(_ text: String) -> Bool {
        let compact = simplified(text)
        guard compact.count >= 3 else { return false }
        let ns = compact as NSString
        let full = NSRange(location: 0, length: ns.length)
        guard mathCharsRegex.firstMatch(in: compact, range: full) != nil else { return false }
        return mathOpRegex.firstMatch(in: compact, range: full) != nil
    }

    public static func evaluateMath(_ text: String) -> String {
        guard looksLikeMath(text) else { return "" }
        var parser = MathParser(text: simplified(text))
        let value = parser.parseExpr()
        parser.skip()
        guard parser.ok, parser.index == parser.chars.count, value.isFinite else { return "" }

        if abs(value) < 1e15 {
            let rounded = value.rounded()
            if abs(value - rounded) <= 1e-12 * max(1.0, abs(value)) {
                return String(Int64(rounded))
            }
        }
        return String(format: "%.12g", value)
    }

    private struct MathParser {
        let chars: [Character]
        var index: Int = 0
        var ok: Bool = true

        init(text: String) {
            self.chars = Array(text)
        }

        func peek() -> Character? {
            index < chars.count ? chars[index] : nil
        }

        mutating func skip() {
            while let c = peek(), c.isWhitespace {
                index += 1
            }
        }

        mutating func parseExpr() -> Double {
            var value = parseTerm()
            while ok {
                skip()
                if peek() == "+" {
                    index += 1
                    value += parseTerm()
                } else if peek() == "-" {
                    index += 1
                    value -= parseTerm()
                } else {
                    break
                }
            }
            return value
        }

        mutating func parseTerm() -> Double {
            var value = parseFactor()
            while ok {
                skip()
                if peek() == "*" {
                    index += 1
                    value *= parseFactor()
                } else if peek() == "/" {
                    index += 1
                    let right = parseFactor()
                    if right == 0 {
                        ok = false
                        return 0
                    }
                    value /= right
                } else {
                    break
                }
            }
            return value
        }

        mutating func parseFactor() -> Double {
            skip()
            if peek() == "(" {
                index += 1
                let value = parseExpr()
                skip()
                if peek() != ")" {
                    ok = false
                } else {
                    index += 1
                }
                return value
            }
            if peek() == "-" {
                index += 1
                return -parseFactor()
            }
            let start = index
            while let c = peek(), (c.isASCII && c.isNumber) || c == "." {
                index += 1
            }
            if start == index {
                ok = false
                return 0
            }
            let token = String(chars[start..<index])
            guard let parsed = Double(token) else {
                ok = false
                return 0
            }
            return parsed
        }
    }

    // MARK: - Habit Schedule Parser & Formatter

    public static func parseHabit(_ raw: String) -> HabitDraft? {
        let text = simplified(raw)
        guard !text.isEmpty else { return nil }
        let ns = text as NSString
        let full = NSRange(location: 0, length: ns.length)

        if let hit = habitIntervalRegex.firstMatch(in: text, range: full) {
            let count = Int(ns.substring(with: hit.range(at: 1))) ?? 0
            let unit = ns.substring(with: hit.range(at: 2)).lowercased()
            let minutes = unit.hasPrefix("h") ? count * 60 : count
            guard minutes > 0, minutes <= dayMinutes, dayMinutes % minutes == 0 else { return nil }
            let after = ns.substring(from: hit.range.location + hit.range.length)
            let afterClocks = clocksIn(after)
            let withoutInterval = ns.substring(to: hit.range.location) + after
            let name = cleanHabitName(withoutInterval)
            guard !name.isEmpty else { return nil }
            return HabitDraft(
                name: name,
                kind: "interval",
                everyMinutes: minutes,
                times: [afterClocks.first ?? defaultHabitMinute]
            )
        }

        let times = clocksIn(text)
        if times.count >= 2 {
            let name = cleanHabitName(text)
            guard !name.isEmpty else { return nil }
            let unique = Array(Set(times)).sorted()
            return HabitDraft(name: name, kind: "times", everyMinutes: 0, times: unique)
        }

        if habitDailyWordRegex.firstMatch(in: text, range: full) != nil || times.count == 1 {
            let name = cleanHabitName(text)
            guard !name.isEmpty else { return nil }
            return HabitDraft(name: name, kind: "daily", everyMinutes: 0, times: [times.first ?? defaultHabitMinute])
        }
        return nil
    }

    public static func formatHabitMinute(_ minute: Int) -> String {
        let clamped = ((minute % dayMinutes) + dayMinutes) % dayMinutes
        let h24 = clamped / 60
        let m = clamped % 60
        let ap = h24 < 12 ? "am" : "pm"
        let h = h24 % 12 == 0 ? 12 : h24 % 12
        return m == 0 ? "\(h)\(ap)" : String(format: "%d:%02d%@", h, m, ap)
    }

    public static func formatHabitSchedule(_ draft: HabitDraft) -> String {
        if draft.kind == "daily" {
            let minute = draft.times.first ?? defaultHabitMinute
            return minute == defaultHabitMinute ? "daily" : "daily at \(formatHabitMinute(minute))"
        }
        if draft.kind == "interval" {
            return draft.everyMinutes % 60 == 0
                ? "every \(draft.everyMinutes / 60) hours"
                : "every \(draft.everyMinutes) minutes"
        }
        return draft.times.map(formatHabitMinute).joined(separator: " and ")
    }

    public static func formatHabitPhrase(_ draft: HabitDraft) -> String {
        if draft.kind == "daily" {
            let minute = draft.times.first ?? defaultHabitMinute
            return minute == defaultHabitMinute
                ? "\(draft.name) daily"
                : "\(draft.name) daily at \(formatHabitMinute(minute))"
        }
        if draft.kind == "interval" {
            let gap = draft.everyMinutes % 60 == 0
                ? "every \(draft.everyMinutes / 60) hours"
                : "every \(draft.everyMinutes) minutes"
            let start = draft.times.first ?? defaultHabitMinute
            return start == defaultHabitMinute
                ? "\(draft.name) \(gap)"
                : "\(draft.name) \(gap) starting at \(formatHabitMinute(start))"
        }
        return "\(draft.name) \(draft.times.map(formatHabitMinute).joined(separator: " and "))"
    }

    // MARK: - Internal Habit Helpers

    private struct ClockHit {
        let minute: Int
        let start: Int
        let end: Int
    }

    private static func clockHits(_ text: String) -> [ClockHit] {
        var found: [ClockHit] = []
        let ns = text as NSString
        let full = NSRange(location: 0, length: ns.length)

        for m in habitNamedRegex.matches(in: text, range: full) {
            let word = ns.substring(with: m.range(at: 1)).lowercased()
            let minute = word == "midnight" ? 0 : 12 * 60
            found.append(ClockHit(minute: minute, start: m.range.location, end: m.range.location + m.range.length))
        }
        for m in habitAmPmRegex.matches(in: text, range: full) {
            var hour = Int(ns.substring(with: m.range(at: 1))) ?? -1
            let minStr = m.range(at: 2).location == NSNotFound ? "" : ns.substring(with: m.range(at: 2))
            let minute = minStr.isEmpty ? 0 : (Int(minStr) ?? -1)
            let ap = ns.substring(with: m.range(at: 3)).lowercased()
            guard hour >= 1, hour <= 12, minute >= 0, minute <= 59 else { continue }
            if hour == 12 { hour = 0 }
            if ap.hasPrefix("p") { hour += 12 }
            found.append(ClockHit(minute: hour * 60 + minute, start: m.range.location, end: m.range.location + m.range.length))
        }
        for m in habitColonRegex.matches(in: text, range: full) {
            guard let hour = Int(ns.substring(with: m.range(at: 1))),
                  let minute = Int(ns.substring(with: m.range(at: 2))),
                  hour <= 23, minute <= 59
            else { continue }
            found.append(ClockHit(minute: hour * 60 + minute, start: m.range.location, end: m.range.location + m.range.length))
        }
        for m in habitCompactRegex.matches(in: text, range: full) {
            let raw = ns.substring(with: m.range(at: 1))
            let hour = Int(raw.count == 3 ? raw.prefix(1) : raw.prefix(2)) ?? 99
            let minute = Int(raw.suffix(2)) ?? 99
            guard hour <= 23, minute <= 59 else { continue }
            found.append(ClockHit(minute: hour * 60 + minute, start: m.range.location, end: m.range.location + m.range.length))
        }

        found.sort { a, b in
            if a.start != b.start { return a.start < b.start }
            return a.end > b.end
        }
        var kept: [ClockHit] = []
        for hit in found {
            let overlaps = kept.contains { prev in prev.start <= hit.end - 1 && hit.start <= prev.end - 1 }
            if !overlaps { kept.append(hit) }
        }
        return kept
    }

    private static func clocksIn(_ text: String) -> [Int] {
        clockHits(text).map(\.minute)
    }

    private static func cleanHabitName(_ raw: String) -> String {
        let hits = clockHits(raw)
        let mutable = NSMutableString(string: raw)
        for hit in hits.reversed() {
            mutable.deleteCharacters(in: NSRange(location: hit.start, length: hit.end - hit.start))
        }
        let cleaned = habitFillerRegex.stringByReplacingMatches(
            in: mutable as String,
            range: NSRange(location: 0, length: mutable.length),
            withTemplate: " "
        )
        return simplified(cleaned)
    }

    private static func simplified(_ text: String) -> String {
        text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }
}
