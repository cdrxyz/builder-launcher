import BuilderCore
import Foundation

enum Route: Equatable, Hashable {
    case home
    case tasks
    case habits
    case notes
    case noteDetail(String)
    case videos
    case videoDetail(String)
    case reads
    case articleDetail(String)
    case podcasts
    case podcastShow(String)
    case chat
    case weather
    case stocks
    case timers
    case settings

    var title: String {
        switch self {
        case .home: return "Builder"
        case .tasks: return "Tasks"
        case .habits: return "Habits"
        case .notes: return "Notes"
        case .noteDetail: return "Note"
        case .videos: return "Videos"
        case .videoDetail: return "Video"
        case .reads: return "Read"
        case .articleDetail: return "Article"
        case .podcasts: return "Podcasts"
        case .podcastShow: return "Show"
        case .chat: return "AI"
        case .weather: return "Weather"
        case .stocks: return "Stocks"
        case .timers: return "Timers"
        case .settings: return "Settings"
        }
    }
}

struct ProviderOption: Identifiable, Hashable {
    let id: String
    let label: String
    let defaultModel: String
    let needsBaseUrl: Bool

    static let all: [ProviderOption] = [
        ProviderOption(id: "HERMES", label: "Hermes", defaultModel: "default", needsBaseUrl: true),
        ProviderOption(id: "XAI", label: "xAI", defaultModel: "grok-4.6", needsBaseUrl: false),
        ProviderOption(id: "OPENAI", label: "OpenAI", defaultModel: "gpt-4o", needsBaseUrl: false),
        ProviderOption(id: "ANTHROPIC", label: "Anthropic", defaultModel: "claude-sonnet-4-5", needsBaseUrl: false),
        ProviderOption(id: "GEMINI", label: "Gemini", defaultModel: "gemini-2.5-flash", needsBaseUrl: false),
        ProviderOption(id: "GROQ", label: "Groq", defaultModel: "llama-3.3-70b-versatile", needsBaseUrl: false),
        ProviderOption(id: "OPENROUTER", label: "OpenRouter", defaultModel: "openrouter/auto", needsBaseUrl: false),
        ProviderOption(id: "DEEPSEEK", label: "DeepSeek", defaultModel: "deepseek-chat", needsBaseUrl: false),
        ProviderOption(id: "MISTRAL", label: "Mistral", defaultModel: "mistral-small-latest", needsBaseUrl: false),
        ProviderOption(id: "OLLAMA", label: "Ollama (LAN)", defaultModel: "llama3.2", needsBaseUrl: true),
        ProviderOption(id: "LMSTUDIO", label: "LM Studio (LAN)", defaultModel: "local-model", needsBaseUrl: true),
        ProviderOption(id: "GENERIC", label: "OpenAI API", defaultModel: "gpt-4o", needsBaseUrl: true),
    ]

    static func option(for id: String) -> ProviderOption {
        let upper = id.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        return all.first(where: { $0.id == upper }) ?? all[1]
    }
}

struct HermesProbeResult: Equatable, Sendable {
    let ok: Bool
    let mode: String
    let status: Int
    let message: String
    let webUrl: String
    let apiBase: String
}

struct ArticleFetchResult: Equatable, Sendable {
    let url: String
    let title: String
    let publication: String
    let text: String
}

struct PodcastSearchHit: Identifiable, Equatable, Sendable {
    var id: String { feedUrl }
    let title: String
    let author: String
    let feedUrl: String
    let artworkUrl: String
}

struct PodcastEpisodeItem: Identifiable, Equatable, Sendable {
    let id: String
    let showFeedUrl: String
    let showTitle: String
    let title: String
    let audioUrl: String
    let publishedAt: Int64
    let durationSec: Int
    let summary: String
    let artworkUrl: String
}

struct PodcastParsedFeed: Equatable, Sendable {
    let title: String
    let author: String
    let artworkUrl: String
    let episodes: [PodcastEpisodeItem]
}

struct WeatherCity: Identifiable, Equatable, Sendable {
    var id: String { "\(name)-\(lat)-\(lon)" }
    let name: String
    let admin: String
    let country: String
    let lat: Double
    let lon: Double

    var label: String {
        let parts = [name, admin, country].filter { !$0.isEmpty }
        return parts.joined(separator: ", ")
    }
}

struct WeatherHourly: Identifiable, Equatable, Sendable {
    var id: String { time }
    let time: String
    let tempC: Double
    let code: Int
    let precipProb: Int
}

