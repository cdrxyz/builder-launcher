import BuilderCore
import Foundation

enum ApiError: LocalizedError {
    case message(String)
    case httpStatus(Int, String)
    case unauthorized

    var errorDescription: String? {
        switch self {
        case .message(let text):
            return text
        case .httpStatus(let code, let text):
            return text.isEmpty ? "HTTP \(code)" : text
        case .unauthorized:
            return "Sign in required."
        }
    }
}

@MainActor
final class ApiClient {
    var session: AccountSession?
    var onSessionUpdated: ((AccountSession) -> Void)?
    var onSessionExpired: (() -> Void)?

    private let urlSession: URLSession
    private var refreshTask: Task<AccountSession?, Never>?

    init() {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 180
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        self.urlSession = URLSession(configuration: config)
    }

    var apiBase: String {
        var raw = (session?.apiBase ?? AccountSession.defaultApiBase)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        while raw.hasSuffix("/") { raw.removeLast() }
        return raw.isEmpty ? AccountSession.defaultApiBase : raw
    }

    // MARK: - Auth

    func login(email: String, password: String, base: String) async throws -> AccountSession {
        let cleanBase = normalizeBase(base)
        let payload: JsonValue = .object([
            "email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines)),
            "password": .string(password),
        ])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/login",
            baseOverride: cleanBase,
            body: try payload.encodeData(),
            authenticated: false
        )
        return try parseAuthResponse(data, base: cleanBase, includeAi: session?.includeAi ?? false)
    }

    func signup(email: String, password: String, code: String, base: String) async throws -> AccountSession {
        let cleanBase = normalizeBase(base)
        let payload: JsonValue = .object([
            "email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines)),
            "password": .string(password),
            "code": .string(code.trimmingCharacters(in: .whitespacesAndNewlines)),
        ])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/signup",
            baseOverride: cleanBase,
            body: try payload.encodeData(),
            authenticated: false
        )
        return try parseAuthResponse(data, base: cleanBase, includeAi: session?.includeAi ?? false)
    }

    func logout() async {
        guard let current = session else { return }
        let payload: JsonValue = .object(["refreshToken": .string(current.refreshToken)])
        _ = try? await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/logout",
            body: try? payload.encodeData(),
            authenticated: true,
            allowRefresh: false
        )
    }

    // MARK: - Vault

    func getVault() async throws -> (revision: Int, document: JsonValue?) {
        let data = try await sendWorkerRequest(method: "GET", path: "/api/vault", authenticated: true)
        let root = try JsonValue.parse(data)
        let rev = root["revision"]?.intValue ?? 0
        if let doc = root["document"], !doc.isNull {
            return (rev, doc)
        }
        return (rev, nil)
    }

    func putVault(_ doc: JsonValue) async throws -> (revision: Int, document: JsonValue) {
        let payload: JsonValue = .object(["document": doc])
        let data = try await sendWorkerRequest(
            method: "PUT",
            path: "/api/vault",
            body: try payload.encodeData(),
            authenticated: true
        )
        let root = try JsonValue.parse(data)
        let rev = root["revision"]?.intValue ?? 0
        let merged = root["document"] ?? doc
        return (rev, merged)
    }

    // MARK: - Direct Encrypted S3 Backup (AWS SigV4)

    func s3Get(creds: S3Credentials) async throws -> Data {
        try await s3Request(method: "GET", creds: creds, payload: Data(), extraHeaders: [:])
    }

    func s3Put(creds: S3Credentials, encryptedBlob: Data) async throws {
        _ = try await s3Request(
            method: "PUT",
            creds: creds,
            payload: encryptedBlob,
            extraHeaders: ["content-type": "application/octet-stream"]
        )
    }

    private func s3Request(
        method: String,
        creds: S3Credentials,
        payload: Data,
        extraHeaders: [String: String]
    ) async throws -> Data {
        let endpoint = creds.endpoint.trimmingCharacters(in: .whitespacesAndNewlines)
        let bucket = creds.bucket.trimmingCharacters(in: .whitespacesAndNewlines)
        let accessKey = creds.accessKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let secretKey = creds.secretKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard S3Signer.credentialsReady(
            endpoint: endpoint,
            bucket: bucket,
            accessKey: accessKey,
            secretKey: secretKey
        ) else {
            throw ApiError.message("S3 endpoint must start with https:// or http:// and all keys are required.")
        }

        let targetUrlString = S3Signer.objectUrl(endpoint: endpoint, bucket: bucket)
        guard let url = URL(string: targetUrlString) else {
            throw ApiError.message("Invalid S3 endpoint or bucket URL.")
        }

        let region = S3Signer.regionFor(endpoint)
        let amzDate = S3Signer.amzDateUtc()
        let signed = S3Signer.sign(
            method: method,
            url: targetUrlString,
            accessKey: accessKey,
            secretKey: secretKey,
            region: region,
            payload: payload,
            amzDate: amzDate,
            extraHeaders: extraHeaders
        )

        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 60
        if method != "GET" {
            req.httpBody = payload
        }
        for (k, v) in signed {
            if k == "host" { continue }
            let headerName: String
            switch k {
            case "authorization": headerName = "Authorization"
            case "content-type": headerName = "Content-Type"
            default: headerName = k
            }
            req.setValue(v, forHTTPHeaderField: headerName)
        }

        let (data, resp) = try await urlSession.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ApiError.message("S3 network error.")
        }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 404 {
                throw ApiError.httpStatus(404, "No S3 backup found in bucket.")
            }
            if http.statusCode == 403 {
                throw ApiError.httpStatus(403, "S3 access denied — check access key, secret key, and bucket permissions.")
            }
            throw ApiError.httpStatus(http.statusCode, extractErrorMessage(from: data))
        }
        return data
    }

    // MARK: - Videos (Direct Residential-IP InnerTube -> Piped -> Worker Fallback)

    func resolveVideo(id rawId: String, resolver: String = "") async throws -> ResolvedVideo {
        let id = VideoCore.youtubeId(rawId)
        guard !id.isEmpty else {
            throw ApiError.message("Paste a YouTube URL.")
        }

        // 1. Direct InnerTube from iPhone's residential IP
        for attempt in VideoCore.innerTubePlayerAttempts(videoId: id) {
            var req = URLRequest(url: attempt.url)
            req.httpMethod = "POST"
            req.httpBody = attempt.body
            req.timeoutInterval = 18
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            req.setValue(attempt.userAgent, forHTTPHeaderField: "User-Agent")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse,
               (200..<300).contains(http.statusCode)
            {
                let parsed = VideoCore.parseInnerTubePlayer(data)
                if parsed.ok {
                    return parsed
                }
            }
        }

        // 2. Optional Piped resolver
        let cleanResolver = normalizeBase(resolver)
        if !resolver.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let pipedUrl = URL(string: "\(cleanResolver)/streams/\(urlEncode(id))")
        {
            var req = URLRequest(url: pipedUrl)
            req.timeoutInterval = 15
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse,
               (200..<300).contains(http.statusCode)
            {
                let parsed = VideoCore.parsePipedStreams(data, id: id, resolverOrigin: cleanResolver)
                if parsed.ok {
                    return parsed
                }
            }
        }

        // 3. Worker fallback
        if session?.isSignedIn == true {
            var path = "/api/videos/resolve?id=\(urlEncode(id))"
            if !resolver.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                path += "&resolver=\(urlEncode(cleanResolver))"
            }
            let data = try await sendWorkerRequest(method: "GET", path: path, authenticated: true)
            let parsed = parseWorkerResolvedVideo(data, fallbackId: id)
            if parsed.ok {
                return parsed
            }
            throw ApiError.message(parsed.reason.isEmpty ? "Could not play that video." : parsed.reason)
        }

        throw ApiError.message("Could not play that video.")
    }

    func searchVideos(query: String, resolver: String = "") async throws -> [VideoSearchHit] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return [] }

        // 1. Direct InnerTube search
        let searchReq = VideoCore.innerTubeSearchRequest(query: q)
        var req = URLRequest(url: searchReq.url)
        req.httpMethod = "POST"
        req.httpBody = searchReq.body
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(searchReq.userAgent, forHTTPHeaderField: "User-Agent")
        if let (data, resp) = try? await urlSession.data(for: req),
           let http = resp as? HTTPURLResponse,
           (200..<300).contains(http.statusCode)
        {
            let hits = VideoCore.parseInnerTubeSearch(data)
            if !hits.isEmpty {
                return hits
            }
        }

        // 2. Optional Piped search
        let cleanResolver = normalizeBase(resolver)
        if !resolver.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let pipedUrl = URL(string: "\(cleanResolver)/search?q=\(urlEncode(q))&filter=videos")
        {
            var pReq = URLRequest(url: pipedUrl)
            pReq.timeoutInterval = 15
            pReq.setValue("application/json", forHTTPHeaderField: "Accept")
            if let (data, resp) = try? await urlSession.data(for: pReq),
               let http = resp as? HTTPURLResponse,
               (200..<300).contains(http.statusCode)
            {
                let hits = VideoCore.parsePipedSearch(data)
                if !hits.isEmpty {
                    return hits
                }
            }
        }

        // 3. Worker fallback
        if session?.isSignedIn == true {
            var path = "/api/videos/search?q=\(urlEncode(q))"
            if !resolver.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                path += "&resolver=\(urlEncode(cleanResolver))"
            }
            let data = try await sendWorkerRequest(method: "GET", path: path, authenticated: true)
            return parseWorkerSearchResults(data)
        }
        return []
    }

    func fetchSponsorBlock(videoId: String) async -> [SponsorSegment] {
        let id = VideoCore.youtubeId(videoId)
        guard !id.isEmpty else { return [] }
        let cats = "[\"sponsor\",\"selfpromo\",\"interaction\",\"intro\",\"outro\",\"preview\"]"
        if let directUrl = URL(string: "https://sponsor.ajay.app/api/skipSegments?videoID=\(urlEncode(id))&categories=\(urlEncode(cats))") {
            var req = URLRequest(url: directUrl)
            req.timeoutInterval = 8
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse
            {
                if http.statusCode == 404 { return [] }
                if (200..<300).contains(http.statusCode) {
                    return VideoCore.parseSponsorBlockSegments(data)
                }
            }
        }
        if session?.isSignedIn == true,
           let data = try? await sendWorkerRequest(method: "GET", path: "/api/videos/sponsorblock?id=\(urlEncode(id))", authenticated: true)
        {
            if let root = try? JsonValue.parse(data), let segs = root["segments"]?.arrayValue {
                return segs.compactMap { val -> SponsorSegment? in
                    guard let obj = val.objectValue,
                          let startMs = obj["startMs"]?.int64Value,
                          let endMs = obj["endMs"]?.int64Value,
                          endMs > startMs
                    else { return nil }
                    let cat = obj["category"]?.stringValue ?? "sponsor"
                    return SponsorSegment(startMs: startMs, endMs: endMs, category: cat)
                }
            }
            return VideoCore.parseSponsorBlockSegments(data)
        }
        return []
    }

    func fetchChannelFeed(channelId: String) async throws -> YouTubeChannelFeed {
        let id = VideoCore.extractChannelId(channelId)
        guard !id.isEmpty else { throw ApiError.message("Invalid channel ID.") }
        if let feedUrl = URL(string: VideoCore.channelFeedUrl(id)) {
            var req = URLRequest(url: feedUrl)
            req.timeoutInterval = 15
            req.setValue(VideoCore.webUserAgent, forHTTPHeaderField: "User-Agent")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse,
               (200..<300).contains(http.statusCode)
            {
                var parsed = VideoCore.parseYouTubeChannelFeed(data)
                if parsed.channelId.isEmpty { parsed.channelId = id }
                if parsed.feedUrl.isEmpty { parsed.feedUrl = VideoCore.channelFeedUrl(id) }
                if !parsed.title.isEmpty || !parsed.videos.isEmpty {
                    return parsed
                }
            }
        }
        if session?.isSignedIn == true {
            let data = try await sendWorkerRequest(
                method: "GET",
                path: "/api/videos/channel?id=\(urlEncode(id))",
                authenticated: true
            )
            return parseWorkerChannelFeed(data, fallbackId: id)
        }
        throw ApiError.message("Could not load channel feed.")
    }

    func resolveChannelFromInput(_ raw: String) async throws -> YouTubeChannelFeed {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let direct = VideoCore.extractChannelId(trimmed)
        if !direct.isEmpty {
            return try await fetchChannelFeed(channelId: direct)
        }

        let targetStr: String
        if trimmed.hasPrefix("@") {
            targetStr = "https://www.youtube.com/\(trimmed)"
        } else if trimmed.contains("://") {
            targetStr = trimmed
        } else {
            targetStr = "https://\(trimmed)"
        }

        if let url = URL(string: targetStr) {
            var req = URLRequest(url: url)
            req.timeoutInterval = 15
            req.setValue(VideoCore.webUserAgent, forHTTPHeaderField: "User-Agent")
            req.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse,
               (200..<300).contains(http.statusCode)
            {
                let html = String(decoding: data, as: UTF8.self)
                let cid = VideoCore.extractChannelIdFromHtml(html)
                if !cid.isEmpty {
                    return try await fetchChannelFeed(channelId: cid)
                }
            }
        }

        if session?.isSignedIn == true {
            let data = try await sendWorkerRequest(
                method: "GET",
                path: "/api/videos/channel?url=\(urlEncode(targetStr))",
                authenticated: true
            )
            let feed = parseWorkerChannelFeed(data, fallbackId: "")
            if !feed.channelId.isEmpty {
                return feed
            }
        }
        throw ApiError.message("Could not resolve YouTube channel.")
    }

    func fetchCaptions(trackUrl: String, resolver: String = "") async -> [CaptionCue] {
        let trimmed = trackUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        if let directUrl = URL(string: trimmed) {
            var req = URLRequest(url: directUrl)
            req.timeoutInterval = 12
            req.setValue(VideoCore.webUserAgent, forHTTPHeaderField: "User-Agent")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse,
               (200..<300).contains(http.statusCode)
            {
                let cues = VideoCaptions.parseCaptions(data)
                if !cues.isEmpty { return cues }
            }
        }
        if session?.isSignedIn == true {
            var path = "/api/videos/captions?url=\(urlEncode(trimmed))"
            let cleanResolver = normalizeBase(resolver)
            if !resolver.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                path += "&resolver=\(urlEncode(cleanResolver))"
            }
            if let data = try? await sendWorkerRequest(method: "GET", path: path, authenticated: true) {
                return VideoCaptions.parseCaptions(data)
            }
        }
        return []
    }

    func downloadFile(from remoteUrl: URL, to destination: URL) async throws {
        var req = URLRequest(url: remoteUrl)
        req.timeoutInterval = 300
        let host = (remoteUrl.host ?? "").lowercased()
        if host == "googlevideo.com" || host.hasSuffix(".googlevideo.com")
            || host == "youtube.com" || host.hasSuffix(".youtube.com")
        {
            req.setValue(VideoCore.androidVrUserAgent, forHTTPHeaderField: "User-Agent")
        }
        let (tempUrl, resp) = try await urlSession.download(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw ApiError.message("Download failed.")
        }
        let fm = FileManager.default
        try fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        if fm.fileExists(atPath: destination.path) {
            try fm.removeItem(at: destination)
        }
        try fm.moveItem(at: tempUrl, to: destination)
    }

    // MARK: - Articles & Article TTS

    func fetchArticle(url: String) async throws -> ArticleFetchResult {
        // Native residential-IP ladder: fetch the page with BPC-style strategies
        // (crawler UA / social referer), extract through the shared Worker
        // extractor, and keep the first clean full text. AMP copies advertised by
        // a fetched page join the queue. When every live attempt is blocked or
        // paywalled, fall back to the server ladder, which adds the archives.
        var queue = ArticleFetchCore.attemptQueue(for: url)
        var teaser: ArticleFetchResult?
        var tried = Set<String>()
        var i = 0
        while i < queue.count && i < 8 {
            let attempt = queue[i]
            i += 1
            let key = "\(attempt.url)|\(attempt.userAgent)|\(attempt.referer)"
            if tried.contains(key) { continue }
            tried.insert(key)
            guard let html = await fetchRawHtml(url: attempt.url, userAgent: attempt.userAgent, referer: attempt.referer),
                  !html.isEmpty,
                  let extracted = try? await extractClientHtml(url: attempt.url, html: html)
            else { continue }
            if let amp = extracted.ampUrl, !amp.isEmpty, !queue.contains(where: { $0.url == amp }) {
                queue.append(ArticleFetchCore.FetchAttempt(url: amp, userAgent: ArticleFetchCore.appUserAgent))
            }
            if extracted.blocked { continue }
            let text = extracted.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }
            let result = ArticleFetchResult(
                url: extracted.url.isEmpty ? attempt.url : extracted.url,
                title: extracted.title.isEmpty ? "Article" : extracted.title,
                publication: extracted.publication,
                text: extracted.text
            )
            if !extracted.paywalled { return result }
            if teaser == nil { teaser = result }
        }
        if let teaser { return teaser }
        return try await fetchArticleViaWorker(url: url)
    }

    private func fetchRawHtml(url: String, userAgent: String, referer: String) async -> String? {
        guard let u = URL(string: url),
              let scheme = u.scheme?.lowercased(),
              scheme == "http" || scheme == "https"
        else { return nil }
        var req = URLRequest(url: u)
        req.httpMethod = "GET"
        req.timeoutInterval = 20
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        req.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "Accept")
        if !referer.isEmpty { req.setValue(referer, forHTTPHeaderField: "Referer") }
        guard let (data, resp) = try? await urlSession.data(for: req),
              let http = resp as? HTTPURLResponse,
              (200..<300).contains(http.statusCode)
        else { return nil }
        return String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1)
    }

    private struct ExtractedArticle {
        let url: String
        let title: String
        let publication: String
        let text: String
        let blocked: Bool
        let paywalled: Bool
        let ampUrl: String?
    }

    private func extractClientHtml(url: String, html: String) async throws -> ExtractedArticle {
        let obj: [String: JsonValue] = ["url": .string(url), "html": .string(html)]
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/articles/extract",
            body: try JsonValue.object(obj).encodeData(),
            authenticated: true,
            timeout: 30
        )
        let root = try JsonValue.parse(data)
        return ExtractedArticle(
            url: root["url"]?.stringValue ?? url,
            title: root["title"]?.stringValue ?? "",
            publication: root["publication"]?.stringValue ?? "",
            text: root["text"]?.stringValue ?? "",
            blocked: root["blocked"]?.boolValue ?? false,
            paywalled: root["paywalled"]?.boolValue ?? false,
            ampUrl: root["ampUrl"]?.stringValue
        )
    }

    private func fetchArticleViaWorker(url: String) async throws -> ArticleFetchResult {
        let data = try await sendWorkerRequest(
            method: "GET",
            path: "/api/articles?url=\(urlEncode(url))",
            authenticated: true
        )
        let root = try JsonValue.parse(data)
        let resolvedUrl = root["url"]?.stringValue ?? url
        let title = root["title"]?.stringValue ?? "Article"
        let pub = root["publication"]?.stringValue ?? ""
        let text = root["text"]?.stringValue ?? ""
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw ApiError.message("Could not extract article text.")
        }
        return ArticleFetchResult(url: resolvedUrl, title: title, publication: pub, text: text)
    }

    func probeArticleAudio(articleId: String, hash: String, voice: String) async throws -> [Int] {
        let v = ArticleAudioCore.normalizeArticleVoice(voice)
        let path = "/api/articles/audio?id=\(urlEncode(articleId))&hash=\(urlEncode(hash))&voice=\(urlEncode(v))"
        let data = try await sendWorkerRequest(method: "GET", path: path, authenticated: true)
        let root = try JsonValue.parse(data)
        return (root["ready"]?.arrayValue ?? []).compactMap { $0.intValue }
    }

    func generateArticleAudio(
        articleId: String,
        text: String,
        voice: String,
        index: Int,
        bearer: String = ""
    ) async throws -> (ready: Bool, total: Int, index: Int) {
        var obj: [String: JsonValue] = [
            "id": .string(articleId),
            "text": .string(String(text.prefix(ArticleAudioCore.speakStoreChars))),
            "voice": .string(ArticleAudioCore.normalizeArticleVoice(voice)),
            "index": .int(index),
        ]
        if !bearer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            obj["bearer"] = .string(bearer.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/articles/audio",
            body: try JsonValue.object(obj).encodeData(),
            authenticated: true,
            timeout: 180
        )
        let root = try JsonValue.parse(data)
        return (
            ready: root["ready"]?.boolValue ?? false,
            total: root["total"]?.intValue ?? 0,
            index: root["index"]?.intValue ?? index
        )
    }

    func downloadArticleAudioPiece(articleId: String, hash: String, voice: String, index: Int) async throws -> Data {
        let v = ArticleAudioCore.normalizeArticleVoice(voice)
        let path = "/api/articles/audio?id=\(urlEncode(articleId))&hash=\(urlEncode(hash))&voice=\(urlEncode(v))&index=\(index)"
        return try await sendWorkerRequest(method: "GET", path: path, authenticated: true, timeout: 60)
    }

    // MARK: - Podcasts

    func searchPodcasts(query: String) async throws -> [PodcastSearchHit] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return [] }

        if let data = try? await sendWorkerRequest(
            method: "GET",
            path: "/api/podcasts/search?q=\(urlEncode(q))",
            authenticated: false
        ) {
            let hits = parseItunesPodcastHits(data)
            if !hits.isEmpty { return hits }
        }

        if let itunesUrl = URL(string: "https://itunes.apple.com/search?media=podcast&limit=10&term=\(urlEncode(q))") {
            var req = URLRequest(url: itunesUrl)
            req.timeoutInterval = 12
            let (data, resp) = try await urlSession.data(for: req)
            if let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) {
                return parseItunesPodcastHits(data)
            }
        }
        return []
    }

    func fetchPodcastFeed(url: String) async throws -> PodcastParsedFeed {
        let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw ApiError.message("Feed URL is empty.") }

        if let directUrl = URL(string: trimmed) {
            var req = URLRequest(url: directUrl)
            req.timeoutInterval = 20
            req.setValue("application/rss+xml, application/xml, text/xml, */*", forHTTPHeaderField: "Accept")
            req.setValue("BuilderLauncher/0.1 (+https://cdr.xyz)", forHTTPHeaderField: "User-Agent")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse,
               (200..<300).contains(http.statusCode)
            {
                let parsed = PodcastRssParser.parse(data, feedUrl: trimmed)
                if !parsed.episodes.isEmpty || parsed.title != trimmed {
                    return parsed
                }
            }
        }

        let data = try await sendWorkerRequest(
            method: "GET",
            path: "/api/feed?url=\(urlEncode(trimmed))",
            authenticated: true
        )
        return PodcastRssParser.parse(data, feedUrl: trimmed)
    }

    // MARK: - Weather & Stocks

    func searchWeather(query: String) async throws -> [WeatherCity] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard q.count >= 2 else { return [] }
        let data = try await sendWorkerRequest(
            method: "GET",
            path: "/api/weather/search?q=\(urlEncode(q))",
            authenticated: false
        )
        let root = try JsonValue.parse(data)
        return (root["results"]?.arrayValue ?? []).compactMap { val -> WeatherCity? in
            guard let obj = val.objectValue,
                  let name = obj["name"]?.stringValue,
                  let lat = obj["latitude"]?.doubleValue,
                  let lon = obj["longitude"]?.doubleValue
            else { return nil }
            return WeatherCity(
                name: name,
                admin: obj["admin1"]?.stringValue ?? "",
                country: obj["country"]?.stringValue ?? "",
                lat: lat,
                lon: lon
            )
        }
    }

    func fetchWeather(cityName: String, lat: Double, lon: Double) async throws -> WeatherSnapshot {
        async let forecastData = sendWorkerRequest(
            method: "GET",
            path: "/api/weather/forecast?lat=\(lat)&lon=\(lon)",
            authenticated: false
        )
        async let airData = try? sendWorkerRequest(
            method: "GET",
            path: "/api/weather/air?lat=\(lat)&lon=\(lon)",
            authenticated: false
        )

        let fData = try await forecastData
        let aData = await airData

        let root = try JsonValue.parse(fData)
        let cur = root["current"]?.objectValue ?? [:]
        let tempC = cur["temperature_2m"]?.doubleValue ?? 0
        let apparentC = cur["apparent_temperature"]?.doubleValue ?? tempC
        let code = cur["weather_code"]?.intValue ?? 0
        let humidity = cur["relative_humidity_2m"]?.intValue ?? 0
        let windKmh = cur["wind_speed_10m"]?.doubleValue ?? 0

        let hourlyObj = root["hourly"]?.objectValue ?? [:]
        let hTimes = hourlyObj["time"]?.arrayValue ?? []
        let hTemps = hourlyObj["temperature_2m"]?.arrayValue ?? []
        let hCodes = hourlyObj["weather_code"]?.arrayValue ?? []
        let hPrecs = hourlyObj["precipitation_probability"]?.arrayValue ?? []
        let hUvs = hourlyObj["uv_index"]?.arrayValue ?? []

        var hourly: [WeatherHourly] = []
        let nowPrefix = weatherCurrentHourPrefix(
            currentTime: cur["time"]?.stringValue,
            utcOffsetSeconds: root["utc_offset_seconds"]?.intValue
        )
        let startIndex = hTimes.firstIndex(where: { ($0.stringValue ?? "") >= nowPrefix }) ?? 0
        let endIndex = min(hTimes.count, startIndex + 24)
        for idx in startIndex..<endIndex {
            let t = hTimes[idx].stringValue ?? ""
            let tc = idx < hTemps.count ? (hTemps[idx].doubleValue ?? tempC) : tempC
            let c = idx < hCodes.count ? (hCodes[idx].intValue ?? 0) : 0
            let p = idx < hPrecs.count ? (hPrecs[idx].intValue ?? 0) : 0
            hourly.append(WeatherHourly(time: t, tempC: tc, code: c, precipProb: p))
        }
        let currentUv = startIndex < hUvs.count ? (hUvs[startIndex].doubleValue ?? 0) : 0

        let dailyObj = root["daily"]?.objectValue ?? [:]
        let dDates = dailyObj["time"]?.arrayValue ?? []
        let dCodes = dailyObj["weather_code"]?.arrayValue ?? []
        let dMax = dailyObj["temperature_2m_max"]?.arrayValue ?? []
        let dMin = dailyObj["temperature_2m_min"]?.arrayValue ?? []
        let dPrec = dailyObj["precipitation_probability_max"]?.arrayValue ?? []
        let dRise = dailyObj["sunrise"]?.arrayValue ?? []
        let dSet = dailyObj["sunset"]?.arrayValue ?? []
        let dUv = dailyObj["uv_index_max"]?.arrayValue ?? []

        var daily: [WeatherDaily] = []
        for idx in 0..<dDates.count {
            daily.append(WeatherDaily(
                date: dDates[idx].stringValue ?? "",
                code: idx < dCodes.count ? (dCodes[idx].intValue ?? 0) : 0,
                maxC: idx < dMax.count ? (dMax[idx].doubleValue ?? 0) : 0,
                minC: idx < dMin.count ? (dMin[idx].doubleValue ?? 0) : 0,
                precipProb: idx < dPrec.count ? (dPrec[idx].intValue ?? 0) : 0,
                sunrise: idx < dRise.count ? (dRise[idx].stringValue ?? "") : "",
                sunset: idx < dSet.count ? (dSet[idx].stringValue ?? "") : "",
                uvMax: idx < dUv.count ? (dUv[idx].doubleValue ?? 0) : 0
            ))
        }

        var aqiUs: Int?
        if let aData, let aRoot = try? JsonValue.parse(aData) {
            aqiUs = aRoot["current"]?["us_aqi"]?.intValue
        }

        return WeatherSnapshot(
            cityName: cityName,
            tempC: tempC,
            apparentC: apparentC,
            code: code,
            humidity: humidity,
            windKmh: windKmh,
            uvIndex: currentUv,
            aqiUs: aqiUs,
            sunrise: daily.first?.sunrise ?? "",
            sunset: daily.first?.sunset ?? "",
            hourly: hourly,
            daily: daily,
            fetchedAt: Date()
        )
    }

    func searchStocks(query: String) async throws -> [StockSearchHit] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return [] }
        let data = try await sendWorkerRequest(
            method: "GET",
            path: "/api/yahoo/search?q=\(urlEncode(q))",
            authenticated: false
        )
        let root = try JsonValue.parse(data)
        return (root["quotes"]?.arrayValue ?? []).compactMap { val -> StockSearchHit? in
            guard let obj = val.objectValue,
                  let symbol = obj["symbol"]?.stringValue,
                  !symbol.isEmpty
            else { return nil }
            let name = obj["shortname"]?.stringValue ?? obj["longname"]?.stringValue ?? symbol
            let exch = obj["exchDisp"]?.stringValue ?? obj["exchange"]?.stringValue ?? ""
            return StockSearchHit(symbol: symbol, name: name, exchange: exch)
        }
    }

    func fetchStockChart(symbol: String, range: String = "1d", interval: String = "5m") async throws -> StockChartData {
        let s = symbol.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let path = "/api/yahoo/chart?symbol=\(urlEncode(s))&range=\(urlEncode(range))&interval=\(urlEncode(interval))"
        let data = try await sendWorkerRequest(method: "GET", path: path, authenticated: false)
        let root = try JsonValue.parse(data)
        guard let result = root["chart"]?["result"]?[0]?.objectValue else {
            throw ApiError.message("No chart data for \(s).")
        }
        let meta = result["meta"]?.objectValue ?? [:]
        let name = meta["shortName"]?.stringValue ?? meta["longName"]?.stringValue ?? s
        let currency = meta["currency"]?.stringValue ?? "USD"
        let price = meta["regularMarketPrice"]?.doubleValue ?? 0
        let prevClose = meta["chartPreviousClose"]?.doubleValue
            ?? meta["previousClose"]?.doubleValue
            ?? price

        let rawTs = result["timestamp"]?.arrayValue ?? []
        let closes = result["indicators"]?["quote"]?[0]?["close"]?.arrayValue ?? []
        var points: [Double] = []
        var timestamps: [Int64] = []
        for idx in 0..<min(rawTs.count, closes.count) {
            if let val = closes[idx].doubleValue, val.isFinite {
                points.append(val)
                timestamps.append(rawTs[idx].int64Value ?? 0)
            }
        }
        return StockChartData(
            symbol: s,
            name: name,
            currency: currency,
            price: price > 0 ? price : (points.last ?? 0),
            previousClose: prevClose > 0 ? prevClose : (points.first ?? price),
            points: points,
            timestamps: timestamps
        )
    }

    // MARK: - AI & Direct LAN Hermes

    func probeHermes(webUrl rawWeb: String, apiBase rawApi: String, apiKey: String) async -> HermesProbeResult {
        let web = HermesCore.normalizeHermesUrl(rawWeb)
        let api = HermesCore.normalizeHermesUrl(rawApi)
        if web.isEmpty && api.isEmpty {
            return HermesProbeResult(
                ok: false,
                mode: "none",
                status: 0,
                message: "Set a Hermes Web UI or API URL first.",
                webUrl: "",
                apiBase: ""
            )
        }

        let resolved = HermesCore.hermesResolvedUrls(webUrl: web, baseUrl: api)
        let directPreferred = HermesCore.isLocalOrLanUrl(resolved.webUrl)
            || HermesCore.isLocalOrLanUrl(resolved.apiBase)
            || resolved.webUrl.lowercased().hasPrefix("http://")
            || resolved.apiBase.lowercased().hasPrefix("http://")
            || session?.isSignedIn != true

        if directPreferred {
            let apiFirst = web.isEmpty && !api.isEmpty
            if apiFirst {
                let first = await probeHermesApiDirect(apiBase: resolved.apiBase, apiKey: apiKey, webUrl: resolved.webUrl)
                if first.ok || resolved.webUrl.isEmpty || resolved.webUrl == resolved.apiBase {
                    return first
                }
                let fallback = await probeHermesWebUiDirect(webUrl: resolved.webUrl, apiKey: apiKey, apiBase: resolved.apiBase)
                return fallback.ok ? fallback : first
            } else {
                let first = await probeHermesWebUiDirect(webUrl: resolved.webUrl, apiKey: apiKey, apiBase: resolved.apiBase)
                if first.ok || resolved.apiBase.isEmpty || resolved.apiBase == resolved.webUrl {
                    return first
                }
                let fallback = await probeHermesApiDirect(apiBase: resolved.apiBase, apiKey: apiKey, webUrl: resolved.webUrl)
                return fallback.ok ? fallback : first
            }
        }

        let payload: JsonValue = .object([
            "webUrl": .string(web),
            "apiBase": .string(api),
            "apiKey": .string(apiKey),
        ])
        if let body = try? payload.encodeData(),
           let data = try? await sendWorkerRequest(method: "POST", path: "/api/ai/hermes/probe", body: body, authenticated: true),
           let root = try? JsonValue.parse(data)
        {
            return HermesProbeResult(
                ok: root["ok"]?.boolValue ?? false,
                mode: root["mode"]?.stringValue ?? "worker",
                status: root["status"]?.intValue ?? 0,
                message: root["message"]?.stringValue ?? root["error"]?.stringValue ?? "Probe finished.",
                webUrl: root["webUrl"]?.stringValue ?? resolved.webUrl,
                apiBase: root["apiBase"]?.stringValue ?? resolved.apiBase
            )
        }
        return await probeHermesWebUiDirect(webUrl: resolved.webUrl, apiKey: apiKey, apiBase: resolved.apiBase)
    }

    func fetchHermesModels(webUrl: String, apiBase: String, apiKey: String) async throws -> HermesModelCatalog {
        let resolved = HermesCore.hermesResolvedUrls(webUrl: webUrl, baseUrl: apiBase)
        guard !resolved.webUrl.isEmpty || !resolved.apiBase.isEmpty else {
            throw ApiError.message("Set a Hermes Web UI or API URL first.")
        }
        let useDirect = HermesCore.isLocalOrLanUrl(resolved.webUrl)
            || HermesCore.isLocalOrLanUrl(resolved.apiBase)
            || resolved.webUrl.lowercased().hasPrefix("http://")
            || resolved.apiBase.lowercased().hasPrefix("http://")
            || !HermesCore.isPublicHttpsUrl(resolved.webUrl)

        if !useDirect {
            let body = try JsonValue.object([
                "webUrl": .string(webUrl),
                "apiBase": .string(apiBase),
                "apiKey": .string(apiKey),
            ]).encodeData()
            let data = try await sendWorkerRequest(
                method: "POST",
                path: "/api/ai/hermes/models",
                body: body,
                authenticated: true,
                timeout: 15
            )
            return HermesCore.parseModelsCatalog(data)
        }

        if !resolved.webUrl.isEmpty {
            let root = normalizeBase(resolved.webUrl)
            await authenticateHermesWebUi(root: root, apiKey: apiKey)
            for path in ["/api/models", "/api/providers"] {
                if let url = URL(string: "\(root)\(path)") {
                    var req = URLRequest(url: url)
                    req.timeoutInterval = 12
                    req.setValue("application/json", forHTTPHeaderField: "Accept")
                    if !apiKey.isEmpty {
                        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
                    }
                    if let (data, resp) = try? await urlSession.data(for: req),
                       let http = resp as? HTTPURLResponse,
                       (200..<300).contains(http.statusCode)
                    {
                        let catalog = HermesCore.parseModelsCatalog(data)
                        if !catalog.groups.isEmpty { return catalog }
                    }
                }
            }
        }

        if !resolved.apiBase.isEmpty {
            let chatRoot = HermesCore.hermesChatRoot(resolved.apiBase)
            if let url = URL(string: "\(chatRoot)/models") {
                var req = URLRequest(url: url)
                req.timeoutInterval = 12
                req.setValue("application/json", forHTTPHeaderField: "Accept")
                if !apiKey.isEmpty {
                    req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
                }
                if let (data, resp) = try? await urlSession.data(for: req),
                   let http = resp as? HTTPURLResponse,
                   (200..<300).contains(http.statusCode)
                {
                    let catalog = HermesCore.parseModelsCatalog(data)
                    if !catalog.groups.isEmpty { return catalog }
                }
            }
        }
        throw ApiError.message("Could not load models from Hermes.")
    }

    func respondHermesApproval(
        settings: [String: JsonValue],
        sessionId: String,
        choice: String,
        approvalId: String
    ) async throws {
        let hermesWeb = (settings["hermesWebUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hermesBase = (settings["hermesBaseUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let apiKey = (settings["apiKey"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let resolved = HermesCore.hermesResolvedUrls(webUrl: hermesWeb, baseUrl: hermesBase)
        let useDirect = HermesCore.isLocalOrLanUrl(resolved.webUrl)
            || resolved.webUrl.lowercased().hasPrefix("http://")
            || !HermesCore.isPublicHttpsUrl(resolved.webUrl)

        if useDirect, !resolved.webUrl.isEmpty {
            let root = normalizeBase(resolved.webUrl)
            await authenticateHermesWebUi(root: root, apiKey: apiKey)
            guard let url = URL(string: "\(root)/api/approval/respond") else {
                throw ApiError.message("Invalid Hermes Web UI URL.")
            }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 12
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !apiKey.isEmpty { req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
            var bodyObj: [String: JsonValue] = ["session_id": .string(sessionId), "choice": .string(choice)]
            if !approvalId.isEmpty { bodyObj["approval_id"] = .string(approvalId) }
            req.httpBody = try JsonValue.object(bodyObj).encodeData()
            let (_, resp) = try await urlSession.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw ApiError.message("Could not send approval response.")
            }
            return
        }

        let body = try JsonValue.object([
            "webUrl": .string(hermesWeb),
            "apiBase": .string(hermesBase),
            "apiKey": .string(apiKey),
            "sessionId": .string(sessionId),
            "approvalId": .string(approvalId),
            "choice": .string(choice),
        ]).encodeData()
        _ = try await sendWorkerRequest(method: "POST", path: "/api/ai/hermes/approval", body: body, authenticated: true, timeout: 15)
    }

    func respondHermesClarify(
        settings: [String: JsonValue],
        sessionId: String,
        clarifyId: String,
        response: String
    ) async throws {
        let hermesWeb = (settings["hermesWebUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hermesBase = (settings["hermesBaseUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let apiKey = (settings["apiKey"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let resolved = HermesCore.hermesResolvedUrls(webUrl: hermesWeb, baseUrl: hermesBase)
        let useDirect = HermesCore.isLocalOrLanUrl(resolved.webUrl)
            || resolved.webUrl.lowercased().hasPrefix("http://")
            || !HermesCore.isPublicHttpsUrl(resolved.webUrl)

        if useDirect, !resolved.webUrl.isEmpty {
            let root = normalizeBase(resolved.webUrl)
            await authenticateHermesWebUi(root: root, apiKey: apiKey)
            guard let url = URL(string: "\(root)/api/clarify/respond") else {
                throw ApiError.message("Invalid Hermes Web UI URL.")
            }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 12
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !apiKey.isEmpty { req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
            var bodyObj: [String: JsonValue] = ["session_id": .string(sessionId), "response": .string(response)]
            if !clarifyId.isEmpty { bodyObj["clarify_id"] = .string(clarifyId) }
            req.httpBody = try JsonValue.object(bodyObj).encodeData()
            let (_, resp) = try await urlSession.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw ApiError.message("Could not send reply to Hermes.")
            }
            return
        }

        let body = try JsonValue.object([
            "webUrl": .string(hermesWeb),
            "apiBase": .string(hermesBase),
            "apiKey": .string(apiKey),
            "sessionId": .string(sessionId),
            "clarifyId": .string(clarifyId),
            "response": .string(response),
        ]).encodeData()
        _ = try await sendWorkerRequest(method: "POST", path: "/api/ai/hermes/clarify", body: body, authenticated: true, timeout: 15)
    }

    func askAI(
        settings: [String: JsonValue],
        messages: [(role: String, content: String)],
        onHermesEvent: (@Sendable (HermesStreamEvent) async -> Void)? = nil
    ) async throws -> String {
        let rawProvider = (settings["provider"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let hermesWeb = (settings["hermesWebUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hermesBase = (settings["hermesBaseUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let provider: String
        if !rawProvider.isEmpty {
            provider = rawProvider
        } else if !hermesWeb.isEmpty || !hermesBase.isEmpty {
            provider = "HERMES"
        } else {
            provider = "XAI"
        }

        let option = ProviderOption.option(for: provider)
        let model = {
            let m = (settings["model"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return m.isEmpty ? option.defaultModel : m
        }()
        let apiKey = (settings["apiKey"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let oauthAccess = (settings["oauthAccess"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let bearer = !oauthAccess.isEmpty ? oauthAccess : apiKey

        if provider == "HERMES" {
            let resolved = HermesCore.hermesResolvedUrls(webUrl: hermesWeb, baseUrl: hermesBase)
            guard !resolved.webUrl.isEmpty || !resolved.apiBase.isEmpty else {
                throw ApiError.message("Set a Hermes Web UI or API URL in Settings.")
            }
            let useDirect = HermesCore.isLocalOrLanUrl(resolved.webUrl)
                || HermesCore.isLocalOrLanUrl(resolved.apiBase)
                || resolved.webUrl.lowercased().hasPrefix("http://")
                || resolved.apiBase.lowercased().hasPrefix("http://")
                || !HermesCore.isPublicHttpsUrl(resolved.webUrl)

            if useDirect {
                return try await askHermesDirect(
                    webUrl: resolved.webUrl,
                    apiBase: resolved.apiBase,
                    model: model,
                    apiKey: apiKey,
                    messages: messages,
                    onHermesEvent: onHermesEvent
                )
            }
        }

        if (provider == "OLLAMA" || provider == "LMSTUDIO" || provider == "GENERIC"),
           !hermesBase.isEmpty,
           HermesCore.isLocalOrLanUrl(hermesBase) || hermesBase.lowercased().hasPrefix("http://")
        {
            return try await askOpenAiCompatibleDirect(
                apiBase: hermesBase,
                model: model,
                apiKey: apiKey,
                messages: messages
            )
        }

        // Cloud / Worker AI chat
        var payloadObj: [String: JsonValue] = [
            "provider": .string(provider),
            "model": .string(model),
            "bearer": .string(bearer),
            "oauth": .bool(!oauthAccess.isEmpty),
            "messages": .array(messages.map { turn in
                .object(["role": .string(turn.role), "content": .string(turn.content)])
            }),
        ]
        if provider == "HERMES" {
            let resolved = HermesCore.hermesResolvedUrls(webUrl: hermesWeb, baseUrl: hermesBase)
            payloadObj["base"] = .string(resolved.webUrl.isEmpty ? resolved.apiBase : resolved.webUrl)
            if !resolved.webUrl.isEmpty { payloadObj["webUrl"] = .string(resolved.webUrl) }
            if !resolved.apiBase.isEmpty { payloadObj["apiBase"] = .string(resolved.apiBase) }
        } else if option.needsBaseUrl {
            payloadObj["base"] = .string(hermesBase)
        }

        if provider == "HERMES", let onHermesEvent,
           let url = URL(string: "\(normalizeBase(apiBase))/api/ai/chat")
        {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 120
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("text/event-stream, application/json", forHTTPHeaderField: "Accept")
            if let token = session?.token, !token.isEmpty {
                req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            }
            req.httpBody = try JsonValue.object(payloadObj).encodeData()
            return try await consumeSseRequest(req, sessionId: "", onHermesEvent: onHermesEvent)
        }

        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/ai/chat",
            body: try JsonValue.object(payloadObj).encodeData(),
            authenticated: true,
            timeout: 90
        )
        let parsed = HermesCore.parseHermesSseReply(data)
        if !parsed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return parsed
        }
        let openAi = HermesCore.parseOpenAiChatReply(data)
        if !openAi.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return openAi
        }
        throw ApiError.message("Empty reply from the model.")
    }

    // MARK: - Direct Hermes Helpers

    private func authenticateHermesWebUi(root: String, apiKey: String) async {
        guard let statusUrl = URL(string: "\(root)/api/auth/status") else { return }
        var statusReq = URLRequest(url: statusUrl)
        statusReq.timeoutInterval = 8
        statusReq.setValue("application/json", forHTTPHeaderField: "Accept")
        if !apiKey.isEmpty { statusReq.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
        guard let (data, resp) = try? await urlSession.data(for: statusReq),
              let http = resp as? HTTPURLResponse
        else { return }
        let body = String(decoding: data, as: UTF8.self)
        let authed = (200..<300).contains(http.statusCode) && body.contains("\"authenticated\"") && body.contains("true")
        let needsLogin = !authed && (http.statusCode == 401 || http.statusCode == 403 || body.contains("\"password_required\""))
        if needsLogin, !apiKey.isEmpty, let loginUrl = URL(string: "\(root)/api/auth/login") {
            var loginReq = URLRequest(url: loginUrl)
            loginReq.httpMethod = "POST"
            loginReq.timeoutInterval = 10
            loginReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
            loginReq.httpBody = try? JsonValue.object(["password": .string(apiKey)]).encodeData()
            _ = try? await urlSession.data(for: loginReq)
        }
    }

    private func consumeSseRequest(
        _ req: URLRequest,
        sessionId: String,
        onHermesEvent: (@Sendable (HermesStreamEvent) async -> Void)?
    ) async throws -> String {
        let (bytes, resp) = try await urlSession.bytes(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ApiError.message("Could not reach Hermes.")
        }
        if !(200..<300).contains(http.statusCode) {
            throw ApiError.message("Hermes HTTP \(http.statusCode)")
        }
        var currentEvent = "message"
        var dataLines: [String] = []
        var acc = ""
        var doneText = ""
        var streamError = ""

        func flushFrame() async {
            guard !dataLines.isEmpty || currentEvent != "message" else { return }
            let raw = dataLines.joined(separator: "\n")
            let evName = currentEvent
            currentEvent = "message"
            dataLines.removeAll()
            let parsed = HermesCore.parseStreamEvent(evName, rawData: raw, sessionId: sessionId)
            switch parsed {
            case .token(let piece):
                acc += piece
                await onHermesEvent?(.token(piece))
            case .delta(let full):
                acc = full
                await onHermesEvent?(.delta(full))
            case .done(let text):
                if !text.isEmpty { doneText = text }
            case .error(let msg):
                streamError = msg
            case .ignore:
                break
            default:
                await onHermesEvent?(parsed)
            }
        }

        for try await line in bytes.lines {
            if line.isEmpty {
                await flushFrame()
            } else if line.hasPrefix("event:") {
                currentEvent = String(line.dropFirst(6)).trimmingCharacters(in: .whitespacesAndNewlines)
            } else if line.hasPrefix("data:") {
                var payload = String(line.dropFirst(5))
                if payload.hasPrefix(" ") { payload.removeFirst() }
                dataLines.append(payload)
            }
        }
        await flushFrame()
        if !streamError.isEmpty { throw ApiError.message(streamError) }
        let final = !doneText.isEmpty ? doneText : acc
        return final.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Empty reply from the model." : final
    }

    private func askHermesDirect(
        webUrl: String,
        apiBase: String,
        model: String,
        apiKey: String,
        messages: [(role: String, content: String)],
        onHermesEvent: (@Sendable (HermesStreamEvent) async -> Void)? = nil
    ) async throws -> String {
        var lastError = "Could not reach Hermes."
        let selected = HermesCore.parseModelValue(model)
        if !webUrl.isEmpty {
            let root = normalizeBase(webUrl)
            await authenticateHermesWebUi(root: root, apiKey: apiKey)

            var sessionPayload: [String: JsonValue] = [:]
            if !selected.model.isEmpty {
                sessionPayload["model"] = .string(selected.model)
                if !selected.providerId.isEmpty {
                    sessionPayload["model_provider"] = .string(selected.providerId)
                }
            }
            if let sessUrl = URL(string: "\(root)/api/session/new") {
                var sessReq = URLRequest(url: sessUrl)
                sessReq.httpMethod = "POST"
                sessReq.timeoutInterval = 15
                sessReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
                if !apiKey.isEmpty { sessReq.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
                sessReq.httpBody = try? JsonValue.object(sessionPayload).encodeData()

                if let (sData, sResp) = try? await urlSession.data(for: sessReq),
                   let sHttp = sResp as? HTTPURLResponse,
                   (200..<300).contains(sHttp.statusCode),
                   let sJson = try? JsonValue.parse(sData),
                   let sessionId = sJson["session_id"]?.stringValue ?? sJson["session"]?["session_id"]?.stringValue,
                   !sessionId.isEmpty
                {
                    await onHermesEvent?(.session(sessionId))
                    let prompt: String
                    if messages.count == 1 {
                        prompt = messages[0].content
                    } else {
                        prompt = messages.map { "\($0.role == "user" ? "User" : "Assistant"): \($0.content)" }.joined(separator: "\n\n")
                    }
                    var startPayload: [String: JsonValue] = [
                        "session_id": .string(sessionId),
                        "message": .string(prompt),
                    ]
                    if !selected.model.isEmpty {
                        startPayload["model"] = .string(selected.model)
                        if !selected.providerId.isEmpty {
                            startPayload["model_provider"] = .string(selected.providerId)
                        }
                        startPayload["explicit_model_pick"] = .bool(true)
                    }
                    if let startUrl = URL(string: "\(root)/api/chat/start") {
                        var startReq = URLRequest(url: startUrl)
                        startReq.httpMethod = "POST"
                        startReq.timeoutInterval = 20
                        startReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
                        if !apiKey.isEmpty { startReq.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
                        startReq.httpBody = try? JsonValue.object(startPayload).encodeData()

                        if let (stData, stResp) = try? await urlSession.data(for: startReq),
                           let stHttp = stResp as? HTTPURLResponse,
                           (200..<300).contains(stHttp.statusCode),
                           let stJson = try? JsonValue.parse(stData),
                           let streamId = stJson["stream_id"]?.stringValue,
                           !streamId.isEmpty,
                           let encStream = streamId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
                           let streamUrl = URL(string: "\(root)/api/chat/stream?stream_id=\(encStream)")
                        {
                            var streamReq = URLRequest(url: streamUrl)
                            streamReq.httpMethod = "GET"
                            streamReq.timeoutInterval = 180
                            streamReq.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                            if !apiKey.isEmpty { streamReq.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }

                            let pollTask: Task<Void, Never>? = onHermesEvent == nil ? nil : Task {
                                let encSid = sessionId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? sessionId
                                var lastApproval: HermesPendingApproval?
                                var lastClarify: HermesPendingClarify?
                                while !Task.isCancelled {
                                    try? await Task.sleep(nanoseconds: 1_500_000_000)
                                    if Task.isCancelled { break }
                                    if let aUrl = URL(string: "\(root)/api/approval/pending?session_id=\(encSid)") {
                                        var r = URLRequest(url: aUrl)
                                        r.timeoutInterval = 4
                                        if !apiKey.isEmpty { r.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
                                        if let (d, resp) = try? await self.urlSession.data(for: r),
                                           let h = resp as? HTTPURLResponse, (200..<300).contains(h.statusCode)
                                        {
                                            let next = HermesCore.parsePendingApproval(d, sessionId: sessionId)
                                            if next != lastApproval {
                                                lastApproval = next
                                                await onHermesEvent?(.approval(next))
                                            }
                                        }
                                    }
                                    if let cUrl = URL(string: "\(root)/api/clarify/pending?session_id=\(encSid)") {
                                        var r = URLRequest(url: cUrl)
                                        r.timeoutInterval = 4
                                        if !apiKey.isEmpty { r.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization") }
                                        if let (d, resp) = try? await self.urlSession.data(for: r),
                                           let h = resp as? HTTPURLResponse, (200..<300).contains(h.statusCode)
                                        {
                                            let next = HermesCore.parsePendingClarify(d, sessionId: sessionId)
                                            if next != lastClarify {
                                                lastClarify = next
                                                await onHermesEvent?(.clarify(next))
                                            }
                                        }
                                    }
                                }
                            }
                            defer { pollTask?.cancel() }
                            return try await consumeSseRequest(streamReq, sessionId: sessionId, onHermesEvent: onHermesEvent)
                        }
                    }
                } else {
                    lastError = "Could not start Hermes Web UI session."
                }
            }
        }

        if !apiBase.isEmpty {
            let bareModel = selected.model.isEmpty ? "default" : selected.model
            return try await askOpenAiCompatibleDirect(
                apiBase: apiBase,
                model: bareModel,
                apiKey: apiKey,
                messages: messages
            )
        }
        throw ApiError.message(lastError)
    }

    private func askOpenAiCompatibleDirect(
        apiBase: String,
        model: String,
        apiKey: String,
        messages: [(role: String, content: String)]
    ) async throws -> String {
        let root = HermesCore.hermesChatRoot(apiBase)
        guard let url = URL(string: "\(root)/chat/completions") else {
            throw ApiError.message("Invalid API Base URL.")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 90
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if !apiKey.isEmpty {
            req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }
        let body: JsonValue = .object([
            "model": .string(model),
            "stream": .bool(false),
            "messages": .array(messages.map { .object(["role": .string($0.role), "content": .string($0.content)]) }),
        ])
        req.httpBody = try body.encodeData()
        let (data, resp) = try await urlSession.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ApiError.message("No response from server.")
        }
        let reply = HermesCore.parseOpenAiChatReply(data)
        if (200..<300).contains(http.statusCode), !reply.isEmpty {
            return reply
        }
        throw ApiError.httpStatus(http.statusCode, reply.isEmpty ? "API HTTP \(http.statusCode)" : reply)
    }

    private func probeHermesWebUiDirect(webUrl: String, apiKey: String, apiBase: String) async -> HermesProbeResult {
        let root = normalizeBase(webUrl)
        if let authRes = await probeDirect(urlString: "\(root)/api/auth/status", apiKey: apiKey),
           authRes.status != 404
        {
            let json = (try? JSONSerialization.jsonObject(with: Data(authRes.body.utf8))) as? [String: Any]
            let authed = (200..<300).contains(authRes.status) && ((json?["authenticated"] as? Bool) == true)
            let passwordRequired = (json?["password_required"] as? Bool) == true
            let needsLogin = !authed && (authRes.status == 401 || authRes.status == 403 || passwordRequired)
            if (200..<300).contains(authRes.status) && !needsLogin {
                return HermesProbeResult(ok: true, mode: "webui-direct", status: authRes.status, message: "Hermes Web UI reachable directly.", webUrl: webUrl, apiBase: apiBase)
            }
            if needsLogin {
                if apiKey.isEmpty {
                    return HermesProbeResult(ok: false, mode: "webui-direct", status: authRes.status, message: "Hermes Web UI needs a password in Settings.", webUrl: webUrl, apiBase: apiBase)
                }
                let loginBody = try? JsonValue.object(["password": .string(apiKey)]).encodeData()
                if let login = await probeDirect(urlString: "\(root)/api/auth/login", apiKey: apiKey, body: loginBody) {
                    if (200..<300).contains(login.status) {
                        return HermesProbeResult(ok: true, mode: "webui-direct", status: login.status, message: "Hermes Web UI signed in directly.", webUrl: webUrl, apiBase: apiBase)
                    }
                    if login.status == 401 || login.status == 403 {
                        return HermesProbeResult(ok: false, mode: "webui-direct", status: login.status, message: "Hermes Web UI password was rejected.", webUrl: webUrl, apiBase: apiBase)
                    }
                }
            }
        }

        if let statusRes = await probeDirect(urlString: "\(root)/api/status", apiKey: apiKey),
           (200..<300).contains(statusRes.status)
        {
            return HermesProbeResult(ok: true, mode: "webui-direct", status: statusRes.status, message: "Hermes Web UI reachable directly.", webUrl: webUrl, apiBase: apiBase)
        }

        if let rootRes = await probeDirect(urlString: "\(root)/", apiKey: apiKey) {
            if (200..<300).contains(rootRes.status) {
                return HermesProbeResult(ok: true, mode: "webui-direct", status: rootRes.status, message: "Hermes Web UI reachable directly.", webUrl: webUrl, apiBase: apiBase)
            }
            return HermesProbeResult(ok: false, mode: "webui-direct", status: rootRes.status, message: "Hermes Web UI returned HTTP \(rootRes.status).", webUrl: webUrl, apiBase: apiBase)
        }

        return HermesProbeResult(ok: false, mode: "webui-direct", status: 0, message: "Could not reach Hermes Web UI on local network.", webUrl: webUrl, apiBase: apiBase)
    }

    private func probeHermesApiDirect(apiBase: String, apiKey: String, webUrl: String) async -> HermesProbeResult {
        let root = HermesCore.hermesChatRoot(apiBase)
        guard let res = await probeDirect(urlString: "\(root)/models", apiKey: apiKey) else {
            return HermesProbeResult(ok: false, mode: "api-direct", status: 0, message: "Could not reach Hermes API.", webUrl: webUrl, apiBase: apiBase)
        }
        if (200..<300).contains(res.status) {
            return HermesProbeResult(ok: true, mode: "api-direct", status: res.status, message: "Hermes API reachable directly.", webUrl: webUrl, apiBase: apiBase)
        }
        if res.status == 401 || res.status == 403 {
            let msg = apiKey.isEmpty ? "Hermes API requires an API key in Settings." : "Hermes API rejected the API key."
            return HermesProbeResult(ok: false, mode: "api-direct", status: res.status, message: msg, webUrl: webUrl, apiBase: apiBase)
        }
        return HermesProbeResult(ok: false, mode: "api-direct", status: res.status, message: "Hermes API returned HTTP \(res.status).", webUrl: webUrl, apiBase: apiBase)
    }

    private func probeDirect(urlString: String, apiKey: String, body: Data? = nil) async -> (status: Int, body: String)? {
        guard let url = URL(string: urlString) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = body == nil ? "GET" : "POST"
        req.httpBody = body
        req.timeoutInterval = 8
        req.setValue("application/json, text/html, */*", forHTTPHeaderField: "Accept")
        if body != nil {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if !apiKey.isEmpty {
            req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }
        guard let (data, resp) = try? await urlSession.data(for: req),
              let http = resp as? HTTPURLResponse
        else {
            return nil
        }
        return (http.statusCode, String(decoding: data, as: UTF8.self))
    }

    // MARK: - Core Worker Request & 401 Refresh

    private func sendWorkerRequest(
        method: String,
        path: String,
        baseOverride: String? = nil,
        body: Data? = nil,
        authenticated: Bool,
        allowRefresh: Bool = true,
        timeout: TimeInterval = 30
    ) async throws -> Data {
        let base = baseOverride ?? apiBase
        guard let url = URL(string: "\(base)\(path)") else {
            throw ApiError.message("Invalid server URL.")
        }

        if authenticated && session?.isSignedIn != true {
            throw ApiError.unauthorized
        }

        var req = URLRequest(url: url)
        req.httpMethod = method
        req.httpBody = body
        req.timeoutInterval = timeout
        req.setValue("application/json, */*", forHTTPHeaderField: "Accept")
        if body != nil {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if authenticated, let token = session?.token, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let (data, resp) = try await urlSession.data(for: req)
        guard let http = resp as? HTTPURLResponse else {
            throw ApiError.message("Network error.")
        }

        if http.statusCode == 401 && authenticated && allowRefresh {
            if let refreshed = await refreshSessionSingleFlight() {
                session = refreshed
                onSessionUpdated?(refreshed)
                return try await sendWorkerRequest(
                    method: method,
                    path: path,
                    baseOverride: baseOverride,
                    body: body,
                    authenticated: true,
                    allowRefresh: false,
                    timeout: timeout
                )
            } else {
                onSessionExpired?()
                throw ApiError.unauthorized
            }
        }

        guard (200..<300).contains(http.statusCode) else {
            throw ApiError.httpStatus(http.statusCode, extractErrorMessage(from: data))
        }
        return data
    }

    private func refreshSessionSingleFlight() async -> AccountSession? {
        if let existing = refreshTask {
            return await existing.value
        }
        guard let current = session, !current.refreshToken.isEmpty else { return nil }
        let base = apiBase
        let task = Task<AccountSession?, Never> { [weak self] in
            guard let self else { return nil }
            guard let url = URL(string: "\(base)/api/auth/refresh") else { return nil }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 15
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JsonValue.object(["refreshToken": .string(current.refreshToken)]).encodeData()
            guard let (data, resp) = try? await self.urlSession.data(for: req),
                  let http = resp as? HTTPURLResponse,
                  (200..<300).contains(http.statusCode),
                  let next = try? self.parseAuthResponse(data, base: base, includeAi: current.includeAi)
            else {
                return nil
            }
            return next
        }
        refreshTask = task
        let result = await task.value
        refreshTask = nil
        return result
    }

    // MARK: - Parsers

    private func parseAuthResponse(_ data: Data, base: String, includeAi: Bool) throws -> AccountSession {
        let root = try JsonValue.parse(data)
        let email = root["email"]?.stringValue ?? ""
        let token = root["token"]?.stringValue ?? ""
        let refreshToken = root["refreshToken"]?.stringValue ?? ""
        guard !email.isEmpty, !token.isEmpty else {
            throw ApiError.message(extractErrorMessage(from: data))
        }
        return AccountSession(
            email: email,
            token: token,
            refreshToken: refreshToken,
            apiBase: base,
            includeAi: includeAi
        )
    }

    private func parseWorkerResolvedVideo(_ data: Data, fallbackId: String) -> ResolvedVideo {
        var res = ResolvedVideo()
        guard let root = try? JsonValue.parse(data), let obj = root.objectValue else {
            res.reason = "Could not play that video."
            return res
        }
        res.ok = obj["ok"]?.boolValue ?? false
        res.reason = obj["error"]?.stringValue ?? obj["reason"]?.stringValue ?? ""
        res.id = obj["id"]?.stringValue ?? fallbackId
        res.title = obj["title"]?.stringValue ?? "Video"
        res.author = obj["author"]?.stringValue ?? ""
        res.channelId = obj["channelId"]?.stringValue ?? ""
        res.durationMs = obj["durationMs"]?.int64Value ?? 0
        res.description = obj["description"]?.stringValue ?? ""
        res.thumbnailUrl = obj["thumbnailUrl"]?.stringValue ?? ""
        res.videoUrl = absolutizeWorkerUrl(obj["videoUrl"]?.stringValue ?? "")
        res.videoType = obj["videoType"]?.stringValue ?? ""
        res.audioUrl = absolutizeWorkerUrl(obj["audioUrl"]?.stringValue ?? "")
        res.audioType = obj["audioType"]?.stringValue ?? ""
        res.muxed = obj["muxed"]?.boolValue ?? false

        for qVal in obj["qualities"]?.arrayValue ?? [] {
            guard let q = qVal.objectValue else { continue }
            res.qualities.append(VideoQuality(
                label: q["label"]?.stringValue ?? "",
                height: q["height"]?.intValue ?? 0,
                videoUrl: absolutizeWorkerUrl(q["videoUrl"]?.stringValue ?? ""),
                audioUrl: absolutizeWorkerUrl(q["audioUrl"]?.stringValue ?? ""),
                muxed: q["muxed"]?.boolValue ?? false,
                videoType: q["videoType"]?.stringValue ?? "",
                audioType: q["audioType"]?.stringValue ?? ""
            ))
        }
        for cVal in obj["chapters"]?.arrayValue ?? [] {
            guard let c = cVal.objectValue, let t = c["title"]?.stringValue else { continue }
            res.chapters.append(VideoChapter(title: t, startMs: c["startMs"]?.int64Value ?? 0))
        }
        for tVal in obj["captionTracks"]?.arrayValue ?? [] {
            guard let t = tVal.objectValue, let u = t["url"]?.stringValue else { continue }
            res.captionTracks.append(VideoCaptionTrack(
                languageCode: t["languageCode"]?.stringValue ?? "",
                name: t["name"]?.stringValue ?? "Captions",
                url: absolutizeWorkerUrl(u),
                isAuto: t["isAuto"]?.boolValue ?? false
            ))
        }
        return res
    }

    private func parseWorkerSearchResults(_ data: Data) -> [VideoSearchHit] {
        guard let root = try? JsonValue.parse(data) else { return [] }
        return (root["results"]?.arrayValue ?? []).compactMap { val -> VideoSearchHit? in
            guard let obj = val.objectValue,
                  let id = obj["id"]?.stringValue, !id.isEmpty,
                  let title = obj["title"]?.stringValue, !title.isEmpty
            else { return nil }
            return VideoSearchHit(
                id: id,
                url: obj["url"]?.stringValue ?? VideoCore.canonicalVideoUrl(id),
                title: title,
                author: obj["author"]?.stringValue ?? "",
                durationMs: obj["durationMs"]?.int64Value ?? 0,
                thumbnailUrl: obj["thumbnailUrl"]?.stringValue ?? ""
            )
        }
    }

    private func parseWorkerChannelFeed(_ data: Data, fallbackId: String) -> YouTubeChannelFeed {
        guard let root = try? JsonValue.parse(data), let obj = root.objectValue else {
            return YouTubeChannelFeed()
        }
        let cid = obj["channelId"]?.stringValue ?? fallbackId
        let title = obj["title"]?.stringValue ?? cid
        let feedUrl = obj["feedUrl"]?.stringValue ?? VideoCore.channelFeedUrl(cid)
        let videos: [YouTubeChannelVideo] = (obj["videos"]?.arrayValue ?? []).compactMap { val in
            guard let v = val.objectValue,
                  let id = v["id"]?.stringValue, !id.isEmpty,
                  let vTitle = v["title"]?.stringValue, !vTitle.isEmpty
            else { return nil }
            return YouTubeChannelVideo(
                id: id,
                url: v["url"]?.stringValue ?? VideoCore.canonicalVideoUrl(id),
                title: vTitle,
                author: v["author"]?.stringValue ?? title,
                channelId: cid,
                publishedAt: v["publishedAt"]?.int64Value ?? 0,
                thumbnailUrl: v["thumbnailUrl"]?.stringValue ?? "https://i.ytimg.com/vi/\(id)/hqdefault.jpg"
            )
        }
        return YouTubeChannelFeed(channelId: cid, title: title, feedUrl: feedUrl, videos: videos)
    }

    private func parseItunesPodcastHits(_ data: Data) -> [PodcastSearchHit] {
        guard let root = try? JsonValue.parse(data) else { return [] }
        return (root["results"]?.arrayValue ?? []).compactMap { val -> PodcastSearchHit? in
            guard let obj = val.objectValue,
                  let feed = obj["feedUrl"]?.stringValue, !feed.isEmpty
            else { return nil }
            let title = obj["collectionName"]?.stringValue ?? obj["trackName"]?.stringValue ?? feed
            let author = obj["artistName"]?.stringValue ?? ""
            let art = obj["artworkUrl600"]?.stringValue ?? obj["artworkUrl100"]?.stringValue ?? ""
            return PodcastSearchHit(title: title, author: author, feedUrl: feed, artworkUrl: art)
        }
    }

    private func absolutizeWorkerUrl(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        if trimmed.hasPrefix("/") {
            return "\(apiBase)\(trimmed)"
        }
        return trimmed
    }

    private func normalizeBase(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while s.hasSuffix("/") { s.removeLast() }
        return s.isEmpty ? AccountSession.defaultApiBase : s
    }

    private func urlEncode(_ raw: String) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&+=?/#")
        return raw.addingPercentEncoding(withAllowedCharacters: allowed) ?? raw
    }

    private func extractErrorMessage(from data: Data) -> String {
        if let root = try? JsonValue.parse(data) {
            if let err = root["error"]?.stringValue, !err.isEmpty { return err }
            if let msg = root["message"]?.stringValue, !msg.isEmpty { return msg }
        }
        let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty && !text.hasPrefix("<") {
            return String(text.prefix(160))
        }
        return "Request failed."
    }

    private static let utcHourFormatter: DateFormatter = {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.timeZone = TimeZone(secondsFromGMT: 0)
        fmt.dateFormat = "yyyy-MM-dd'T'HH:00"
        return fmt
    }()

    private func weatherCurrentHourPrefix(currentTime: String?, utcOffsetSeconds: Int?) -> String {
        if let raw = currentTime?.trimmingCharacters(in: .whitespacesAndNewlines), raw.count >= 13 {
            return String(raw.prefix(13)) + ":00"
        }
        let offset = TimeInterval(utcOffsetSeconds ?? TimeZone.current.secondsFromGMT())
        return Self.utcHourFormatter.string(from: Date().addingTimeInterval(offset))
    }
}
