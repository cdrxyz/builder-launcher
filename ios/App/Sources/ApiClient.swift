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

struct VaultResponse: Sendable {
    let revision: Int
    let encrypted: Bool
    let conflict: Bool
    let ciphertext: String?
    let document: JsonValue?
}

struct AuthParams: Sendable {
    let authVersion: Int
    let kdfSalt: String
    let kdfIterations: UInt32
}

struct AccountMeResponse: Sendable {
    let email: String
    let authVersion: Int
    let kdfSalt: String
    let kdfIterations: UInt32
    let wrappedVaultKey: String
    let hasRecoveryKey: Bool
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

    func authParams(email: String, base: String) async throws -> AuthParams {
        let cleanBase = normalizeBase(base)
        let payload: JsonValue = .object(["email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines))])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/params",
            baseOverride: cleanBase,
            body: try payload.encodeData(),
            authenticated: false
        )
        let root = try JsonValue.parse(data)
        return AuthParams(
            authVersion: root["authVersion"]?.intValue ?? 1,
            kdfSalt: root["kdfSalt"]?.stringValue ?? "",
            kdfIterations: UInt32(max(0, root["kdfIterations"]?.intValue ?? 0))
        )
    }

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

    func loginV2(email: String, authKey: String, base: String) async throws -> (session: AccountSession, wrappedVaultKey: String) {
        let cleanBase = normalizeBase(base)
        let payload: JsonValue = .object([
            "email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines)),
            "authKey": .string(authKey),
        ])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/login",
            baseOverride: cleanBase,
            body: try payload.encodeData(),
            authenticated: false
        )
        let root = try JsonValue.parse(data)
        let wrapped = root["wrappedVaultKey"]?.stringValue ?? ""
        let parsed = try parseAuthResponse(data, base: cleanBase, includeAi: session?.includeAi ?? false)
        return (parsed, wrapped)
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

    func signupV2(
        email: String,
        code: String,
        authKey: String,
        kdfSalt: String,
        kdfIterations: UInt32,
        wrappedVaultKey: String,
        base: String
    ) async throws -> AccountSession {
        let cleanBase = normalizeBase(base)
        let payload: JsonValue = .object([
            "email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines)),
            "code": .string(code.trimmingCharacters(in: .whitespacesAndNewlines)),
            "authVersion": .number(2),
            "authKey": .string(authKey),
            "kdfSalt": .string(kdfSalt),
            "kdfIterations": .number(Double(kdfIterations)),
            "wrappedVaultKey": .string(wrappedVaultKey),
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

    func me() async throws -> AccountMeResponse {
        let data = try await sendWorkerRequest(method: "GET", path: "/api/auth/me", authenticated: true)
        let root = try JsonValue.parse(data)
        return AccountMeResponse(
            email: root["email"]?.stringValue ?? "",
            authVersion: root["authVersion"]?.intValue ?? 1,
            kdfSalt: root["kdfSalt"]?.stringValue ?? "",
            kdfIterations: UInt32(max(0, root["kdfIterations"]?.intValue ?? 0)),
            wrappedVaultKey: root["wrappedVaultKey"]?.stringValue ?? "",
            hasRecoveryKey: root["hasRecoveryKey"]?.boolValue ?? false
        )
    }

    func upgradeAccount(
        currentPassword: String,
        authKey: String,
        kdfSalt: String,
        kdfIterations: UInt32,
        wrappedVaultKey: String,
        recoveryAuthKey: String = "",
        recoveryWrappedKey: String = "",
        tokenOverride: String? = nil,
        baseOverride: String? = nil
    ) async throws -> Bool {
        var fields: [String: JsonValue] = [
            "currentPassword": .string(currentPassword),
            "authKey": .string(authKey),
            "kdfSalt": .string(kdfSalt),
            "kdfIterations": .number(Double(kdfIterations)),
            "wrappedVaultKey": .string(wrappedVaultKey),
        ]
        if !recoveryAuthKey.isEmpty && !recoveryWrappedKey.isEmpty {
            fields["recoveryAuthKey"] = .string(recoveryAuthKey)
            fields["recoveryWrappedKey"] = .string(recoveryWrappedKey)
        }
        let payload: JsonValue = .object(fields)
        if let tokenOverride {
            let base = normalizeBase(baseOverride ?? apiBase)
            guard let url = URL(string: "\(base)/api/auth/upgrade") else {
                throw ApiError.message("Invalid server URL.")
            }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 30
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            req.setValue("Bearer \(tokenOverride)", forHTTPHeaderField: "Authorization")
            req.httpBody = try payload.encodeData()
            let (data, resp) = try await urlSession.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw ApiError.message(extractErrorMessage(from: data))
            }
            let root = try JsonValue.parse(data)
            return root["hasRecoveryKey"]?.boolValue ?? false
        }
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/upgrade",
            body: try payload.encodeData(),
            authenticated: true
        )
        let root = try JsonValue.parse(data)
        return root["hasRecoveryKey"]?.boolValue ?? false
    }

    func saveRecoveryKey(recoveryAuthKey: String, recoveryWrappedKey: String) async throws {
        let payload: JsonValue = .object([
            "recoveryAuthKey": .string(recoveryAuthKey),
            "recoveryWrappedKey": .string(recoveryWrappedKey),
        ])
        _ = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/recovery-key",
            body: try payload.encodeData(),
            authenticated: true
        )
    }

    func recoveryParams(email: String, recoveryAuthKey: String, base: String) async throws -> String {
        let cleanBase = normalizeBase(base)
        let payload: JsonValue = .object([
            "email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines)),
            "recoveryAuthKey": .string(recoveryAuthKey),
        ])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/recover/params",
            baseOverride: cleanBase,
            body: try payload.encodeData(),
            authenticated: false
        )
        let root = try JsonValue.parse(data)
        guard let wrapped = root["recoveryWrappedKey"]?.stringValue, !wrapped.isEmpty else {
            throw ApiError.message("Invalid recovery response.")
        }
        return wrapped
    }