struct WeatherDaily: Identifiable, Equatable, Sendable {
    var id: String { date }
    let date: String
    let code: Int
    let maxC: Double
    let minC: Double
    let precipProb: Int
    let sunrise: String
    let sunset: String
    let uvMax: Double
}

struct WeatherSnapshot: Equatable, Sendable {
    let cityName: String
    let tempC: Double
    let apparentC: Double
    let code: Int
    let humidity: Int
    let windKmh: Double
    let uvIndex: Double
    let aqiUs: Int?
    let sunrise: String
    let sunset: String
    let hourly: [WeatherHourly]
    let daily: [WeatherDaily]
    let fetchedAt: Date
}

struct StockSearchHit: Identifiable, Equatable, Sendable {
    var id: String { symbol }
    let symbol: String
    let name: String
    let exchange: String
}

struct StockChartData: Equatable, Sendable {
    let symbol: String
    let name: String
    let currency: String
    let price: Double
    let previousClose: Double
    let points: [Double]
    let timestamps: [Int64]

    var change: Double {
        price - previousClose
    }

    var changePercent: Double {
        guard previousClose > 0 else { return 0 }
        return ((price - previousClose) / previousClose) * 100.0
    }
}

struct CountdownTimerItem: Identifiable, Codable, Equatable, Sendable {
    let id: String
    var label: String
    var totalSeconds: Int
    var endDate: Date?
    var remainingSeconds: Int

    var isRunning: Bool {
        if let endDate { return endDate > Date() }
        return false
    }

    func currentRemaining(at now: Date = Date()) -> Int {
        if let endDate {
            return max(0, Int(ceil(endDate.timeIntervalSince(now))))
        }
        return max(0, remainingSeconds)
    }
}

enum WeatherCodes {
    static func label(for code: Int) -> String {
        switch code {
        case 0: return "Clear"
        case 1: return "Mostly clear"
        case 2: return "Partly cloudy"
        case 3: return "Overcast"
        case 45, 48: return "Fog"
        case 51, 53, 55: return "Drizzle"
        case 56, 57: return "Freezing drizzle"
        case 61, 63, 65: return "Rain"
        case 66, 67: return "Freezing rain"
        case 71, 73, 75, 77: return "Snow"
        case 80, 81, 82: return "Showers"
        case 85, 86: return "Snow showers"
        case 95, 96, 99: return "Thunderstorm"
        default: return "Weather"
        }
    }

    static func symbol(for code: Int) -> String {
        switch code {
        case 0, 1: return "sun.max"
        case 2: return "cloud.sun"
        case 3: return "cloud"
        case 45, 48: return "cloud.fog"
        case 51...67, 80...82: return "cloud.rain"
        case 71...77, 85, 86: return "cloud.snow"
        case 95...99: return "cloud.bolt.rain"
        default: return "cloud"
        }
    }
}

/// Lightweight RSS 2.0 & Atom podcast feed parser using Foundation's XMLParser.
final class PodcastRssParser: NSObject, XMLParserDelegate {
    private let feedUrl: String
    private var channelTitle = ""
    private var channelAuthor = ""
    private var channelArtwork = ""
    private var episodes: [PodcastEpisodeItem] = []

    private var insideItem = false
    private var insideChannelImage = false
    private var currentTag = ""
    private var buffer = ""

    private var itemTitle = ""
    private var itemGuid = ""
    private var itemLink = ""
    private var itemAudioUrl = ""
    private var itemPubDate = ""
    private var itemDuration = ""
    private var itemSummary = ""
    private var itemArtwork = ""

    init(feedUrl: String) {
        self.feedUrl = feedUrl
    }

    static func parse(_ data: Data, feedUrl: String) -> PodcastParsedFeed {
        let helper = PodcastRssParser(feedUrl: feedUrl)
        let parser = XMLParser(data: data)
        parser.delegate = helper
        parser.parse()
        return PodcastParsedFeed(
            title: helper.channelTitle.isEmpty ? feedUrl : helper.channelTitle,
            author: helper.channelAuthor,
            artworkUrl: helper.channelArtwork,
            episodes: helper.episodes
        )
    }

