import Foundation

public struct VideoChapter: Equatable, Hashable, Sendable {
    public let title: String
    public let startMs: Int64

    public init(title: String, startMs: Int64) {
        self.title = title
        self.startMs = startMs
    }
}

public struct VideoQuality: Equatable, Hashable, Sendable {
    public let label: String
    public let height: Int
    public let videoUrl: String
    public let audioUrl: String
    public let muxed: Bool
    public let videoType: String
    public let audioType: String

    public init(
        label: String,
        height: Int,
        videoUrl: String,
        audioUrl: String,
        muxed: Bool,
        videoType: String,
        audioType: String
    ) {
        self.label = label
        self.height = height
        self.videoUrl = videoUrl
        self.audioUrl = audioUrl
        self.muxed = muxed
        self.videoType = videoType
        self.audioType = audioType
    }
}

public struct VideoCaptionTrack: Equatable, Hashable, Sendable {
    public let languageCode: String
    public let name: String
    public let url: String
    public let isAuto: Bool

    public init(languageCode: String, name: String, url: String, isAuto: Bool) {
        self.languageCode = languageCode
        self.name = name
        self.url = url
        self.isAuto = isAuto
    }
}

public struct CaptionCue: Equatable, Hashable, Sendable {
    public let startMs: Int64
    public let endMs: Int64
    public let text: String

    public init(startMs: Int64, endMs: Int64, text: String) {
        self.startMs = startMs
        self.endMs = endMs
        self.text = text
    }
}

public struct SponsorSegment: Equatable, Hashable, Sendable {
    public let startMs: Int64
    public let endMs: Int64
    public let category: String

    public init(startMs: Int64, endMs: Int64, category: String) {
        self.startMs = startMs
        self.endMs = endMs
        self.category = category
    }
}

public struct ResolvedVideo: Equatable, Hashable, Sendable {
    public var ok: Bool
    public var reason: String
    public var id: String
    public var title: String
    public var author: String
    public var channelId: String
    public var durationMs: Int64
    public var description: String
    public var thumbnailUrl: String
    public var videoUrl: String
    public var videoType: String
    public var audioUrl: String
    public var audioType: String
    public var muxed: Bool
    public var qualities: [VideoQuality]
    public var chapters: [VideoChapter]
    public var captionTracks: [VideoCaptionTrack]

    public init(
        ok: Bool = false,
        reason: String = "",
        id: String = "",
        title: String = "",
        author: String = "",
        channelId: String = "",
        durationMs: Int64 = 0,
        description: String = "",
        thumbnailUrl: String = "",
        videoUrl: String = "",
        videoType: String = "",
        audioUrl: String = "",
        audioType: String = "",
        muxed: Bool = false,
        qualities: [VideoQuality] = [],
        chapters: [VideoChapter] = [],
        captionTracks: [VideoCaptionTrack] = []
    ) {
        self.ok = ok
        self.reason = reason
        self.id = id
        self.title = title
        self.author = author
        self.channelId = channelId
        self.durationMs = durationMs
        self.description = description
        self.thumbnailUrl = thumbnailUrl
        self.videoUrl = videoUrl
        self.videoType = videoType
        self.audioUrl = audioUrl
        self.audioType = audioType
        self.muxed = muxed
        self.qualities = qualities
        self.chapters = chapters
        self.captionTracks = captionTracks
    }
}

public struct VideoSearchHit: Equatable, Hashable, Sendable {
    public let id: String
    public let url: String
    public let title: String
    public let author: String
    public let durationMs: Int64
    public let thumbnailUrl: String

    public init(
        id: String,
        url: String,
        title: String,
        author: String,
        durationMs: Int64,
        thumbnailUrl: String
    ) {
        self.id = id
        self.url = url
        self.title = title
        self.author = author
        self.durationMs = durationMs
        self.thumbnailUrl = thumbnailUrl
    }
}

public struct YouTubeChannelVideo: Equatable, Hashable, Sendable {
    public let id: String
    public let url: String
    public let title: String
    public let author: String
    public let channelId: String
    public let publishedAt: Int64
    public let thumbnailUrl: String

    public init(
        id: String,
        url: String,
        title: String,
        author: String,
        channelId: String = "",
        publishedAt: Int64,
        thumbnailUrl: String
    ) {
        self.id = id
        self.url = url
        self.title = title
        self.author = author
        self.channelId = channelId
        self.publishedAt = publishedAt
        self.thumbnailUrl = thumbnailUrl
    }
}

public struct YouTubeChannelFeed: Equatable, Hashable, Sendable {
    public var channelId: String
    public var title: String
    public var feedUrl: String
    public var videos: [YouTubeChannelVideo]

    public init(channelId: String = "", title: String = "", feedUrl: String = "", videos: [YouTubeChannelVideo] = []) {
        self.channelId = channelId
        self.title = title
        self.feedUrl = feedUrl
        self.videos = videos
    }
}

public struct InnerTubeRequest: Equatable, Hashable, Sendable {
    public let client: String
    public let url: URL
    public let userAgent: String
    public let body: Data

    public init(client: String, url: URL, userAgent: String, body: Data) {
        self.client = client
        self.url = url
        self.userAgent = userAgent
        self.body = body
    }
}