    func recoverAccount(
        email: String,
        recoveryAuthKey: String,
        authKey: String,
        kdfSalt: String,
        kdfIterations: UInt32,
        wrappedVaultKey: String,
        base: String
    ) async throws -> AccountSession {
        let cleanBase = normalizeBase(base)
        let payload: JsonValue = .object([
            "email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines)),
            "recoveryAuthKey": .string(recoveryAuthKey),
            "authKey": .string(authKey),
            "kdfSalt": .string(kdfSalt),
            "kdfIterations": .number(Double(kdfIterations)),
            "wrappedVaultKey": .string(wrappedVaultKey),
        ])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/auth/recover",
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

    func getVault() async throws -> VaultResponse {
        let data = try await sendWorkerRequest(method: "GET", path: "/api/vault", authenticated: true, timeout: 60)
        return try parseVaultResponse(data)
    }

    func putVault(_ doc: JsonValue) async throws -> VaultResponse {
        let payload: JsonValue = .object(["document": doc])
        let data = try await sendWorkerRequest(
            method: "PUT",
            path: "/api/vault",
            body: try payload.encodeData(),
            authenticated: true,
            timeout: 60
        )
        return try parseVaultResponse(data)
    }

    func putEncryptedVault(ciphertext: String, expectedRevision: Int) async throws -> VaultResponse {
        let payload: JsonValue = .object([
            "ciphertext": .string(ciphertext),
            "format": .string("BLV1"),
            "expectedRevision": .number(Double(expectedRevision)),
        ])
        let data = try await sendWorkerRequest(
            method: "PUT",
            path: "/api/vault",
            body: try payload.encodeData(),
            authenticated: true,
            timeout: 60,
            allowConflict: true
        )
        return try parseVaultResponse(data)
    }

    private func parseVaultResponse(_ data: Data) throws -> VaultResponse {
        let root = try JsonValue.parse(data)
        let rev = root["revision"]?.intValue ?? 0
        let encrypted = root["encrypted"]?.boolValue ?? false
        let conflict = root["conflict"]?.boolValue ?? false
        let ciphertext = root["ciphertext"]?.stringValue
        let docVal: JsonValue?
        if let doc = root["document"], !doc.isNull {
            docVal = doc
        } else {
            docVal = nil
        }
        return VaultResponse(
            revision: rev,
            encrypted: encrypted,
            conflict: conflict,
            ciphertext: ciphertext,
            document: docVal
        )
    }

    // MARK: - Collaborative Sharing

    func getShares() async throws -> (invites: [PendingShareInvite], resources: [SharedResourceItem]) {
        let data = try await sendWorkerRequest(method: "GET", path: "/api/shares", authenticated: true)
        let root = try JsonValue.parse(data)
        let invites = (root["invites"]?.arrayValue ?? []).compactMap(parseInvite)
        let resources = (root["resources"]?.arrayValue ?? []).compactMap(parseSharedResource)
        return (invites, resources)
    }

    func inviteShare(kind: String, resourceId: String, email: String, document: JsonValue) async throws -> SharedResourceItem {
        let payload: JsonValue = .object([
            "kind": .string(kind),
            "resourceId": .string(resourceId),
            "email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines)),
            "document": document,
        ])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/shares/invite",
            body: try payload.encodeData(),
            authenticated: true
        )
        let root = try JsonValue.parse(data)
        guard let res = root["resource"].flatMap(parseSharedResource) else {
            throw ApiError.message("Invalid share response.")
        }
        return res
    }

