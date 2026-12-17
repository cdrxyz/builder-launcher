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
    public let startDate: String

    public init(name: String, kind: String, everyMinutes: Int, times: [Int], startDate: String = "") {
        self.name = name
        self.kind = kind
        self.everyMinutes = everyMinutes
        self.times = times
        self.startDate = startDate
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
    private static let habitIsoDateRegex = try! NSRegularExpression(
        pattern: "\\b(?:(?:starting|starts|from|on)\\s+)?(\\d{4})-(\\d{2})-(\\d{2})\\b",
        options: .caseInsensitive
    )
    private static let habitIsoDateExactRegex = try! NSRegularExpression(
        pattern: "^(\\d{4})-(\\d{2})-(\\d{2})$"
    )
    private static let habitIntervalRegex = try! NSRegularExpression(
        pattern: "\\bevery\\s+(\\d+)\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b",
        options: .caseInsensitive
    )
    private static let habitYearlyWordRegex = try! NSRegularExpression(
        pattern: "\\b(?:yearly|annually|annual|(?:every(?:\\s+1)?|each|once\\s+a)\\s+year)\\b",
        options: .caseInsensitive
    )
    private static let habitMonthDayRegex = try! NSRegularExpression(
        pattern: "\\b(?:(?:every|on)\\s+(?:the\\s+)?)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b",
        options: .caseInsensitive
    )
    private static let habitEveryMonthDayRegex = try! NSRegularExpression(
        pattern: "\\bevery\\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b",
        options: .caseInsensitive
    )
    private static let habitMonthlyWordRegex = try! NSRegularExpression(
        pattern: "\\b(?:monthly|(?:every(?:\\s+1)?|each|once\\s+a)\\s+month)\\b",
        options: .caseInsensitive
    )
    private static let habitMonthlyOrdinalRegex = try! NSRegularExpression(
        pattern: "\\b(?:(?:every|on)\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?:\\s+of\\s+(?:every|each|the)\\s+month)?\\b",
        options: .caseInsensitive
    )
    private static let habitMonthlyOnDayRegex = try! NSRegularExpression(
        pattern: "\\bon\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of\\s+(?:every|each|the)\\s+month)?\\b(?!\\s*(?:am|pm|a|p|:)\\b)",
        options: .caseInsensitive
    )
    private static let habitMonthlyEveryOrdRegex = try! NSRegularExpression(
        pattern: "\\bevery\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?:\\s+of\\s+(?:every|each|the)\\s+month)?\\b",
        options: .caseInsensitive
    )
    private static let habitMonthlyOfMonthRegex = try! NSRegularExpression(
        pattern: "\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\s+of\\s+(?:every|each|the)\\s+month\\b",
        options: .caseInsensitive
    )
    private static let habitWeeklyWordRegex = try! NSRegularExpression(
        pattern: "\\b(?:weekly|(?:every(?:\\s+1)?|each|once\\s+a)\\s+week)\\b",
        options: .caseInsensitive
    )
    private static let habitWeeklyDayRegex = try! NSRegularExpression(
        pattern: "\\b(?:(?:every|on)\\s+)?(mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)\\b",
        options: .caseInsensitive
    )
    private static let habitEveryWeekdayRegex = try! NSRegularExpression(
        pattern: "\\bevery\\s+(mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)\\b",
        options: .caseInsensitive
    )
    private static let habitOnPluralWeekdayRegex = try! NSRegularExpression(
        pattern: "\\bon\\s+(mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\\b",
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
        pattern: "\\b(?:daily|everyday|(?:every(?:\\s+1)?|each|once\\s+a)\\s+day)\\b",
        options: .caseInsensitive
    )
    private static let habitFillerRegex = try! NSRegularExpression(
        pattern: "\\b(?:starting at|starts at|from|at|and|daily|everyday|(?:every(?:\\s+1)?|each|once\\s+a)\\s+day)\\b|[,]+",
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

    // MARK: - Habit Date Helpers

    public struct HabitDateParts: Equatable, Hashable, Sendable {
        public let year: Int
        public let month: Int
        public let day: Int

        public init(year: Int, month: Int, day: Int) {
            self.year = year
            self.month = month
            self.day = day
        }

        public var isoString: String {
            String(format: "%04d-%02d-%02d", year, month, day)
        }
    }

    private static let weekdayNames = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    private static let shortMonthNames = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    public static func isSingleSlotHabitKind(_ kind: String) -> Bool {
        let lower = kind.lowercased()
        return lower == "daily" || lower == "weekly" || lower == "monthly" || lower == "yearly"
    }

    public static func daysInMonth(year: Int, month: Int) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        guard let date = cal.date(from: DateComponents(year: year, month: month, day: 1)),
              let range = cal.range(of: .day, in: .month, for: date)
        else { return 30 }
        return range.count
    }

    /// ISO weekday: 1 = Monday ... 7 = Sunday.
    public static func isoWeekday(year: Int, month: Int, day: Int) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        guard let date = cal.date(from: DateComponents(year: year, month: month, day: day)) else { return 1 }
        let wd = cal.component(.weekday, from: date) // 1 = Sun, 2 = Mon, ..., 7 = Sat
        return wd == 1 ? 7 : wd - 1
    }

    public static func weekdayName(_ isoDow: Int) -> String {
        (1...7).contains(isoDow) ? weekdayNames[isoDow] : ""
    }

    public static func shortMonthName(_ month: Int) -> String {
        (1...12).contains(month) ? shortMonthNames[month] : ""
    }

    public static func ordinalDay(_ day: Int) -> String {
        let mod100 = day % 100
        let suffix: String
        if mod100 >= 11 && mod100 <= 13 {
            suffix = "th"
        } else {
            switch day % 10 {
            case 1: suffix = "st"
            case 2: suffix = "nd"
            case 3: suffix = "rd"
            default: suffix = "th"
            }
        }
        return "\(day)\(suffix)"
    }

    public static func parseIsoDate(_ raw: String) -> HabitDateParts? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let ns = trimmed as NSString
        guard let hit = habitIsoDateExactRegex.firstMatch(in: trimmed, range: NSRange(location: 0, length: ns.length)) else {
            return nil
        }
        guard let y = Int(ns.substring(with: hit.range(at: 1))),
              let m = Int(ns.substring(with: hit.range(at: 2))),
              let d = Int(ns.substring(with: hit.range(at: 3))),
              (1...12).contains(m),
              (1...daysInMonth(year: y, month: m)).contains(d)
        else { return nil }
        return HabitDateParts(year: y, month: m, day: d)
    }

    public static func habitMatchesDate(
        kind: String,
        startDate: String,
        createdAtDate: HabitDateParts,
        date: HabitDateParts
    ) -> Bool {
        let explicit = parseIsoDate(startDate)
        if let exp = explicit, compareDateParts(date, exp) < 0 {
            return false
        }
        let anchor = explicit ?? createdAtDate
        switch kind.lowercased() {
        case "weekly":
            return isoWeekday(year: date.year, month: date.month, day: date.day)
                == isoWeekday(year: anchor.year, month: anchor.month, day: anchor.day)
        case "monthly":
            return date.day == min(anchor.day, daysInMonth(year: date.year, month: date.month))
        case "yearly":
            return date.month == anchor.month
                && date.day == min(anchor.day, daysInMonth(year: date.year, month: date.month))
        default:
            return true
        }
    }

    private static func compareDateParts(_ a: HabitDateParts, _ b: HabitDateParts) -> Int {
        if a.year != b.year { return a.year - b.year }
        if a.month != b.month { return a.month - b.month }
        return a.day - b.day
    }

    private static func addDays(_ parts: HabitDateParts, delta: Int) -> HabitDateParts {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let base = cal.date(from: DateComponents(year: parts.year, month: parts.month, day: parts.day))!
        let next = cal.date(byAdding: .day, value: delta, to: base)!
        let c = cal.dateComponents([.year, .month, .day], from: next)
        return HabitDateParts(year: c.year!, month: c.month!, day: c.day!)
    }

    private static func shiftMonth(year: Int, month: Int, delta: Int) -> (Int, Int) {
        let total = year * 12 + (month - 1) + delta
        let y = Int(floor(Double(total) / 12.0))
        let m = ((total % 12) + 12) % 12 + 1
        return (y, m)
    }

    private static func parseMonthToken(_ raw: String) -> Int {
        let key = String(raw.prefix(3)).lowercased()
        if let idx = shortMonthNames.firstIndex(where: { $0.lowercased() == key }), idx > 0 {
            return idx
        }
        return 0
    }

    private static func maxMonthDay(_ month: Int) -> Int {
        if month == 2 { return 29 }
        if [4, 6, 9, 11].contains(month) { return 30 }
        return 31
    }

    private static func parseWeekdayToken(_ raw: String) -> Int {
        let key = String(raw.prefix(3)).lowercased()
        if let idx = weekdayNames.firstIndex(where: { String($0.prefix(3)).lowercased() == key }), idx > 0 {
            return idx
        }
        return 0
    }

    private static func nextWeeklyDate(today: HabitDateParts, targetDow: Int) -> HabitDateParts {
        let todayDow = isoWeekday(year: today.year, month: today.month, day: today.day)
        let diff = (targetDow - todayDow + 7) % 7
        return addDays(today, delta: diff)
    }

    private static func nextMonthlyDate(today: HabitDateParts, day: Int) -> HabitDateParts {
        let maxThis = daysInMonth(year: today.year, month: today.month)
        if day <= maxThis {
            let cand = HabitDateParts(year: today.year, month: today.month, day: day)
            if compareDateParts(cand, today) >= 0 { return cand }
            let (ny, nm) = shiftMonth(year: today.year, month: today.month, delta: 1)
            if day <= daysInMonth(year: ny, month: nm) {
                return HabitDateParts(year: ny, month: nm, day: day)
            }
            return cand
        }
        let (py, pm) = shiftMonth(year: today.year, month: today.month, delta: -1)
        return HabitDateParts(year: py, month: pm, day: min(day, daysInMonth(year: py, month: pm)))
    }

    private static func nextYearlyDate(today: HabitDateParts, month: Int, day: Int) -> HabitDateParts {
        if month == 2 && day == 29 {
            for y in today.year...(today.year + 8) {
                if daysInMonth(year: y, month: 2) == 29 {
                    let cand = HabitDateParts(year: y, month: 2, day: 29)
                    if compareDateParts(cand, today) >= 0 { return cand }
                }
            }
        }
        let thisYear = HabitDateParts(year: today.year, month: month, day: day)
        return compareDateParts(thisYear, today) >= 0 ? thisYear : HabitDateParts(year: today.year + 1, month: month, day: day)
    }

    private static func removeMatch(_ text: String, _ hit: NSTextCheckingResult) -> String {
        let ns = text as NSString
        return ns.substring(to: hit.range.location) + ns.substring(from: hit.range.location + hit.range.length)
    }

    // MARK: - Habit Schedule Parser & Formatter

    public static func parseHabit(
        _ raw: String,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> HabitDraft? {
        let text = simplified(raw)
        guard !text.isEmpty else { return nil }
        let comps = calendar.dateComponents([.year, .month, .day], from: now)
        let today = HabitDateParts(year: comps.year ?? 2026, month: comps.month ?? 1, day: comps.day ?? 1)

        var explicitDate: HabitDateParts? = nil
        var work = text
        let workNs0 = work as NSString
        if let isoHit = habitIsoDateRegex.firstMatch(in: work, range: NSRange(location: 0, length: workNs0.length)) {
            let isoText = "\(workNs0.substring(with: isoHit.range(at: 1)))-\(workNs0.substring(with: isoHit.range(at: 2)))-\(workNs0.substring(with: isoHit.range(at: 3)))"
            if let parsed = parseIsoDate(isoText) {
                explicitDate = parsed
                work = simplified(removeMatch(work, isoHit))
            }
        }
        let explicitIso = explicitDate?.isoString ?? ""

        let ns = work as NSString
        let full = NSRange(location: 0, length: ns.length)

        if let hit = habitIntervalRegex.firstMatch(in: work, range: full) {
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
                times: [afterClocks.first ?? defaultHabitMinute],
                startDate: explicitIso
            )
        }

        // Yearly
        let yearlyWord = habitYearlyWordRegex.firstMatch(in: work, range: full)
        let everyMonthDay = habitEveryMonthDayRegex.firstMatch(in: work, range: full)
        if yearlyWord != nil || everyMonthDay != nil {
            var rest = yearlyWord.map { removeMatch(work, $0) } ?? work
            var month = 0
            var day = 0
            let restNs = rest as NSString
            if let mdHit = habitMonthDayRegex.firstMatch(in: rest, range: NSRange(location: 0, length: restNs.length)) {
                let pm = parseMonthToken(restNs.substring(with: mdHit.range(at: 1)))
                let pd = Int(restNs.substring(with: mdHit.range(at: 2))) ?? 0
                if (1...12).contains(pm), (1...maxMonthDay(pm)).contains(pd) {
                    month = pm
                    day = pd
                    rest = removeMatch(rest, mdHit)
                }
            }
            if yearlyWord != nil || month >= 1 {
                let minute = clocksIn(rest).first ?? defaultHabitMinute
                let name = cleanHabitName(rest)
                guard !name.isEmpty else { return nil }
                let start = explicitDate ?? (month >= 1 ? nextYearlyDate(today: today, month: month, day: day) : today)
                return HabitDraft(name: name, kind: "yearly", everyMinutes: 0, times: [minute], startDate: start.isoString)
            }
        }

        // Monthly
        let monthlyWord = habitMonthlyWordRegex.firstMatch(in: work, range: full)
        let monthlyStanding = monthlyWord == nil
            ? (habitMonthlyEveryOrdRegex.firstMatch(in: work, range: full) ?? habitMonthlyOfMonthRegex.firstMatch(in: work, range: full))
            : nil
        if monthlyWord != nil || monthlyStanding != nil {
            var rest = monthlyWord.map { removeMatch(work, $0) } ?? work
            var day = 0
            let restNs = rest as NSString
            let dayHit: NSTextCheckingResult? = monthlyWord != nil
                ? (habitMonthlyOrdinalRegex.firstMatch(in: rest, range: NSRange(location: 0, length: restNs.length))
                    ?? habitMonthlyOnDayRegex.firstMatch(in: rest, range: NSRange(location: 0, length: restNs.length)))
                : monthlyStanding
            if let dh = dayHit {
                let srcNs = (monthlyWord != nil ? rest : work) as NSString
                let pd = Int(srcNs.substring(with: dh.range(at: 1))) ?? 0
                if (1...31).contains(pd) {
                    day = pd
                    rest = removeMatch(rest, dh)
                }
            }
            if monthlyWord != nil || (1...31).contains(day) {
                let minute = clocksIn(rest).first ?? defaultHabitMinute
                let name = cleanHabitName(rest)
                guard !name.isEmpty else { return nil }
                let start = explicitDate ?? (day >= 1 ? nextMonthlyDate(today: today, day: day) : today)
                return HabitDraft(name: name, kind: "monthly", everyMinutes: 0, times: [minute], startDate: start.isoString)
            }
        }

        // Weekly
        let weeklyWord = habitWeeklyWordRegex.firstMatch(in: work, range: full)
        let weeklyStanding = weeklyWord == nil
            ? (habitEveryWeekdayRegex.firstMatch(in: work, range: full) ?? habitOnPluralWeekdayRegex.firstMatch(in: work, range: full))
            : nil
        if weeklyWord != nil || weeklyStanding != nil {
            var rest = weeklyWord.map { removeMatch(work, $0) } ?? work
            var dow = 0
            let restNs = rest as NSString
            let dayHit = weeklyWord != nil
                ? habitWeeklyDayRegex.firstMatch(in: rest, range: NSRange(location: 0, length: restNs.length))
                : weeklyStanding
            if let dh = dayHit {
                let srcNs = (weeklyWord != nil ? rest : work) as NSString
                let parsed = parseWeekdayToken(srcNs.substring(with: dh.range(at: 1)))
                if (1...7).contains(parsed) {
                    dow = parsed
                    rest = removeMatch(rest, dh)
                }
            }
            let minute = clocksIn(rest).first ?? defaultHabitMinute
            let name = cleanHabitName(rest)
            guard !name.isEmpty else { return nil }
            let start = explicitDate ?? (dow >= 1 ? nextWeeklyDate(today: today, targetDow: dow) : today)
            return HabitDraft(name: name, kind: "weekly", everyMinutes: 0, times: [minute], startDate: start.isoString)
        }

        let times = clocksIn(work)
        if times.count >= 2 {
            let name = cleanHabitName(work)
            guard !name.isEmpty else { return nil }
            let unique = Array(Set(times)).sorted()
            return HabitDraft(name: name, kind: "times", everyMinutes: 0, times: unique, startDate: explicitIso)
        }

        if habitDailyWordRegex.firstMatch(in: work, range: full) != nil || times.count == 1 {
            let name = cleanHabitName(work)
            guard !name.isEmpty else { return nil }
            return HabitDraft(name: name, kind: "daily", everyMinutes: 0, times: [times.first ?? defaultHabitMinute], startDate: explicitIso)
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
        if draft.kind == "weekly" {
            let minute = draft.times.first ?? defaultHabitMinute
            let base: String
            if let anchor = parseIsoDate(draft.startDate) {
                base = "weekly on \(weekdayName(isoWeekday(year: anchor.year, month: anchor.month, day: anchor.day)))"
            } else {
                base = "weekly"
            }
            return minute == defaultHabitMinute ? base : "\(base) at \(formatHabitMinute(minute))"
        }
        if draft.kind == "monthly" {
            let minute = draft.times.first ?? defaultHabitMinute
            let base: String
            if let anchor = parseIsoDate(draft.startDate) {
                base = "monthly on the \(ordinalDay(anchor.day))"
            } else {
                base = "monthly"
            }
            return minute == defaultHabitMinute ? base : "\(base) at \(formatHabitMinute(minute))"
        }
        if draft.kind == "yearly" {
            let minute = draft.times.first ?? defaultHabitMinute
            let base: String
            if let anchor = parseIsoDate(draft.startDate) {
                base = "yearly on \(shortMonthName(anchor.month)) \(anchor.day)"
            } else {
                base = "yearly"
            }
            return minute == defaultHabitMinute ? base : "\(base) at \(formatHabitMinute(minute))"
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
        if draft.kind == "weekly" || draft.kind == "monthly" || draft.kind == "yearly" {
            return "\(draft.name) \(formatHabitSchedule(draft))"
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