/// Cross-platform YouTube extraction, InnerTube/Piped parsers, chapters, SponsorBlock, and Atom feed
/// matching `website/public/web/videos.js` and `omarchy/src/video_extractor.cpp`.
public enum VideoCore {
    public static let playerKey = "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w"
    public static let androidVrUserAgent =
        "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip"
    public static let androidUserAgent = "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip"
    public static let iosUserAgent = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)"
    public static let tvEmbeddedUserAgent = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version"
    public static let webUserAgent =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    private static let idRegex = try! NSRegularExpression(pattern: "^[A-Za-z0-9_-]{11}$")
    private static let heightRegex = try! NSRegularExpression(pattern: "(\\d{3,4})p", options: .caseInsensitive)
    private static let muxedAudioRegex = try! NSRegularExpression(pattern: "mp4a|opus", options: .caseInsensitive)
    private static let botRegex = try! NSRegularExpression(pattern: "sign in|not a bot|no longer supported", options: .caseInsensitive)
    private static let adRegex = try! NSRegularExpression(pattern: "ad|sponsored", options: .caseInsensitive)
    private static let skipSearchKeysRegex = try! NSRegularExpression(
        pattern: "^(adSlot|promoted|displayAd|searchPyv|reelShelf|reelItem|shortsLockup|inFeedAd|merchandiseShelf)",
        options: .caseInsensitive
    )
    private static let chapterLeadingRegex = try! NSRegularExpression(
        pattern: "^\\s*(?:[-–—•*]|\\d+[.)])?\\s*[\\[(]?(\\d{1,2}:\\d{2}(?::\\d{2})?)[\\])]?\\s*(?:[-–—:|]\\s*)?(.+?)\\s*$"
    )
    private static let chapterTrailingRegex = try! NSRegularExpression(
        pattern: "^\\s*(?:[-–—•*]|\\d+[.)])?\\s*(.+?)\\s*(?:[-–—:|]\\s*[\\[(]?(\\d{1,2}:\\d{2}(?::\\d{2})?)[\\])]?|[\\[(](\\d{1,2}:\\d{2}(?::\\d{2})?)[\\])])\\s*$"
    )
    private static let chapterTrimLeadRegex = try! NSRegularExpression(pattern: "^[-–—:|•*\\s]+")
    private static let chapterTrimTrailRegex = try! NSRegularExpression(pattern: "[-–—:|\\s]+$")
    private static let directChannelRegex = try! NSRegularExpression(pattern: "^UC[A-Za-z0-9_-]{1,64}$")
    private static let pathChannelRegex = try! NSRegularExpression(pattern: "/channel/(UC[A-Za-z0-9_-]{1,64})")
    private static let queryChannelRegex = try! NSRegularExpression(pattern: "[?&]channel_id=(UC[A-Za-z0-9_-]{1,64})")
    private static let bareChannelIdRegex = try! NSRegularExpression(pattern: "^UC[A-Za-z0-9_-]{10,64}$")
    private static let handleRegex = try! NSRegularExpression(pattern: "^@[A-Za-z0-9._-]{2,64}$")
    private static let htmlChannelRegexes: [NSRegularExpression] = [
        try! NSRegularExpression(pattern: "\"externalId\"\\s*:\\s*\"(UC[A-Za-z0-9_-]{1,64})\""),
        try! NSRegularExpression(pattern: "channel_id=(UC[A-Za-z0-9_-]{1,64})"),
        try! NSRegularExpression(pattern: "\"channelId\"\\s*:\\s*\"(UC[A-Za-z0-9_-]{1,64})\""),
        try! NSRegularExpression(
            pattern: "<link[^>]+rel=[\"']canonical[\"'][^>]+href=[\"']https?://www\\.youtube\\.com/channel/(UC[A-Za-z0-9_-]{1,64})[\"']",
            options: .caseInsensitive
        ),
    ]
    private static let entryStartRegex = try! NSRegularExpression(pattern: "<entry\\b", options: .caseInsensitive)
    private static let entryBlockRegex = try! NSRegularExpression(pattern: "<entry\\b[^>]*>([\\s\\S]*?)</entry>", options: .caseInsensitive)
    private static let linkHrefRegex = try! NSRegularExpression(pattern: "<link\\b[^>]*\\bhref\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", options: .caseInsensitive)
    private static let authorBlockRegex = try! NSRegularExpression(pattern: "<author\\b[^>]*>([\\s\\S]*?)</author>", options: .caseInsensitive)
    private static let thumbUrlRegex = try! NSRegularExpression(pattern: "<media:thumbnail\\b[^>]*\\burl\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", options: .caseInsensitive)
    private static let stripTagsRegex = try! NSRegularExpression(pattern: "<[^>]+>")
    private static let xmlTagRegexes: [String: NSRegularExpression] = {
        let tags = ["yt:channelId", "title", "yt:videoId", "id", "name", "published"]
        var map: [String: NSRegularExpression] = [:]
        map.reserveCapacity(tags.count)
        for tag in tags {
            let escaped = NSRegularExpression.escapedPattern(for: tag)
            map[tag] = try! NSRegularExpression(
                pattern: "<\(escaped)\\b[^>]*>([\\s\\S]*?)</\(escaped)>",
                options: .caseInsensitive
            )
        }
        return map
    }()

    // MARK: - ID & URL Helpers

    public static func youtubeId(_ raw: String) -> String {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return "" }
        if matchesFull(idRegex, text) { return text }

        let candidate = text.contains("://") ? text : "https://" + text
        guard let components = URLComponents(string: candidate),
              let rawHost = components.host
        else {
            return ""
        }
        var host = rawHost.lowercased()
        if host.hasPrefix("www.") {
            host = String(host.dropFirst(4))
        }
        let pathParts = components.path.split(separator: "/").map(String.init)
        if host == "youtu.be" {
            let first = pathParts.first ?? ""
            return matchesFull(idRegex, first) ? first : ""
        }
        guard host == "youtube.com" || host == "m.youtube.com" || host == "music.youtube.com" else {
            return ""
        }
        if let v = components.queryItems?.first(where: { $0.name == "v" })?.value, matchesFull(idRegex, v) {
            return v
        }
        let markers = Set(["shorts", "embed", "live", "v"])
        for index in 0..<pathParts.count {
            if markers.contains(pathParts[index]), index + 1 < pathParts.count {
                let id = pathParts[index + 1]
                if matchesFull(idRegex, id) { return id }
            }
        }
        return ""
    }

    public static func savedVideoId(_ raw: String) -> String {
        let id = youtubeId(raw)
        return id.isEmpty ? "" : "v" + id
    }

    public static func canonicalVideoUrl(_ id: String) -> String {
        matchesFull(idRegex, id) ? "https://www.youtube.com/watch?v=\(id)" : ""
    }

    public static func channelFeedUrl(_ channelId: String) -> String {
        let id = channelId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return "" }
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id
        return "https://www.youtube.com/feeds/videos.xml?channel_id=\(encoded)"
    }

    public static func extractChannelId(_ raw: String) -> String {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return "" }
        if matchesFull(directChannelRegex, text) { return text }
        if let found = firstCapture(pathChannelRegex, in: text, group: 1) { return found }
        if let found = firstCapture(queryChannelRegex, in: text, group: 1) { return found }
        return ""
    }

    public static func extractChannelIdFromHtml(_ html: String) -> String {
        for regex in htmlChannelRegexes {
            if let found = firstCapture(regex, in: html, group: 1) {
                return found
            }
        }
        return ""
    }

    public static func looksLikeChannelUrl(_ raw: String) -> Bool {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return false }
        if matchesFull(bareChannelIdRegex, text) { return true }
        if matchesFull(handleRegex, text) { return true }
        let candidate = text.contains("://") ? text : "https://" + text
        guard let components = URLComponents(string: candidate),
              let host = components.host?.lowercased()
        else {
            return false
        }
        guard host == "youtube.com" || host == "www.youtube.com" || host == "m.youtube.com" else {
            return false
        }
        let path = components.path
        if path.hasPrefix("/channel/") || path.hasPrefix("/@") || path.hasPrefix("/c/") || path.hasPrefix("/user/") {
            return true
        }
        if let cid = components.queryItems?.first(where: { $0.name == "channel_id" })?.value, !cid.isEmpty {
            return true
        }
        return false
    }

    public static func formatDurationClock(_ ms: Int64) -> String {
        guard ms > 0 else { return "" }
        let seconds = ms / 1000
        if seconds >= 3600 {
            return String(format: "%lld:%02lld:%02lld", seconds / 3600, (seconds % 3600) / 60, seconds % 60)
        }
        return String(format: "%lld:%02lld", seconds / 60, seconds % 60)
    }

    // MARK: - InnerTube Request Builders

    public static func innerTubePlayerRequest(
        videoId: String,
        client: String = "ANDROID_VR",
        baseUrl: String = "https://www.youtube.com"
    ) -> InnerTubeRequest {
        let root = cleanBase(baseUrl)
        let endpoint = URL(string: "\(root)/youtubei/v1/player?key=\(playerKey)&prettyPrint=false")
            ?? URL(string: "https://www.youtube.com/youtubei/v1/player?key=\(playerKey)&prettyPrint=false")!
        let kind = client.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()

        let ua: String
        let context: JsonValue
        switch kind {
        case "ANDROID":
            ua = androidUserAgent
            context = .object([
                "client": .object([
                    "clientName": .string("ANDROID"),
                    "clientVersion": .string("20.10.38"),
                    "androidSdkVersion": .number(34),
                    "hl": .string("en"),
                    "gl": .string("US"),
                ]),
            ])
        case "IOS":
            ua = iosUserAgent
            context = .object([
                "client": .object([
                    "clientName": .string("IOS"),
                    "clientVersion": .string("20.10.4"),
                    "hl": .string("en"),
                    "gl": .string("US"),
                ]),
            ])
        case "TV_EMBEDDED":
            ua = tvEmbeddedUserAgent
            context = .object([
                "client": .object([
                    "clientName": .string("TVHTML5_SIMPLY_EMBEDDED_PLAYER"),
                    "clientVersion": .string("2.0"),
                    "hl": .string("en"),
                    "gl": .string("US"),
                ]),
                "thirdParty": .object([
                    "embedUrl": .string("https://www.youtube.com/"),
                ]),
            ])
        default:
            ua = androidVrUserAgent
            context = .object([
                "client": .object([
                    "clientName": .string("ANDROID_VR"),
                    "clientVersion": .string("1.60.19"),
                    "deviceMake": .string("Oculus"),
                    "deviceModel": .string("Quest 3"),
                    "osName": .string("Android"),
                    "osVersion": .string("12L"),
                    "androidSdkVersion": .number(32),
                    "hl": .string("en"),
                    "gl": .string("US"),
                ]),
            ])
        }

        let payload: JsonValue = .object([
            "context": context,
            "videoId": .string(videoId),
            "contentCheckOk": .bool(true),
            "racyCheckOk": .bool(true),
        ])
        let body = (try? payload.encodeData(sortedKeys: true)) ?? Data()
        return InnerTubeRequest(client: kind.isEmpty ? "ANDROID_VR" : kind, url: endpoint, userAgent: ua, body: body)
    }

    public static func innerTubePlayerAttempts(
        videoId: String,
        baseUrl: String = "https://www.youtube.com"
    ) -> [InnerTubeRequest] {
        ["ANDROID_VR", "ANDROID", "IOS"].map {
            innerTubePlayerRequest(videoId: videoId, client: $0, baseUrl: baseUrl)
        }
    }

    public static func innerTubeSearchRequest(
        query: String,
        baseUrl: String = "https://www.youtube.com"
    ) -> InnerTubeRequest {
        let root = cleanBase(baseUrl)
        let endpoint = URL(string: "\(root)/youtubei/v1/search?key=\(playerKey)&prettyPrint=false")
            ?? URL(string: "https://www.youtube.com/youtubei/v1/search?key=\(playerKey)&prettyPrint=false")!
        let payload: JsonValue = .object([
            "context": .object([
                "client": .object([
                    "clientName": .string("WEB"),
                    "clientVersion": .string("2.20250301.00.00"),
                    "hl": .string("en"),
                    "gl": .string("US"),
                ]),
            ]),
            "query": .string(query.trimmingCharacters(in: .whitespacesAndNewlines)),
            "params": .string("EgIQAQ=="),
        ])
        let body = (try? payload.encodeData(sortedKeys: true)) ?? Data()
        return InnerTubeRequest(client: "WEB", url: endpoint, userAgent: webUserAgent, body: body)
    }

    // MARK: - InnerTube Parsers

    public static func parseInnerTubePlayer(_ data: Data) -> ResolvedVideo {
        var res = ResolvedVideo()
        guard let root = try? JsonValue.parse(data), let player = root.objectValue else {
            res.reason = "Could not play that video."
            return res
        }
        let playability = player["playabilityStatus"]?.objectValue ?? [:]
        if (playability["status"]?.stringValue ?? "") != "OK" {
            res.reason = publicReason(playability["reason"]?.stringValue ?? "")
            return res
        }

        let details = player["videoDetails"]?.objectValue ?? [:]
        let streaming = player["streamingData"]?.objectValue ?? [:]
        let allFormats = (streaming["formats"]?.arrayValue ?? []) + (streaming["adaptiveFormats"]?.arrayValue ?? [])

        let playable: [[String: JsonValue]] = allFormats.compactMap { val in
            guard let f = val.objectValue else { return nil }
            let url = (f["url"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let sigCipher = f["signatureCipher"]?.stringValue ?? ""
            let cipher = f["cipher"]?.stringValue ?? ""
            guard !url.isEmpty, sigCipher.isEmpty, cipher.isEmpty else { return nil }
            return f
        }

        var bestAudioUrl = ""
        var bestAudioType = ""
        var bestAudioRank = -1
        var bestAudioBitrate: Int64 = -1

        for f in playable {
            let m = mimeBase(f["mimeType"]?.stringValue ?? "")
            guard m.hasPrefix("audio/") else { continue }
            let rank = m == "audio/mp4" ? 2 : 1
            let br = Int64(f["bitrate"]?.doubleValue ?? 0)
            if rank > bestAudioRank || (rank == bestAudioRank && br > bestAudioBitrate) {
                bestAudioRank = rank
                bestAudioBitrate = br
                bestAudioUrl = (f["url"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                bestAudioType = m
            }
        }

        struct Candidate {
            let rank: Int
            let bitrate: Int64
            let entry: VideoQuality
        }
        var byHeight: [Int: Candidate] = [:]

        for f in playable {
            let fullMime = f["mimeType"]?.stringValue ?? ""
            let m = mimeBase(fullMime)
            guard m.hasPrefix("video/") else { continue }
            let height = heightOfFormat(f)
            guard height > 0 else { continue }
            let muxed = matchesAny(muxedAudioRegex, fullMime)
            if !muxed && bestAudioUrl.isEmpty { continue }
            let rank = codecRank(mimeOrExt: fullMime, vcodec: "")
            let br = Int64(f["bitrate"]?.doubleValue ?? 0)
            let url = (f["url"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

            let existing = byHeight[height]
            let better = existing == nil
                || rank > existing!.rank
                || (rank == existing!.rank && muxed && !existing!.entry.muxed)
                || (rank == existing!.rank && muxed == existing!.entry.muxed && br > existing!.bitrate)
            if better {
                let entry = VideoQuality(
                    label: "\(height)p",
                    height: height,
                    videoUrl: url,
                    audioUrl: muxed ? url : bestAudioUrl,
                    muxed: muxed,
                    videoType: m,
                    audioType: muxed ? m : bestAudioType
                )
                byHeight[height] = Candidate(rank: rank, bitrate: br, entry: entry)
            }
        }

        let sortedHeights = byHeight.keys.sorted(by: >)
        res.qualities = sortedHeights.compactMap { byHeight[$0]?.entry }

        res.id = (details["videoId"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let rawTitle = (details["title"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        res.title = rawTitle.isEmpty ? "Video" : rawTitle
        res.author = (details["author"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        res.channelId = extractChannelId(details["channelId"]?.stringValue ?? "")

        let captionTracks = player["captions"]?.objectValue?["playerCaptionsTracklistRenderer"]?.objectValue?["captionTracks"]?.arrayValue ?? []
        for val in captionTracks {
            guard let obj = val.objectValue else { continue }
            let baseUrl = (obj["baseUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let altUrl = (obj["url"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let url = baseUrl.isEmpty ? altUrl : baseUrl
            guard !url.isEmpty else { continue }
            let lang = (obj["languageCode"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var name = textOfNode(obj["name"])
            if name.isEmpty { name = lang.isEmpty ? "Captions" : lang }
            let isAuto = (obj["kind"]?.stringValue ?? "").lowercased() == "asr"
            res.captionTracks.append(VideoCaptionTrack(languageCode: lang, name: name, url: url, isAuto: isAuto))
        }

        if let lenStr = details["lengthSeconds"]?.stringValue, let secs = Double(lenStr), secs.isFinite, secs > 0 {
            res.durationMs = Int64((secs * 1000.0).rounded())
        } else if let secs = details["lengthSeconds"]?.doubleValue, secs.isFinite, secs > 0 {
            res.durationMs = Int64((secs * 1000.0).rounded())
        }
        res.description = details["shortDescription"]?.stringValue ?? ""
        res.thumbnailUrl = bestThumbnail(details["thumbnail"]?.objectValue?["thumbnails"]?.arrayValue ?? [])
        res.chapters = parseVideoChapters(res.description, durationMs: res.durationMs)
        res.audioUrl = bestAudioUrl
        res.audioType = bestAudioType
        pickDefaultQuality(&res)

        if res.videoUrl.isEmpty && res.audioUrl.isEmpty {
            res.reason = "No playable stream."
            return res
        }
        res.ok = true
        return res
    }

    public static func parseInnerTubeSearch(_ data: Data) -> [VideoSearchHit] {
        guard let root = try? JsonValue.parse(data), case .object = root else { return [] }
        var results: [VideoSearchHit] = []
        var seen = Set<String>()
        walkSearchNode(root, results: &results, seen: &seen)
        return results
    }

    // MARK: - Piped Parsers

    public static func parsePipedStreams(_ data: Data, id: String = "", resolverOrigin: String = "") -> ResolvedVideo {
        var res = ResolvedVideo()
        guard let root = try? JsonValue.parse(data), let obj = root.objectValue else {
            res.reason = "Could not play that video."
            return res
        }
        if obj["error"] != nil || (obj["audioStreams"]?.arrayValue == nil && obj["videoStreams"]?.arrayValue == nil) {
            let msg = obj["message"]?.stringValue ?? obj["error"]?.stringValue ?? "Could not play that video."
            res.reason = publicReason(msg)
            return res
        }

        let audioFormats = (obj["audioStreams"]?.arrayValue ?? []).compactMap { val -> [String: JsonValue]? in
            guard let f = val.objectValue,
                  !(f["url"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return nil }
            return f
        }
        let videoFormats = (obj["videoStreams"]?.arrayValue ?? []).compactMap { val -> [String: JsonValue]? in
            guard let f = val.objectValue,
                  !(f["url"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return nil }
            return f
        }

        func bestFormat(_ list: [[String: JsonValue]], where predicate: ([String: JsonValue]) -> Bool) -> [String: JsonValue]? {
            list.filter(predicate).max { a, b in
                (a["bitrate"]?.doubleValue ?? 0) < (b["bitrate"]?.doubleValue ?? 0)
            }
        }

        let audio = bestFormat(audioFormats) { mimeBase($0["mimeType"]?.stringValue ?? "") == "audio/mp4" }
            ?? bestFormat(audioFormats) { mimeBase($0["mimeType"]?.stringValue ?? "").hasPrefix("audio/") }
            ?? bestFormat(audioFormats) { _ in true }

        let isMuxed: ([String: JsonValue]) -> Bool = { $0["videoOnly"]?.boolValue == false }
        let bestAudioUrl = resolveRelativeUrl(audio?["url"]?.stringValue ?? "", base: resolverOrigin)
        let bestAudioType = audio.map { mimeBase($0["mimeType"]?.stringValue ?? "") } ?? ""

        struct Candidate {
            let rank: Int
            let bitrate: Double
            let entry: VideoQuality
        }
        var byHeight: [Int: Candidate] = [:]
        for f in videoFormats {
            let height = heightOfFormat(f)
            guard height > 0 else { continue }
            let muxed = isMuxed(f)
            if !muxed && bestAudioUrl.isEmpty { continue }
            let fullMime = f["mimeType"]?.stringValue ?? ""
            let codec = f["codec"]?.stringValue ?? ""
            let rank = codecRank(mimeOrExt: fullMime, vcodec: codec)
            let br = f["bitrate"]?.doubleValue ?? 0
            let url = resolveRelativeUrl(f["url"]?.stringValue ?? "", base: resolverOrigin)
            let vType = mimeBase(fullMime)

            let existing = byHeight[height]
            let better = existing == nil
                || rank > existing!.rank
                || (rank == existing!.rank && muxed && !existing!.entry.muxed)
                || (rank == existing!.rank && muxed == existing!.entry.muxed && br > existing!.bitrate)
            if better {
                let entry = VideoQuality(
                    label: "\(height)p",
                    height: height,
                    videoUrl: url,
                    audioUrl: muxed ? url : bestAudioUrl,
                    muxed: muxed,
                    videoType: vType,
                    audioType: muxed ? vType : bestAudioType
                )
                byHeight[height] = Candidate(rank: rank, bitrate: br, entry: entry)
            }
        }

        res.qualities = byHeight.keys.sorted(by: >).compactMap { byHeight[$0]?.entry }
        res.id = id
        let rawTitle = (obj["title"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        res.title = rawTitle.isEmpty ? "Video" : rawTitle
        let uploader = (obj["uploader"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        res.author = uploader.isEmpty ? (obj["author"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines) : uploader
        let rawChannel = obj["channelId"]?.stringValue ?? ""
        res.channelId = extractChannelId(rawChannel.isEmpty ? (obj["uploaderUrl"]?.stringValue ?? "") : rawChannel)
        if let secs = obj["duration"]?.doubleValue, secs.isFinite, secs > 0 {
            res.durationMs = Int64((secs * 1000.0).rounded())
        }
        res.description = obj["description"]?.stringValue ?? ""
        res.thumbnailUrl = resolveRelativeUrl(obj["thumbnailUrl"]?.stringValue ?? "", base: resolverOrigin)

        if let rawChapters = obj["chapters"]?.arrayValue, !rawChapters.isEmpty {
            var chs: [VideoChapter] = []
            for chVal in rawChapters {
                guard let chObj = chVal.objectValue else { continue }
                let chTitle = (chObj["title"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let startSec = chObj["start"]?.doubleValue ?? -1
                if !chTitle.isEmpty, startSec.isFinite, startSec >= 0 {
                    chs.append(VideoChapter(title: chTitle, startMs: Int64((startSec * 1000.0).rounded())))
                }
            }
            res.chapters = chs.sorted { $0.startMs < $1.startMs }
        } else {
            res.chapters = parseVideoChapters(res.description, durationMs: res.durationMs)
        }

        for subVal in obj["subtitles"]?.arrayValue ?? [] {
            guard let sub = subVal.objectValue else { continue }
            let url = resolveRelativeUrl(sub["url"]?.stringValue ?? "", base: resolverOrigin)
            guard !url.isEmpty else { continue }
            let code = (sub["code"]?.stringValue ?? sub["languageCode"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let rawName = (sub["name"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let name = rawName.isEmpty ? (code.isEmpty ? "Captions" : code) : rawName
            let isAuto = sub["autoGenerated"]?.boolValue ?? false
            res.captionTracks.append(VideoCaptionTrack(languageCode: code, name: name, url: url, isAuto: isAuto))
        }

        res.audioUrl = bestAudioUrl
        res.audioType = bestAudioType
        pickDefaultQuality(&res)

        if res.videoUrl.isEmpty && res.audioUrl.isEmpty {
            res.reason = "No playable stream."
            return res
        }
        res.ok = true
        return res
    }

    public static func parsePipedSearch(_ data: Data) -> [VideoSearchHit] {
        guard let root = try? JsonValue.parse(data) else { return [] }
        let items: [JsonValue]
        if let arr = root.arrayValue {
            items = arr
        } else if let arr = root["items"]?.arrayValue {
            items = arr
        } else {
            return []
        }
        var results: [VideoSearchHit] = []
        var seen = Set<String>()
        for val in items {
            guard let obj = val.objectValue else { continue }
            if let type = obj["type"]?.stringValue, !type.isEmpty, type != "stream" { continue }
            if obj["isShort"]?.boolValue == true { continue }
            let rawUrl = obj["url"]?.stringValue ?? ""
            let id = youtubeId(rawUrl.hasPrefix("/") ? "https://www.youtube.com" + rawUrl : rawUrl)
            guard !id.isEmpty, !seen.contains(id) else { continue }
            let title = (obj["title"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { continue }
            seen.insert(id)
            let secs = obj["duration"]?.doubleValue ?? 0
            let durMs = (secs.isFinite && secs > 0) ? Int64((secs * 1000.0).rounded()) : 0
            let author = (obj["uploaderName"]?.stringValue ?? obj["author"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let thumb = (obj["thumbnail"]?.stringValue ?? obj["thumbnailUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            results.append(VideoSearchHit(
                id: id,
                url: canonicalVideoUrl(id),
                title: title,
                author: author,
                durationMs: durMs,
                thumbnailUrl: thumb
            ))
            if results.count >= 15 { break }
        }
        return results
    }

    // MARK: - Chapters, SponsorBlock, Atom Channel Feed

    public static func parseVideoChapters(_ description: String, durationMs: Int64 = 0) -> [VideoChapter] {
        guard !description.isEmpty else { return [] }
        var byStart: [Int64: String] = [:]
        let lines = description.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false)
        for rawLine in lines {
            let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            var ts = ""
            var title = ""
            if let m = firstMatch(chapterLeadingRegex, in: trimmed) {
                ts = capture(m, in: trimmed, group: 1) ?? ""
                title = capture(m, in: trimmed, group: 2) ?? ""
            } else if let m = firstMatch(chapterTrailingRegex, in: trimmed) {
                title = capture(m, in: trimmed, group: 1) ?? ""
                ts = capture(m, in: trimmed, group: 2) ?? capture(m, in: trimmed, group: 3) ?? ""
            }
            guard !ts.isEmpty else { continue }
            let startMs = parseTimestampMs(ts)
            guard startMs >= 0 else { continue }
            if durationMs > 0 && startMs > 0 && startMs >= durationMs { continue }
            var clean = replaceRegex(chapterTrimLeadRegex, in: title, with: "")
            clean = replaceRegex(chapterTrimTrailRegex, in: clean, with: "")
            clean = clean.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty else { continue }
            if byStart[startMs] == nil {
                byStart[startMs] = clean
            }
        }
        return byStart.keys.sorted().compactMap { key in
            byStart[key].map { VideoChapter(title: $0, startMs: key) }
        }
    }

    public static func parseSponsorBlockSegments(_ data: Data) -> [SponsorSegment] {
        guard let root = try? JsonValue.parse(data), let arr = root.arrayValue else { return [] }
        var segments: [SponsorSegment] = []
        for val in arr {
            guard let obj = val.objectValue,
                  let seg = obj["segment"]?.arrayValue,
                  seg.count >= 2,
                  let startSec = seg[0].doubleValue,
                  let endSec = seg[1].doubleValue,
                  startSec.isFinite, endSec.isFinite,
                  startSec >= 0, endSec > startSec
            else { continue }
            let rawCat = (obj["category"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let cat = rawCat.isEmpty ? "sponsor" : rawCat
            segments.append(SponsorSegment(
                startMs: Int64((startSec * 1000.0).rounded()),
                endMs: Int64((endSec * 1000.0).rounded()),
                category: cat
            ))
        }
        return segments.sorted { a, b in
            if a.startMs != b.startMs { return a.startMs < b.startMs }
            return a.endMs < b.endMs
        }
    }

    public static func parseYouTubeChannelFeed(_ data: Data) -> YouTubeChannelFeed {
        var feed = YouTubeChannelFeed()
        let raw = String(decoding: data, as: UTF8.self)
        guard !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return feed }

        let nsRaw = raw as NSString
        let fullRange = NSRange(location: 0, length: nsRaw.length)
        let header: String
        if let firstEntry = entryStartRegex.firstMatch(in: raw, range: fullRange) {
            header = nsRaw.substring(to: firstEntry.range.location)
        } else {
            header = raw
        }
        feed.channelId = xmlTagText(header, tag: "yt:channelId")
        feed.title = xmlTagText(header, tag: "title")

        var seen = Set<String>()
        let matches = entryBlockRegex.matches(in: raw, range: fullRange)
        for m in matches {
            guard let chunk = capture(m, in: raw, group: 1) else { continue }
            if feed.channelId.isEmpty {
                feed.channelId = xmlTagText(chunk, tag: "yt:channelId")
            }
            var id = youtubeId(xmlTagText(chunk, tag: "yt:videoId"))
            if id.isEmpty, let lm = firstMatch(linkHrefRegex, in: chunk) {
                let rawHref = capture(lm, in: chunk, group: 1) ?? capture(lm, in: chunk, group: 2) ?? ""
                id = youtubeId(VideoCaptions.decodeEntities(rawHref))
            }
            if id.isEmpty {
                let entryId = xmlTagText(chunk, tag: "id")
                if entryId.hasPrefix("yt:video:") {
                    id = youtubeId(String(entryId.dropFirst(9)))
                }
            }
            guard !id.isEmpty, !seen.contains(id) else { continue }
            let videoTitle = xmlTagText(chunk, tag: "title")
            guard !videoTitle.isEmpty else { continue }
            seen.insert(id)

            var author = ""
            if let am = firstMatch(authorBlockRegex, in: chunk), let inner = capture(am, in: chunk, group: 1) {
                author = xmlTagText(inner, tag: "name")
            }
            if author.isEmpty { author = feed.title }

            let pubRaw = xmlTagText(chunk, tag: "published")
            let publishedAt = parseIsoDateMs(pubRaw)

            var thumb = ""
            if let tm = firstMatch(thumbUrlRegex, in: chunk) {
                let rawThumb = capture(tm, in: chunk, group: 1) ?? capture(tm, in: chunk, group: 2) ?? ""
                thumb = VideoCaptions.decodeEntities(rawThumb).trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if thumb.isEmpty {
                thumb = "https://i.ytimg.com/vi/\(id)/hqdefault.jpg"
            }

            feed.videos.append(YouTubeChannelVideo(
                id: id,
                url: canonicalVideoUrl(id),
                title: videoTitle,
                author: author,
                channelId: feed.channelId,
                publishedAt: publishedAt,
                thumbnailUrl: thumb
            ))
        }
        feed.feedUrl = channelFeedUrl(feed.channelId)
        return feed
    }

    // MARK: - Internal Helpers

    private static func cleanBase(_ base: String) -> String {
        var s = base.trimmingCharacters(in: .whitespacesAndNewlines)
        while s.hasSuffix("/") { s.removeLast() }
        return s.isEmpty ? "https://www.youtube.com" : s
    }

    private static func resolveRelativeUrl(_ raw: String, base: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        if trimmed.hasPrefix("/") {
            var root = base.trimmingCharacters(in: .whitespacesAndNewlines)
            while root.hasSuffix("/") { root.removeLast() }
            return root + trimmed
        }
        return trimmed
    }

    private static func mimeBase(_ mimeType: String) -> String {
        mimeType.split(separator: ";", maxSplits: 1).first.map(String.init)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased() ?? ""
    }

    private static func publicReason(_ raw: String) -> String {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty || matchesAny(botRegex, text) {
            return "Could not play that video."
        }
        return text
    }

    private static func parseTimestampMs(_ raw: String) -> Int64 {
        let parts = raw.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ":")
        guard parts.count == 2 || parts.count == 3 else { return -1 }
        var nums: [Int64] = []
        for p in parts {
            guard let v = Int64(p), v >= 0 else { return -1 }
            nums.append(v)
        }
        if nums.count == 2 {
            guard nums[1] < 60 else { return -1 }
            return (nums[0] * 60 + nums[1]) * 1000
        }
        guard nums[1] < 60, nums[2] < 60 else { return -1 }
        return (nums[0] * 3600 + nums[1] * 60 + nums[2]) * 1000
    }

    private static func textOfNode(_ val: JsonValue?) -> String {
        guard let val else { return "" }
        if let s = val.stringValue { return s.trimmingCharacters(in: .whitespacesAndNewlines) }
        guard let obj = val.objectValue else { return "" }
        if let simple = obj["simpleText"]?.stringValue {
            return simple.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let runs = obj["runs"]?.arrayValue, !runs.isEmpty {
            let joined = runs.compactMap { $0["text"]?.stringValue }.joined()
            return joined.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return ""
    }

    private static func bestThumbnail(_ thumbs: [JsonValue]) -> String {
        var bestUrl = ""
        var bestArea: Int64 = -1
        for val in thumbs {
            guard let obj = val.objectValue else { continue }
            let url = (obj["url"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !url.isEmpty else { continue }
            let w = Int64(obj["width"]?.doubleValue ?? 0)
            let h = Int64(obj["height"]?.doubleValue ?? 0)
            let area = w * h
            if area >= bestArea {
                bestArea = area
                bestUrl = url
            }
        }
        return bestUrl
    }

    private static func codecRank(mimeOrExt: String, vcodec: String) -> Int {
        let combined = "\(mimeOrExt) \(vcodec)".lowercased()
        if combined.contains("av01") || combined.contains("av1") { return 1 }
        let isMp4 = combined.contains("video/mp4") || combined.contains("mp4")
        if isMp4 && (combined.contains("avc1") || combined.contains("h264")) { return 4 }
        if isMp4 { return 3 }
        if combined.contains("webm") && (combined.contains("vp9") || combined.contains("vp8")) { return 2 }
        return 1
    }

    private static func heightOfFormat(_ fmt: [String: JsonValue]) -> Int {
        if let h = fmt["height"]?.doubleValue, h.isFinite, h > 0 {
            return Int(h.rounded())
        }
        let label = fmt["qualityLabel"]?.stringValue
            ?? fmt["format_note"]?.stringValue
            ?? fmt["quality"]?.stringValue
            ?? ""
        if let match = firstCapture(heightRegex, in: label, group: 1), let h = Int(match) {
            return h
        }
        return 0
    }

    private static func pickDefaultQuality(_ res: inout ResolvedVideo) {
        guard !res.qualities.isEmpty else { return }
        let chosen = res.qualities.first(where: { $0.height <= 1080 }) ?? res.qualities[0]
        res.videoUrl = chosen.videoUrl
        res.videoType = chosen.videoType
        res.muxed = chosen.muxed
        if !chosen.audioUrl.isEmpty {
            res.audioUrl = chosen.audioUrl
            res.audioType = chosen.audioType
        }
    }

    private static func walkSearchNode(_ node: JsonValue, results: inout [VideoSearchHit], seen: inout Set<String>) {
        guard results.count < 15 else { return }
        if case .array(let items) = node {
            for item in items {
                walkSearchNode(item, results: &results, seen: &seen)
                if results.count >= 15 { return }
            }
            return
        }
        guard case .object(let obj) = node else { return }
        if let v = obj["videoRenderer"]?.objectValue {
            let id = (v["videoId"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var isAd = v["isAd"]?.boolValue ?? false
            if !isAd {
                for b in v["badges"]?.arrayValue ?? [] {
                    let label = textOfNode(b["metadataBadgeRenderer"]?["label"])
                    if matchesAny(adRegex, label) {
                        isAd = true
                        break
                    }
                }
            }
            if !isAd && matchesFull(idRegex, id) && !seen.contains(id) {
                let title = textOfNode(v["title"])
                if !title.isEmpty {
                    seen.insert(id)
                    let lengthText = textOfNode(v["lengthText"])
                    let parsedMs = lengthText.isEmpty ? 0 : parseTimestampMs(lengthText)
                    var author = textOfNode(v["ownerText"])
                    if author.isEmpty { author = textOfNode(v["longBylineText"]) }
                    if author.isEmpty { author = textOfNode(v["shortBylineText"]) }
                    results.append(VideoSearchHit(
                        id: id,
                        url: canonicalVideoUrl(id),
                        title: title,
                        author: author,
                        durationMs: parsedMs > 0 ? parsedMs : 0,
                        thumbnailUrl: bestThumbnail(v["thumbnail"]?.objectValue?["thumbnails"]?.arrayValue ?? [])
                    ))
                }
            }
        }
        for key in obj.keys.sorted() {
            if key == "videoRenderer" || matchesAny(skipSearchKeysRegex, key) { continue }
            guard let child = obj[key] else { continue }
            if case .object = child {
                walkSearchNode(child, results: &results, seen: &seen)
            } else if case .array = child {
                walkSearchNode(child, results: &results, seen: &seen)
            }
            if results.count >= 15 { return }
        }
    }

    private static func xmlTagText(_ xml: String, tag: String) -> String {
        let re: NSRegularExpression
        if let cached = xmlTagRegexes[tag] {
            re = cached
        } else {
            let escaped = NSRegularExpression.escapedPattern(for: tag)
            guard let compiled = try? NSRegularExpression(
                pattern: "<\(escaped)\\b[^>]*>([\\s\\S]*?)</\(escaped)>",
                options: .caseInsensitive
            ) else {
                return ""
            }
            re = compiled
        }
        guard let inner = firstCapture(re, in: xml, group: 1) else {
            return ""
        }
        let stripped = inner.contains("<") ? replaceRegex(stripTagsRegex, in: inner, with: "") : inner
        return VideoCaptions.decodeEntities(stripped).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private final class IsoDateParserBox: @unchecked Sendable {
        private let lock = NSLock()
        private let fractional: ISO8601DateFormatter
        private let standard: ISO8601DateFormatter

        init() {
            let f1 = ISO8601DateFormatter()
            f1.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            self.fractional = f1
            let f2 = ISO8601DateFormatter()
            f2.formatOptions = [.withInternetDateTime]
            self.standard = f2
        }

        func parseMs(_ raw: String) -> Int64 {
            lock.lock()
            defer { lock.unlock() }
            if let date = fractional.date(from: raw) ?? standard.date(from: raw) {
                return max(0, Int64((date.timeIntervalSince1970 * 1000.0).rounded()))
            }
            return 0
        }
    }

    private static let isoDateParser = IsoDateParserBox()

    private static func parseIsoDateMs(_ raw: String) -> Int64 {
        guard !raw.isEmpty else { return 0 }
        return isoDateParser.parseMs(raw)
    }

    // MARK: - Regex Helpers (UTF-16 safe)

    private static func matchesFull(_ regex: NSRegularExpression, _ text: String) -> Bool {
        let ns = text as NSString
        guard let m = regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return false }
        return m.range.location == 0 && m.range.length == ns.length
    }

    private static func matchesAny(_ regex: NSRegularExpression, _ text: String) -> Bool {
        let ns = text as NSString
        return regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) != nil
    }

    private static func firstMatch(_ regex: NSRegularExpression, in text: String) -> NSTextCheckingResult? {
        let ns = text as NSString
        return regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length))
    }

    private static func capture(_ match: NSTextCheckingResult, in text: String, group: Int) -> String? {
        guard group < match.numberOfRanges else { return nil }
        let range = match.range(at: group)
        guard range.location != NSNotFound else { return nil }
        return (text as NSString).substring(with: range)
    }

    private static func firstCapture(_ regex: NSRegularExpression, in text: String, group: Int) -> String? {
        guard let m = firstMatch(regex, in: text) else { return nil }
        return capture(m, in: text, group: group)
    }

    private static func replaceRegex(_ regex: NSRegularExpression, in text: String, with template: String) -> String {
        let ns = text as NSString
        return regex.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: ns.length), withTemplate: template)
    }
}

/// WebVTT and YouTube timedtext XML (srv1/srv3) caption parser matching `omarchy/src/video_captions.cpp`.
public enum VideoCaptions {
    private static let entityRegex = try! NSRegularExpression(
        pattern: "&(#x[0-9a-fA-F]+|#\\d+|amp|lt|gt|quot|apos|nbsp);"
    )
    private static let tagRegex = try! NSRegularExpression(pattern: "<[^>]+>")
    private static let vttTsRegex = try! NSRegularExpression(
        pattern: "^(?:(\\d+):)?(\\d{1,2}):(\\d{2})(?:[.,](\\d{1,3}))?$"
    )
    private static let blockSplitRegex = try! NSRegularExpression(pattern: "\\n{2,}")
    private static let srv1TextRegex = try! NSRegularExpression(
        pattern: "<text\\b([^>]*)>([\\s\\S]*?)</text>",
        options: .caseInsensitive
    )
    private static let srv3PRegex = try! NSRegularExpression(
        pattern: "<p\\b([^>]*)>([\\s\\S]*?)</p>",
        options: .caseInsensitive
    )

    public static func parseWebVtt(_ vtt: String) -> [CaptionCue] {
        var text = vtt
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        text = text.replacingOccurrences(of: "\r\n", with: "\n")
        text = text.replacingOccurrences(of: "\r", with: "\n")

        let blocks = splitByRegex(blockSplitRegex, text)
        var cues: [CaptionCue] = []

        for block in blocks {
            let trimmed = block.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }
            if trimmed.hasPrefix("WEBVTT") || trimmed.hasPrefix("NOTE")
                || trimmed.hasPrefix("STYLE") || trimmed.hasPrefix("REGION")
            {
                continue
            }
            let lines = block.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
            guard let timingIndex = lines.firstIndex(where: { $0.contains("-->") }) else { continue }
            let timing = lines[timingIndex]
            guard let arrowRange = timing.range(of: "-->") else { continue }
            let startPart = String(timing[..<arrowRange.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            let afterArrow = String(timing[arrowRange.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
            let endPart = afterArrow.split(whereSeparator: { $0.isWhitespace }).first.map(String.init) ?? ""
            let startMs = parseVttTimestampMs(startPart)
            let endMs = parseVttTimestampMs(endPart)
            guard startMs >= 0, endMs > startMs else { continue }

            let bodyLines = lines[(timingIndex + 1)...]
            let body = cleanCueText(bodyLines.joined(separator: "\n"))
            guard !body.isEmpty else { continue }
            cues.append(CaptionCue(startMs: startMs, endMs: endMs, text: body))
        }

        return cues.enumerated().sorted { lhs, rhs in
            if lhs.element.startMs != rhs.element.startMs { return lhs.element.startMs < rhs.element.startMs }
            if lhs.element.endMs != rhs.element.endMs { return lhs.element.endMs < rhs.element.endMs }
            return lhs.offset < rhs.offset
        }.map(\.element)
    }

    public static func parseTimedTextXml(_ xml: String) -> [CaptionCue] {
        struct RawCue {
            let startMs: Int64
            let durMs: Int64
            let text: String
        }
        var rawCues: [RawCue] = []
        let ns = xml as NSString
        let fullRange = NSRange(location: 0, length: ns.length)

        for m in srv1TextRegex.matches(in: xml, range: fullRange) {
            let attrs = ns.substring(with: m.range(at: 1))
            guard let startSec = Double(xmlAttrValue(attrs, name: "start")),
                  startSec.isFinite, startSec >= 0
            else { continue }
            let durStr = xmlAttrValue(attrs, name: "dur")
            let durSec = durStr.isEmpty ? nil : Double(durStr)
            let body = cleanCueText(ns.substring(with: m.range(at: 2)))
            guard !body.isEmpty else { continue }
            let startMs = Int64((startSec * 1000.0).rounded())
            let durMs: Int64 = (durSec != nil && durSec!.isFinite && durSec! > 0) ? Int64((durSec! * 1000.0).rounded()) : 0
            rawCues.append(RawCue(startMs: startMs, durMs: durMs, text: body))
        }

        if rawCues.isEmpty {
            for m in srv3PRegex.matches(in: xml, range: fullRange) {
                let attrs = ns.substring(with: m.range(at: 1))
                let tStr = xmlAttrValue(attrs, name: "t")
                guard !tStr.isEmpty, let startVal = Double(tStr), startVal.isFinite, startVal >= 0 else { continue }
                let dStr = xmlAttrValue(attrs, name: "d")
                let durVal = dStr.isEmpty ? nil : Double(dStr)
                let body = cleanCueText(ns.substring(with: m.range(at: 2)))
                guard !body.isEmpty else { continue }
                let startMs = Int64(startVal.rounded())
                let durMs: Int64 = (durVal != nil && durVal!.isFinite && durVal! > 0) ? Int64(durVal!.rounded()) : 0
                rawCues.append(RawCue(startMs: startMs, durMs: durMs, text: body))
            }
        }

        guard !rawCues.isEmpty else { return [] }
        let sorted = rawCues.enumerated().sorted { lhs, rhs in
            if lhs.element.startMs != rhs.element.startMs { return lhs.element.startMs < rhs.element.startMs }
            return lhs.offset < rhs.offset
        }.map(\.element)

        var cues: [CaptionCue] = []
        cues.reserveCapacity(sorted.count)
        for i in 0..<sorted.count {
            let rc = sorted[i]
            let nextStart = (i + 1 < sorted.count) ? sorted[i + 1].startMs : 0
            let fallbackEnd = nextStart > rc.startMs ? min(nextStart, rc.startMs + 4000) : (rc.startMs + 2000)
            let endMs = rc.durMs > 0 ? (rc.startMs + rc.durMs) : fallbackEnd
            cues.append(CaptionCue(startMs: rc.startMs, endMs: max(rc.startMs + 1, endMs), text: rc.text))
        }
        return cues
    }

    public static func parseCaptions(_ raw: Data) -> [CaptionCue] {
        var text = String(decoding: raw, as: UTF8.self)
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        if trimmed.hasPrefix("WEBVTT") || trimmed.contains("-->") {
            let vtt = parseWebVtt(text)
            if !vtt.isEmpty { return vtt }
        }
        return parseTimedTextXml(text)
    }

    public static func activeCaption(in cues: [CaptionCue], atMs posMs: Int64) -> String {
        guard !cues.isEmpty, posMs >= 0 else { return "" }
        // Binary search for upper bound: first index where startMs > posMs.
        var lo = 0
        var hi = cues.count
        while lo < hi {
            let mid = lo + (hi - lo) / 2
            if cues[mid].startMs <= posMs {
                lo = mid + 1
            } else {
                hi = mid
            }
        }
        guard lo > 0 else { return "" }

        // Scan backward from lo - 1 to collect active overlapping cues.
        // Stop once we pass a safe lookback window of non-overlapping cues.
        var firstMatch = -1
        var extraMatches: [Int] = []
        var missStreak = 0
        var idx = lo - 1
        while idx >= 0 {
            let cue = cues[idx]
            if posMs < cue.endMs {
                if firstMatch == -1 {
                    firstMatch = idx
                } else {
                    if extraMatches.isEmpty {
                        extraMatches.append(firstMatch)
                    }
                    extraMatches.append(idx)
                }
                missStreak = 0
            } else {
                missStreak += 1
                if missStreak >= 8 && (posMs - cue.startMs) > 30_000 {
                    break
                }
            }
            idx -= 1
        }

        if firstMatch == -1 { return "" }
        if extraMatches.isEmpty { return cues[firstMatch].text }

        var lines: [String] = []
        lines.reserveCapacity(extraMatches.count)
        for matchIdx in extraMatches.reversed() {
            let text = cues[matchIdx].text
            if !lines.contains(text) {
                lines.append(text)
            }
        }
        return lines.joined(separator: "\n")
    }

    public static func decodeEntities(_ text: String) -> String {
        guard text.contains("&") else { return text }
        let ns = text as NSString
        let matches = entityRegex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        guard !matches.isEmpty else { return text }
        var out = ""
        var last = 0
        for m in matches {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let ent = ns.substring(with: m.range(at: 1))
            switch ent {
            case "amp": out += "&"
            case "lt": out += "<"
            case "gt": out += ">"
            case "quot": out += "\""
            case "apos": out += "'"
            case "nbsp": out += " "
            default:
                if ent.lowercased().hasPrefix("#x"),
                   let cp = UInt32(ent.dropFirst(2), radix: 16),
                   cp > 0, let scalar = UnicodeScalar(cp)
                {
                    out.append(Character(scalar))
                } else if ent.hasPrefix("#"),
                          let cp = UInt32(ent.dropFirst(1), radix: 10),
                          cp > 0, let scalar = UnicodeScalar(cp)
                {
                    out.append(Character(scalar))
                } else {
                    out += ns.substring(with: m.range)
                }
            }
            last = m.range.location + m.range.length
        }
        out += ns.substring(from: last)
        return out
    }

    private static func cleanCueText(_ raw: String) -> String {
        var text: String
        if raw.contains("<") {
            let ns = raw as NSString
            text = tagRegex.stringByReplacingMatches(in: raw, range: NSRange(location: 0, length: ns.length), withTemplate: "")
        } else {
            text = raw
        }
        text = decodeEntities(text)
        if text.contains("\r") {
            text = text.replacingOccurrences(of: "\r\n", with: "\n")
            text = text.replacingOccurrences(of: "\r", with: "\n")
        }
        return text
            .split(separator: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    private static func parseVttTimestampMs(_ raw: String) -> Int64 {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let ns = trimmed as NSString
        guard let m = vttTsRegex.firstMatch(in: trimmed, range: NSRange(location: 0, length: ns.length)) else {
            return -1
        }
        let hours: Int64 = m.range(at: 1).location == NSNotFound ? 0 : (Int64(ns.substring(with: m.range(at: 1))) ?? 0)
        guard let mins = Int64(ns.substring(with: m.range(at: 2))),
              let secs = Int64(ns.substring(with: m.range(at: 3))),
              mins < 60, secs < 60
        else {
            return -1
        }
        var msStr = m.range(at: 4).location == NSNotFound ? "" : ns.substring(with: m.range(at: 4))
        while msStr.count < 3 { msStr.append("0") }
        let millis = Int64(msStr.prefix(3)) ?? 0
        return ((hours * 3600 + mins * 60 + secs) * 1000) + millis
    }

    private static func isAsciiWhitespace(_ byte: UInt8) -> Bool {
        byte == 0x20 || byte == 0x09 || byte == 0x0A || byte == 0x0D || byte == 0x0C || byte == 0x0B
    }

    private static func asciiLower(_ byte: UInt8) -> UInt8 {
        (byte >= 0x41 && byte <= 0x5A) ? (byte + 32) : byte
    }

    private static func xmlAttrValue(_ attrs: String, name: String) -> String {
        let utf8 = attrs.utf8
        let nameUtf8 = name.utf8
        guard let firstNameByte = nameUtf8.first, utf8.count >= nameUtf8.count + 3 else { return "" }
        let firstLower = asciiLower(firstNameByte)

        var idx = utf8.startIndex
        var prevWasSpace = true
        while idx < utf8.endIndex {
            let b = utf8[idx]
            if prevWasSpace && asciiLower(b) == firstLower {
                var scan = idx
                var nameIdx = nameUtf8.startIndex
                var matched = true
                while nameIdx < nameUtf8.endIndex {
                    if scan == utf8.endIndex || asciiLower(utf8[scan]) != asciiLower(nameUtf8[nameIdx]) {
                        matched = false
                        break
                    }
                    utf8.formIndex(after: &scan)
                    nameUtf8.formIndex(after: &nameIdx)
                }
                if matched {
                    while scan < utf8.endIndex && isAsciiWhitespace(utf8[scan]) {
                        utf8.formIndex(after: &scan)
                    }
                    if scan < utf8.endIndex && utf8[scan] == 0x3D { // '='
                        utf8.formIndex(after: &scan)
                        while scan < utf8.endIndex && isAsciiWhitespace(utf8[scan]) {
                            utf8.formIndex(after: &scan)
                        }
                        if scan < utf8.endIndex {
                            let quote = utf8[scan]
                            if quote == 0x22 || quote == 0x27 { // '"' or '\''
                                utf8.formIndex(after: &scan)
                                let valStart = scan
                                while scan < utf8.endIndex && utf8[scan] != quote {
                                    utf8.formIndex(after: &scan)
                                }
                                if scan < utf8.endIndex {
                                    return String(decoding: utf8[valStart..<scan], as: UTF8.self)
                                }
                            }
                        }
                    }
                }
            }
            prevWasSpace = isAsciiWhitespace(b)
            utf8.formIndex(after: &idx)
        }
        return ""
    }

    private static func splitByRegex(_ regex: NSRegularExpression, _ text: String) -> [String] {
        let ns = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        var out: [String] = []
        var last = 0
        for m in matches {
            let chunk = ns.substring(with: NSRange(location: last, length: m.range.location - last))
            if !chunk.isEmpty { out.append(chunk) }
            last = m.range.location + m.range.length
        }
        let tail = ns.substring(from: last)
        if !tail.isEmpty { out.append(tail) }
        return out
    }
}