    func acceptShareInvite(shareId: String) async throws -> SharedResourceItem {
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/shares/invites/\(urlEncode(shareId))/accept",
            body: Data("{}".utf8),
            authenticated: true
        )
        let root = try JsonValue.parse(data)
        guard let res = root["resource"].flatMap(parseSharedResource) else {
            throw ApiError.message("Invalid accept response.")
        }
        return res
    }

    func declineShareInvite(shareId: String) async throws {
        _ = try await sendWorkerRequest(
            method: "POST",
            path: "/api/shares/invites/\(urlEncode(shareId))/decline",
            body: Data("{}".utf8),
            authenticated: true
        )
    }

    func putSharedResource(resourceId: String, document: JsonValue) async throws -> SharedResourceItem {
        let payload: JsonValue = .object(["document": document])
        let data = try await sendWorkerRequest(
            method: "PUT",
            path: "/api/shares/\(urlEncode(resourceId))",
            body: try payload.encodeData(),
            authenticated: true
        )
        let root = try JsonValue.parse(data)
        guard let res = root["resource"].flatMap(parseSharedResource) else {
            throw ApiError.message("Invalid shared update response.")
        }
        return res
    }

    func revokeShareMember(resourceId: String, email: String) async throws -> SharedResourceItem {
        let payload: JsonValue = .object(["email": .string(email.trimmingCharacters(in: .whitespacesAndNewlines))])
        let data = try await sendWorkerRequest(
            method: "POST",
            path: "/api/shares/\(urlEncode(resourceId))/revoke",
            body: try payload.encodeData(),
            authenticated: true
        )
        let root = try JsonValue.parse(data)
        guard let res = root["resource"].flatMap(parseSharedResource) else {
            throw ApiError.message("Invalid revoke response.")
        }
        return res
    }

    func leaveSharedResource(resourceId: String) async throws {
        _ = try await sendWorkerRequest(
            method: "POST",
            path: "/api/shares/\(urlEncode(resourceId))/leave",
            body: Data("{}".utf8),
            authenticated: true
        )
    }

    func deleteSharedResource(resourceId: String) async throws {
        _ = try await sendWorkerRequest(
            method: "DELETE",
            path: "/api/shares/\(urlEncode(resourceId))",
            authenticated: true
        )
    }

    private func parseInvite(_ val: JsonValue) -> PendingShareInvite? {
        guard let obj = val.objectValue,
              let shareId = obj["shareId"]?.stringValue, !shareId.isEmpty else { return nil }
        return PendingShareInvite(
            shareId: shareId,
            resourceId: obj["resourceId"]?.stringValue ?? "",
            kind: obj["kind"]?.stringValue ?? "",
            title: obj["title"]?.stringValue ?? "",
            ownerEmail: obj["ownerEmail"]?.stringValue ?? "",
            createdAt: obj["createdAt"]?.stringValue ?? ""
        )
    }

    private func parseSharedResource(_ val: JsonValue) -> SharedResourceItem? {
        guard let obj = val.objectValue,
              let id = obj["id"]?.stringValue, !id.isEmpty else { return nil }
        let members: [SharedMember] = (obj["members"]?.arrayValue ?? []).compactMap { mVal in
            guard let m = mVal.objectValue, let email = m["email"]?.stringValue else { return nil }
            return SharedMember(
                email: email,
                status: m["status"]?.stringValue ?? "pending",
                createdAt: m["createdAt"]?.stringValue ?? ""
            )
        }
        return SharedResourceItem(
            id: id,
            kind: obj["kind"]?.stringValue ?? "",
            title: obj["title"]?.stringValue ?? "",
            ownerEmail: obj["ownerEmail"]?.stringValue ?? "",
            isOwner: obj["isOwner"]?.boolValue ?? false,
            revision: obj["revision"]?.intValue ?? 1,
            updatedAt: obj["updatedAt"]?.stringValue ?? "",
            members: members,
            document: obj["document"]
        )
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
        let data = try await sendWorkerRequest(
            method: "GET",
            path: "/api/articles?url=\(urlEncode(url))",
            authenticated: false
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
            "text": .string(String(text.prefix(40_000))),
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
            authenticated: false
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

    func askAI(
        settings: [String: JsonValue],
        messages: [(role: String, content: String)]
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
                    messages: messages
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

    private func askHermesDirect(
        webUrl: String,
        apiBase: String,
        model: String,
        apiKey: String,
        messages: [(role: String, content: String)]
    ) async throws -> String {
        var lastError = "Could not reach Hermes."
        if !webUrl.isEmpty {
            let root = normalizeBase(webUrl)
            // Authenticate Web UI cookie if password is required
            if !apiKey.isEmpty, let loginUrl = URL(string: "\(root)/api/auth/login") {
                var loginReq = URLRequest(url: loginUrl)
                loginReq.httpMethod = "POST"
                loginReq.timeoutInterval = 10
                loginReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
                loginReq.httpBody = try? JsonValue.object(["password": .string(apiKey)]).encodeData()
                _ = try? await urlSession.data(for: loginReq)
            }
            if let chatUrl = URL(string: "\(root)/api/chat") {
                var req = URLRequest(url: chatUrl)
                req.httpMethod = "POST"
                req.timeoutInterval = 90
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.setValue("text/event-stream, application/json", forHTTPHeaderField: "Accept")
                if !apiKey.isEmpty {
                    req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
                }
                let latestUser = messages.last(where: { $0.role == "user" })?.content ?? ""
                let bodyObj: JsonValue = .object([
                    "message": .string(latestUser),
                    "messages": .array(messages.map { .object(["role": .string($0.role), "content": .string($0.content)]) }),
                    "model": .string(model),
                ])
                req.httpBody = try? bodyObj.encodeData()
                if let (data, resp) = try? await urlSession.data(for: req),
                   let http = resp as? HTTPURLResponse
                {
                    if (200..<300).contains(http.statusCode) {
                        let sse = HermesCore.parseHermesSseReply(data)
                        if !sse.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            return sse
                        }
                        let jsonReply = HermesCore.parseOpenAiChatReply(data)
                        if !jsonReply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            return jsonReply
                        }
                    } else {
                        lastError = "Hermes Web UI HTTP \(http.statusCode)"
                    }
                }
            }
        }

        if !apiBase.isEmpty {
            return try await askOpenAiCompatibleDirect(
                apiBase: apiBase,
                model: model,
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
        timeout: TimeInterval = 30,
        allowConflict: Bool = false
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
                    timeout: timeout,
                    allowConflict: allowConflict
                )
            } else {
                onSessionExpired?()
                throw ApiError.unauthorized
            }
        }

        if allowConflict && http.statusCode == 409 {
            return data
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
                  let next = try? self.parseAuthResponse(
                    data,
                    base: base,
                    includeAi: current.includeAi,
                    vaultKey: current.vaultKey
                  )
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

    private func parseAuthResponse(
        _ data: Data,
        base: String,
        includeAi: Bool,
        vaultKey: String = ""
    ) throws -> AccountSession {
        let root = try JsonValue.parse(data)
        let email = root["email"]?.stringValue ?? ""
        let token = root["token"]?.stringValue ?? ""
        let refreshToken = root["refreshToken"]?.stringValue ?? ""
        let authVersion = root["authVersion"]?.intValue ?? 1
        let hasRecoveryKey = root["hasRecoveryKey"]?.boolValue ?? false
        guard !email.isEmpty, !token.isEmpty else {
            throw ApiError.message(extractErrorMessage(from: data))
        }
        return AccountSession(
            email: email,
            token: token,
            refreshToken: refreshToken,
            apiBase: base,
            includeAi: includeAi,
            authVersion: authVersion,
            vaultKey: vaultKey,
            hasRecoveryKey: hasRecoveryKey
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