    func parser(
        _ parser: XMLParser,
        didStartElement elementName: String,
        namespaceURI: String?,
        qualifiedName qName: String?,
        attributes attributeDict: [String: String] = [:]
    ) {
        let tag = elementName.lowercased()
        currentTag = tag
        buffer = ""

        if tag == "item" || tag == "entry" {
            insideItem = true
            itemTitle = ""
            itemGuid = ""
            itemLink = ""
            itemAudioUrl = ""
            itemPubDate = ""
            itemDuration = ""
            itemSummary = ""
            itemArtwork = ""
        } else if !insideItem && tag == "image" {
            insideChannelImage = true
        } else if tag == "enclosure", insideItem {
            if let url = attributeDict["url"], !url.isEmpty {
                itemAudioUrl = url
            }
        } else if tag == "link", insideItem {
            let rel = (attributeDict["rel"] ?? "").lowercased()
            let type = (attributeDict["type"] ?? "").lowercased()
            if let href = attributeDict["href"], !href.isEmpty {
                if rel == "enclosure" || type.hasPrefix("audio/") {
                    itemAudioUrl = href
                } else if itemLink.isEmpty {
                    itemLink = href
                }
            }
        } else if tag == "itunes:image" || tag == "media:thumbnail" {
            if let href = attributeDict["href"] ?? attributeDict["url"], !href.isEmpty {
                if insideItem {
                    if itemArtwork.isEmpty { itemArtwork = href }
                } else {
                    if channelArtwork.isEmpty { channelArtwork = href }
                }
            }
        } else if tag == "media:content", insideItem {
            let type = (attributeDict["type"] ?? "").lowercased()
            if type.hasPrefix("audio/"), let url = attributeDict["url"], !url.isEmpty {
                itemAudioUrl = url
            }
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        buffer += string
    }

    func parser(
        _ parser: XMLParser,
        didEndElement elementName: String,
        namespaceURI: String?,
        qualifiedName qName: String?
    ) {
        let tag = elementName.lowercased()
        let text = buffer.trimmingCharacters(in: .whitespacesAndNewlines)

        if tag == "item" || tag == "entry" {
            if !itemAudioUrl.isEmpty {
                let epId = itemGuid.isEmpty ? itemAudioUrl : itemGuid
                let cleanTitle = itemTitle.isEmpty ? "Episode" : VideoCaptions.decodeEntities(itemTitle)
                let cleanSummary = stripHtmlSimple(VideoCaptions.decodeEntities(itemSummary))
                episodes.append(PodcastEpisodeItem(
                    id: epId,
                    showFeedUrl: feedUrl,
                    showTitle: channelTitle,
                    title: cleanTitle,
                    audioUrl: itemAudioUrl,
                    publishedAt: parseDateMs(itemPubDate),
                    durationSec: parseDurationSeconds(itemDuration),
                    summary: cleanSummary,
                    artworkUrl: itemArtwork.isEmpty ? channelArtwork : itemArtwork
                ))
            }
            insideItem = false
        } else if !insideItem && tag == "image" {
            insideChannelImage = false
        } else if insideItem {
            switch tag {
            case "title":
                if itemTitle.isEmpty { itemTitle = text }
            case "guid", "id":
                if itemGuid.isEmpty { itemGuid = text }
            case "link":
                if itemLink.isEmpty && !text.isEmpty { itemLink = text }
            case "pubdate", "published", "updated":
                if itemPubDate.isEmpty { itemPubDate = text }
            case "itunes:duration":
                if itemDuration.isEmpty { itemDuration = text }
            case "description", "summary", "itunes:summary", "content:encoded":
                if itemSummary.isEmpty && !text.isEmpty { itemSummary = text }
            default:
                break
            }
        } else {
            if insideChannelImage {
                if tag == "url" && channelArtwork.isEmpty { channelArtwork = text }
            } else {
                switch tag {
                case "title":
                    if channelTitle.isEmpty { channelTitle = VideoCaptions.decodeEntities(text) }
                case "itunes:author", "author", "managingeditor":
                    if channelAuthor.isEmpty { channelAuthor = VideoCaptions.decodeEntities(text) }
                default:
                    break
                }
            }
        }
        buffer = ""
    }

    private final class FeedDateParsers: @unchecked Sendable {
        private let lock = NSLock()
        private let iso = ISO8601DateFormatter()
        private let rfcFormatters: [DateFormatter]

        init() {
            let formats = [
                "EEE, dd MMM yyyy HH:mm:ss Z",
                "EEE, d MMM yyyy HH:mm:ss Z",
                "EEE, dd MMM yyyy HH:mm:ss zzz",
                "dd MMM yyyy HH:mm:ss Z",
            ]
            self.rfcFormatters = formats.map { fmt in
                let df = DateFormatter()
                df.locale = Locale(identifier: "en_US_POSIX")
                df.dateFormat = fmt
                return df
            }
        }

        func parseMs(_ raw: String) -> Int64 {
            lock.lock()
            defer { lock.unlock() }
            if let d = iso.date(from: raw) {
                return Int64((d.timeIntervalSince1970 * 1000.0).rounded())
            }
            for df in rfcFormatters {
                if let d = df.date(from: raw) {
                    return Int64((d.timeIntervalSince1970 * 1000.0).rounded())
                }
            }
            return 0
        }
    }

    private static let feedDateParsers = FeedDateParsers()
    private static let htmlTagRegex = try? NSRegularExpression(pattern: "<[^>]+>")

    private func parseDateMs(_ raw: String) -> Int64 {
        guard !raw.isEmpty else { return 0 }
        return Self.feedDateParsers.parseMs(raw)
    }

    private func parseDurationSeconds(_ raw: String) -> Int {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return 0 }
        if let direct = Int(trimmed) { return max(0, direct) }
        let parts = trimmed.split(separator: ":").compactMap { Int($0) }
        if parts.count == 2 { return parts[0] * 60 + parts[1] }
        if parts.count == 3 { return parts[0] * 3600 + parts[1] * 60 + parts[2] }
        return 0
    }

    private func stripHtmlSimple(_ raw: String) -> String {
        guard let re = Self.htmlTagRegex else { return raw }
        let ns = raw as NSString
        let stripped = re.stringByReplacingMatches(in: raw, range: NSRange(location: 0, length: ns.length), withTemplate: " ")
        return stripped.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }
}

struct WorldClockZonePreset: Identifiable, Hashable, Sendable {
    var id: String { zoneId }
    let label: String
    let zoneId: String

    static let common: [WorldClockZonePreset] = [
        WorldClockZonePreset(label: "UTC", zoneId: "UTC"),
        WorldClockZonePreset(label: "New York", zoneId: "America/New_York"),
        WorldClockZonePreset(label: "Toronto", zoneId: "America/Toronto"),
        WorldClockZonePreset(label: "Chicago", zoneId: "America/Chicago"),
        WorldClockZonePreset(label: "Denver", zoneId: "America/Denver"),
        WorldClockZonePreset(label: "Los Angeles", zoneId: "America/Los_Angeles"),
        WorldClockZonePreset(label: "Vancouver", zoneId: "America/Vancouver"),
        WorldClockZonePreset(label: "London", zoneId: "Europe/London"),
        WorldClockZonePreset(label: "Paris", zoneId: "Europe/Paris"),
        WorldClockZonePreset(label: "Berlin", zoneId: "Europe/Berlin"),
        WorldClockZonePreset(label: "Dubai", zoneId: "Asia/Dubai"),
        WorldClockZonePreset(label: "Mumbai", zoneId: "Asia/Kolkata"),
        WorldClockZonePreset(label: "Singapore", zoneId: "Asia/Singapore"),
        WorldClockZonePreset(label: "Hong Kong", zoneId: "Asia/Hong_Kong"),
        WorldClockZonePreset(label: "Tokyo", zoneId: "Asia/Tokyo"),
        WorldClockZonePreset(label: "Seoul", zoneId: "Asia/Seoul"),
        WorldClockZonePreset(label: "Sydney", zoneId: "Australia/Sydney"),
        WorldClockZonePreset(label: "Auckland", zoneId: "Pacific/Auckland"),
    ]
}

extension Dictionary where Key == String, Value == JsonValue {
    var stableId: String {
        if let s = self["id"]?.stringValue, !s.isEmpty { return s }
        if let s = self["channelId"]?.stringValue, !s.isEmpty { return s }
        if let s = self["feedUrl"]?.stringValue, !s.isEmpty { return s }
        if let s = self["symbol"]?.stringValue, !s.isEmpty { return s }
        if let s = self["zoneId"]?.stringValue, !s.isEmpty { return s }
        return ""
    }
}

enum TimeFormatters {
    private final class FormatterCache: @unchecked Sendable {
        private let lock = NSLock()
        private let shortDateFmt: DateFormatter
        private let shortDateTimeFmt: DateFormatter
        private let clockHHMMFmt: DateFormatter
        private let dayMonthFmt: DateFormatter
        private let minimalPeekFmt: DateFormatter
        private let zoneClockFmt: DateFormatter

        init() {
            let sd = DateFormatter()
            sd.dateFormat = "MMM d"
            self.shortDateFmt = sd

            let sdt = DateFormatter()
            sdt.dateFormat = "MMM d, HH:mm"
            self.shortDateTimeFmt = sdt

            let hm = DateFormatter()
            hm.dateFormat = "HH:mm"
            self.clockHHMMFmt = hm

            let dm = DateFormatter()
            dm.dateFormat = "EEEE, MMM d"
            self.dayMonthFmt = dm

            let mp = DateFormatter()
            mp.dateFormat = "EEEE,\nMMMM d"
            self.minimalPeekFmt = mp

            let zc = DateFormatter()
            zc.dateFormat = "HH:mm"
            self.zoneClockFmt = zc
        }

        func shortDate(_ date: Date) -> String {
            lock.lock(); defer { lock.unlock() }
            return shortDateFmt.string(from: date)
        }

        func shortDateTime(_ date: Date) -> String {
            lock.lock(); defer { lock.unlock() }
            return shortDateTimeFmt.string(from: date)
        }

        func clockHHMM(_ date: Date) -> String {
            lock.lock(); defer { lock.unlock() }
            return clockHHMMFmt.string(from: date)
        }

        func dayMonth(_ date: Date) -> String {
            lock.lock(); defer { lock.unlock() }
            return dayMonthFmt.string(from: date)
        }

        func minimalPeekDate(_ date: Date) -> String {
            lock.lock(); defer { lock.unlock() }
            return minimalPeekFmt.string(from: date).lowercased()
        }

        func zoneClock(zoneId: String, date: Date) -> String {
            guard let tz = TimeZone(identifier: zoneId) else { return "--:--" }
            lock.lock(); defer { lock.unlock() }
            zoneClockFmt.timeZone = tz
            return zoneClockFmt.string(from: date)
        }
    }

    private static let cache = FormatterCache()

    static func clock(_ ms: Int64) -> String {
        let total = max(0, ms / 1000)
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        if h > 0 {
            return String(format: "%lld:%02lld:%02lld", h, m, s)
        }
        return String(format: "%lld:%02lld", m, s)
    }

    static func seconds(_ sec: Int) -> String {
        clock(Int64(max(0, sec)) * 1000)
    }

    static func shortDate(_ ms: Int64) -> String {
        guard ms > 0 else { return "" }
        return cache.shortDate(Date(timeIntervalSince1970: Double(ms) / 1000.0))
    }

    static func shortDateTime(_ ms: Int64) -> String {
        guard ms > 0 else { return "" }
        return cache.shortDateTime(Date(timeIntervalSince1970: Double(ms) / 1000.0))
    }

    static func clockHHMM(_ date: Date) -> String {
        cache.clockHHMM(date)
    }

    static func dayMonth(_ date: Date) -> String {
        cache.dayMonth(date)
    }

    static func minimalPeekDate(_ date: Date) -> String {
        cache.minimalPeekDate(date)
    }

    static func zoneClock(zoneId: String, date: Date = Date()) -> String {
        cache.zoneClock(zoneId: zoneId, date: date)
    }

    static func alarmTime(hour: Int, minute: Int) -> String {
        String(format: "%02d:%02d", max(0, min(23, hour)), max(0, min(59, minute)))
    }

    static func alarmDaysSummary(_ days: [Int]) -> String {
        let sorted = Array(Set(days.filter { $0 >= 1 && $0 <= 7 })).sorted()
        if sorted.isEmpty { return "Once" }
        if sorted.count == 7 { return "Daily" }
        if sorted == [1, 2, 3, 4, 5] { return "Weekdays" }
        if sorted == [6, 7] { return "Weekends" }
        let names = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        return sorted.map { names[$0] }.joined(separator: ", ")
    }
}

struct SharedMember: Identifiable, Equatable, Codable, Sendable {
    var id: String { email }
    let email: String
    let status: String
    let createdAt: String
}

struct PendingShareInvite: Identifiable, Equatable, Codable, Sendable {
    var id: String { shareId }
    let shareId: String
    let resourceId: String
    let kind: String
    let title: String
    let ownerEmail: String
    let createdAt: String
}

struct SharedResourceItem: Identifiable, Equatable, Sendable {
    let id: String
    let kind: String
    let title: String
    let ownerEmail: String
    let isOwner: Bool
    let revision: Int
    let updatedAt: String
    let members: [SharedMember]
    let document: JsonValue?
}

struct TaskListTabItem: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let isOwner: Bool
    let shared: Bool
    let ownerEmail: String
    let members: [SharedMember]
}
