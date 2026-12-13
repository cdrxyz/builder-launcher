import Foundation

public struct HermesResolvedUrls: Equatable, Hashable, Sendable {
    public let webUrl: String
    public let apiBase: String

    public init(webUrl: String, apiBase: String) {
        self.webUrl = webUrl
        self.apiBase = apiBase
    }
}

public struct HermesModelSelection: Equatable, Sendable {
    public let model: String
    public let providerId: String
    public let raw: String

    public init(model: String, providerId: String, raw: String) {
        self.model = model
        self.providerId = providerId
        self.raw = raw
    }
}

public struct HermesModelOption: Identifiable, Equatable, Hashable, Sendable {
    public let id: String
    public let bareId: String
    public let name: String
    public let providerId: String
    public let providerName: String
    public let value: String

    public init(id: String, bareId: String, name: String, providerId: String, providerName: String, value: String) {
        self.id = id
        self.bareId = bareId
        self.name = name
        self.providerId = providerId
        self.providerName = providerName
        self.value = value
    }
}

public struct HermesModelGroup: Identifiable, Equatable, Sendable {
    public var id: String { providerId.isEmpty ? name : providerId }
    public let providerId: String
    public let name: String
    public let models: [HermesModelOption]

    public init(providerId: String, name: String, models: [HermesModelOption]) {
        self.providerId = providerId
        self.name = name
        self.models = models
    }
}

public struct HermesModelCatalog: Equatable, Sendable {
    public let defaultModel: String
    public let activeProvider: String
    public let groups: [HermesModelGroup]

    public var totalModels: Int {
        groups.reduce(0) { $0 + $1.models.count }
    }

    public init(defaultModel: String = "", activeProvider: String = "", groups: [HermesModelGroup] = []) {
        self.defaultModel = defaultModel
        self.activeProvider = activeProvider
        self.groups = groups
    }
}

public struct HermesPendingApproval: Equatable, Sendable {
    public let sessionId: String
    public let approvalId: String
    public let command: String
    public let description: String

    public init(sessionId: String, approvalId: String, command: String, description: String) {
        self.sessionId = sessionId
        self.approvalId = approvalId
        self.command = command
        self.description = description
    }
}

public struct HermesPendingClarify: Equatable, Sendable {
    public let sessionId: String
    public let clarifyId: String
    public let question: String
    public let choices: [String]

    public init(sessionId: String, clarifyId: String, question: String, choices: [String]) {
        self.sessionId = sessionId
        self.clarifyId = clarifyId
        self.question = question
        self.choices = choices
    }
}

public struct HermesActivityItem: Identifiable, Equatable, Sendable {
    public let id: String
    public let kind: String
    public let toolId: String
    public let title: String
    public let summary: String
    public let detail: String
    public let durationSec: Double?
    public let running: Bool
    public let isError: Bool

    public init(
        id: String = UUID().uuidString,
        kind: String,
        toolId: String = "",
        title: String = "",
        summary: String = "",
        detail: String = "",
        durationSec: Double? = nil,
        running: Bool = false,
        isError: Bool = false
    ) {
        self.id = id
        self.kind = kind
        self.toolId = toolId
        self.title = title
        self.summary = summary
        self.detail = detail
        self.durationSec = durationSec
        self.running = running
        self.isError = isError
    }
}

public enum HermesStreamEvent: Equatable, Sendable {
    case session(String)
    case token(String)
    case delta(String)
    case toolStart(id: String, name: String, summary: String)
    case toolComplete(id: String, name: String, summary: String, preview: String, durationSec: Double?, isError: Bool)
    case reasoning(String)
    case interim(String)
    case approval(HermesPendingApproval?)
    case clarify(HermesPendingClarify?)
    case done(String)
    case error(String)
    case ignore
}

/// Hermes URL normalization, port mapping (:9119/:8787/:5173 <-> :8642), `?q=` handoff,
/// local/LAN/Tailscale detection, and SSE / OpenAI reply parsing matching `omarchy/src/hermes.cpp`
/// and `website/public/web/ai.js`.
public enum HermesCore {
    public static let apiPort = 8642
    public static let webUiPort = 9119
    public static let webUiPorts: Set<Int> = [9119, 8787, 5173]

    public static func normalizeHermesUrl(_ raw: String) -> String {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        guard !text.isEmpty,
              let components = URLComponents(string: text),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = components.host?.trimmingCharacters(in: .whitespacesAndNewlines),
              !host.isEmpty
        else {
            return ""
        }
        return formatCleanUrl(components)
    }

    public static func hermesApiBaseFromWeb(_ raw: String) -> String {
        let norm = normalizeHermesUrl(raw)
        guard !norm.isEmpty, let components = URLComponents(string: norm) else { return "" }
        if isWebUiPort(effectivePort(components)) {
            let mapped = withPort(norm, port: apiPort)
            return mapped.isEmpty ? norm : mapped
        }
        return norm
    }

    public static func hermesWebUrlWithPrompt(_ webUrl: String, prompt: String) -> String {
        let text = webUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty,
              var components = URLComponents(string: text),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = components.host?.trimmingCharacters(in: .whitespacesAndNewlines),
              !host.isEmpty
        else {
            return ""
        }
        let q = String(prompt.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
        if !q.isEmpty {
            var items = (components.queryItems ?? []).filter { $0.name != "q" }
            items.append(URLQueryItem(name: "q", value: q))
            components.queryItems = items
        }
        return components.string ?? ""
    }

    public static func hermesResolvedUrls(webUrl hermesWebUrl: String, baseUrl hermesBaseUrl: String) -> HermesResolvedUrls {
        let explicitWeb = normalizeHermesUrl(hermesWebUrl)
        let explicitBase = normalizeHermesUrl(hermesBaseUrl)

        var webUrl = explicitWeb
        if webUrl.isEmpty && !explicitBase.isEmpty {
            if let parsed = URLComponents(string: explicitBase) {
                let port = effectivePort(parsed)
                if isWebUiPort(port) {
                    webUrl = explicitBase
                } else if port == apiPort {
                    let mapped = withPort(explicitBase, port: webUiPort)
                    webUrl = mapped.isEmpty ? explicitBase : mapped
                } else {
                    webUrl = explicitBase
                }
            } else {
                webUrl = explicitBase
            }
        }

        var apiBase = ""
        let baseIsWebUi: Bool = {
            guard !explicitBase.isEmpty, let parsed = URLComponents(string: explicitBase) else { return false }
            return isWebUiPort(effectivePort(parsed))
        }()
        if !explicitBase.isEmpty && !baseIsWebUi {
            apiBase = explicitBase
        } else if !webUrl.isEmpty {
            apiBase = hermesApiBaseFromWeb(webUrl)
        } else if !explicitBase.isEmpty {
            apiBase = hermesApiBaseFromWeb(explicitBase)
        }

        return HermesResolvedUrls(webUrl: webUrl, apiBase: apiBase)
    }

    public static func isLocalOrLanUrl(_ raw: String) -> Bool {
        guard let components = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let rawHost = components.host
        else {
            return false
        }
        let host = rawHost.lowercased()
        guard !host.isEmpty else { return false }
        if host == "localhost"
            || host.hasSuffix(".localhost")
            || host.hasSuffix(".local")
            || host.hasSuffix(".ts.net")
            || host == "::1"
            || host == "[::1]"
        {
            return true
        }
        if let ip = parseIpv4(host) {
            let a = ip.0
            let b = ip.1
            if a == 127 || a == 10 || (a == 192 && b == 168)
                || (a == 172 && b >= 16 && b <= 31)
                || (a == 169 && b == 254)
                || (a == 100 && b >= 64 && b <= 127)
            {
                return true
            }
        }
        return false
    }

    public static func isPublicHttpsUrl(_ raw: String) -> Bool {
        guard let components = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              components.scheme?.lowercased() == "https",
              components.user == nil, components.password == nil,
              let rawHost = components.host
        else {
            return false
        }
        let host = rawHost.lowercased()
        if host.isEmpty
            || host == "localhost"
            || host.hasSuffix(".localhost")
            || host.hasSuffix(".local")
            || host.hasSuffix(".ts.net")
            || host == "metadata.google.internal"
            || host.contains(":")
        {
            return false
        }
        if let ip = parseIpv4(host) {
            let a = ip.0
            let b = ip.1
            if a == 10 || a == 127 || a == 0 || (a == 192 && b == 168)
                || (a == 172 && b >= 16 && b <= 31)
                || (a == 169 && b == 254)
                || (a == 100 && b >= 64 && b <= 127)
            {
                return false
            }
        }
        return true
    }

    public static func hermesChatRoot(_ base: String) -> String {
        var trimmed = base.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        guard !trimmed.isEmpty else { return "" }
        if trimmed.lowercased().hasSuffix("/v1") { return trimmed }
        return trimmed + "/v1"
    }

    public static func parseHermesSseReply(_ data: Data) -> String {
        let src = String(decoding: data, as: UTF8.self).replacingOccurrences(of: "\r\n", with: "\n")
        let frames = src.components(separatedBy: "\n\n")
        var text = ""
        var error = ""

        for frame in frames {
            if frame.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            var event = "message"
            var dataLines: [String] = []
            for line in frame.split(separator: "\n", omittingEmptySubsequences: false).map(String.init) {
                if line.hasPrefix("event:") {
                    event = String(line.dropFirst(6)).trimmingCharacters(in: .whitespacesAndNewlines)
                } else if line.hasPrefix("data:") {
                    var payload = String(line.dropFirst(5))
                    if payload.hasPrefix(" ") { payload.removeFirst() }
                    dataLines.append(payload)
                }
            }
            let payloadText = dataLines.joined(separator: "\n")
            if event == "error" {
                if let parsed = try? JsonValue.parse(payloadText), let obj = parsed.objectValue {
                    error = obj["error"]?.stringValue ?? obj["message"]?.stringValue ?? payloadText
                } else {
                    error = payloadText
                }
                continue
            }
            if event == "token" || event == "message" || event == "done" {
                if let parsed = try? JsonValue.parse(payloadText),
                   let piece = parsed["text"]?.stringValue,
                   !piece.isEmpty
                {
                    text += piece
                }
            }
        }

        return error.isEmpty ? text : error
    }

    public static func parseOpenAiChatReply(_ data: Data) -> String {
        guard let root = try? JsonValue.parse(data), let obj = root.objectValue else { return "" }
        if let choices = obj["choices"]?.arrayValue, !choices.isEmpty,
           let content = choices[0]["message"]?["content"]?.stringValue, !content.isEmpty
        {
            return content
        }
        if let direct = obj["text"]?.stringValue, !direct.isEmpty {
            return direct
        }
        if let errVal = obj["error"] {
            if let s = errVal.stringValue { return s }
            if let m = errVal["message"]?.stringValue { return m }
        }
        return ""
    }

    // MARK: - Model Catalog & Intermediary Activity

    public static func parseModelValue(_ raw: String) -> HermesModelSelection {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed.caseInsensitiveCompare("default") == .orderedSame {
            return HermesModelSelection(model: "", providerId: "", raw: "")
        }
        if trimmed.hasPrefix("@"), let sep = trimmed.firstIndex(of: ":") {
            let prov = String(trimmed[trimmed.index(after: trimmed.startIndex)..<sep]).trimmingCharacters(in: .whitespacesAndNewlines)
            let model = String(trimmed[trimmed.index(after: sep)...]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !prov.isEmpty && !model.isEmpty {
                return HermesModelSelection(model: model, providerId: prov, raw: "@\(prov):\(model)")
            }
        }
        return HermesModelSelection(model: trimmed, providerId: "", raw: trimmed)
    }

    public static func formatModelValue(_ modelId: String, providerId: String = "") -> String {
        let parsed = parseModelValue(modelId)
        guard !parsed.model.isEmpty else { return "" }
        let prov = providerId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? parsed.providerId
            : providerId.trimmingCharacters(in: .whitespacesAndNewlines)
        return prov.isEmpty ? parsed.model : "@\(prov):\(parsed.model)"
    }

    public static func modelDisplayLabel(_ rawValue: String, catalog: HermesModelCatalog = HermesModelCatalog()) -> String {
        let parsed = parseModelValue(rawValue)
        if parsed.model.isEmpty {
            let def = parseModelValue(catalog.defaultModel)
            return def.model.isEmpty ? "default (server default)" : "default (\(def.model))"
        }
        for group in catalog.groups {
            for item in group.models {
                let exact = item.value == parsed.raw || item.id == parsed.raw
                let sameBare = item.bareId == parsed.model && (
                    parsed.providerId.isEmpty || item.providerId == parsed.providerId || group.providerId == parsed.providerId
                )
                if exact || sameBare {
                    let prov = group.name.isEmpty ? parsed.providerId : group.name
                    return prov.isEmpty ? item.name : "\(item.name) (\(prov))"
                }
            }
        }
        return parsed.providerId.isEmpty ? parsed.model : "\(parsed.model) (\(parsed.providerId))"
    }

    public static func parseModelsCatalog(_ data: Data) -> HermesModelCatalog {
        guard let root = try? JsonValue.parse(data), let obj = root.objectValue else {
            return HermesModelCatalog()
        }
        let defaultModel = (obj["default_model"]?.stringValue ?? obj["defaultModel"]?.stringValue ?? obj["model"]?.stringValue ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let activeProvider = (obj["active_provider"]?.stringValue ?? obj["activeProvider"]?.stringValue ?? obj["provider"]?.stringValue ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var groups: [HermesModelGroup] = []

        func pushGroup(providerId: String, name: String, items: [JsonValue], blocked: Set<String> = []) {
            let pId = providerId.trimmingCharacters(in: .whitespacesAndNewlines)
            let pName = name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? titleCaseProvider(pId) : name.trimmingCharacters(in: .whitespacesAndNewlines)
            var seen = Set<String>()
            var options: [HermesModelOption] = []
            for entry in items {
                guard let opt = normalizeModelOption(entry, providerId: pId, providerName: pName) else { continue }
                if blocked.contains(opt.id) || blocked.contains(opt.bareId) { continue }
                let key = "\(opt.providerId):\(opt.bareId)"
                if seen.insert(key).inserted {
                    options.append(opt)
                }
            }
            if !options.isEmpty {
                groups.append(HermesModelGroup(providerId: pId, name: pName, models: options))
            }
        }

        if let rawGroups = obj["groups"]?.arrayValue, !rawGroups.isEmpty {
            for gVal in rawGroups {
                guard let g = gVal.objectValue else { continue }
                let pId = g["provider_id"]?.stringValue ?? g["providerId"]?.stringValue ?? g["slug"]?.stringValue ?? g["id"]?.stringValue ?? ""
                let name = g["name"]?.stringValue ?? g["display_name"]?.stringValue ?? g["label"]?.stringValue ?? ""
                let combined = (g["models"]?.arrayValue ?? []) + (g["extra_models"]?.arrayValue ?? []) + (g["extraModels"]?.arrayValue ?? [])
                let blocked = Set((g["unavailable_models"]?.arrayValue ?? []).compactMap { $0.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) })
                pushGroup(providerId: pId, name: name, items: combined, blocked: blocked)
            }
        } else if let rawProviders = obj["providers"]?.arrayValue, !rawProviders.isEmpty {
            for pVal in rawProviders {
                guard let p = pVal.objectValue else { continue }
                if p["authenticated"]?.boolValue == false || p["has_key"]?.boolValue == false { continue }
                let pId = p["slug"]?.stringValue ?? p["id"]?.stringValue ?? p["provider_id"]?.stringValue ?? ""
                let name = p["display_name"]?.stringValue ?? p["name"]?.stringValue ?? p["label"]?.stringValue ?? ""
                let blocked = Set((p["unavailable_models"]?.arrayValue ?? []).compactMap { $0.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) })
                pushGroup(providerId: pId, name: name, items: p["models"]?.arrayValue ?? [], blocked: blocked)
            }
        } else {
            let flat = obj["data"]?.arrayValue ?? obj["models"]?.arrayValue ?? []
            var order: [String] = []
            var providerIds: [String: String] = [:]
            var buckets: [String: [JsonValue]] = [:]
            for item in flat {
                let rawId = item.stringValue ?? item["id"]?.stringValue ?? item["model"]?.stringValue ?? ""
                let parsed = parseModelValue(rawId)
                guard !parsed.model.isEmpty else { continue }
                var pId = item["provider_id"]?.stringValue ?? item["providerId"]?.stringValue ?? item["owned_by"]?.stringValue ?? parsed.providerId
                pId = pId.trimmingCharacters(in: .whitespacesAndNewlines)
                if (pId.isEmpty || pId == "system" || pId == "organization-owner"), let slash = parsed.model.firstIndex(of: "/") {
                    pId = String(parsed.model[..<slash]).trimmingCharacters(in: .whitespacesAndNewlines)
                }
                let key = pId.isEmpty ? "models" : pId.lowercased()
                if buckets[key] == nil {
                    order.append(key)
                    providerIds[key] = pId
                    buckets[key] = []
                }
                buckets[key]?.append(item)
            }
            for key in order {
                let pId = providerIds[key] ?? ""
                pushGroup(providerId: pId, name: titleCaseProvider(pId), items: buckets[key] ?? [])
            }
        }

        return HermesModelCatalog(defaultModel: defaultModel, activeProvider: activeProvider, groups: groups)
    }

    public static func filterModelGroups(_ groups: [HermesModelGroup], query: String) -> [HermesModelGroup] {
        let tokens = query.trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .split(whereSeparator: { $0.isWhitespace })
            .map(String.init)
        if tokens.isEmpty { return groups }
        return groups.compactMap { group in
            let gText = "\(group.name) \(group.providerId)".lowercased()
            let matched = group.models.filter { item in
                let hay = "\(gText) \(item.name) \(item.bareId) \(item.id)".lowercased()
                return tokens.allSatisfy { hay.contains($0) }
            }
            return matched.isEmpty ? nil : HermesModelGroup(providerId: group.providerId, name: group.name, models: matched)
        }
    }

    public static func parseStreamEvent(_ eventName: String, rawData: String, sessionId: String = "") -> HermesStreamEvent {
        let type = eventName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let obj = (try? JsonValue.parse(rawData))?.objectValue ?? [:]
        switch type {
        case "session":
            let sid = obj["sessionId"]?.stringValue ?? obj["session_id"]?.stringValue ?? ""
            return sid.isEmpty ? .ignore : .session(sid)
        case "token", "message", "":
            let text = obj["text"]?.stringValue ?? ""
            return text.isEmpty ? .ignore : .token(text)
        case "delta":
            let text = obj["text"]?.stringValue ?? ""
            return text.isEmpty ? .ignore : .delta(text)
        case "reasoning":
            let text = obj["text"]?.stringValue ?? ""
            return text.isEmpty ? .ignore : .reasoning(text)
        case "interim_assistant", "interim":
            let text = obj["text"]?.stringValue ?? ""
            return text.isEmpty ? .ignore : .interim(text)
        case "tool":
            let name = (obj["name"]?.stringValue ?? "tool").trimmingCharacters(in: .whitespacesAndNewlines)
            let id = obj["tid"]?.stringValue ?? obj["tool_call_id"]?.stringValue ?? obj["tool_use_id"]?.stringValue ?? obj["call_id"]?.stringValue ?? obj["id"]?.stringValue ?? ""
            let summary = obj["summary"]?.stringValue ?? summarizeArgs(obj["args"]?.objectValue)
            return .toolStart(id: id, name: name.isEmpty ? "tool" : name, summary: summary)
        case "tool_complete":
            let name = (obj["name"]?.stringValue ?? "tool").trimmingCharacters(in: .whitespacesAndNewlines)
            let id = obj["tid"]?.stringValue ?? obj["tool_call_id"]?.stringValue ?? obj["tool_use_id"]?.stringValue ?? obj["call_id"]?.stringValue ?? obj["id"]?.stringValue ?? ""
            let summary = obj["summary"]?.stringValue ?? summarizeArgs(obj["args"]?.objectValue)
            let preview = String((obj["preview"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(300))
            let dur = obj["duration"]?.doubleValue
            let isErr = obj["is_error"]?.boolValue ?? obj["isError"]?.boolValue ?? false
            return .toolComplete(id: id, name: name.isEmpty ? "tool" : name, summary: summary, preview: preview, durationSec: dur, isError: isErr)
        case "approval":
            return .approval(parseApproval(obj, sessionId: sessionId))
        case "clarify":
            return .clarify(parseClarify(obj, sessionId: sessionId))
        case "done":
            return .done(obj["text"]?.stringValue ?? "")
        case "error", "apperror":
            let msg = obj["error"]?.stringValue ?? obj["message"]?.stringValue ?? rawData.trimmingCharacters(in: .whitespacesAndNewlines)
            return .error(msg.isEmpty ? "Web UI stream error." : msg)
        default:
            return .ignore
        }
    }

    public static func parsePendingApproval(_ data: Data, sessionId: String) -> HermesPendingApproval? {
        guard let obj = (try? JsonValue.parse(data))?.objectValue else { return nil }
        return parseApproval(obj, sessionId: sessionId)
    }

    public static func parsePendingClarify(_ data: Data, sessionId: String) -> HermesPendingClarify? {
        guard let obj = (try? JsonValue.parse(data))?.objectValue else { return nil }
        return parseClarify(obj, sessionId: sessionId)
    }

    private static func parseApproval(_ obj: [String: JsonValue], sessionId: String) -> HermesPendingApproval? {
        let candidate: [String: JsonValue]?
        if let pending = obj["pending"]?.objectValue {
            candidate = pending
        } else if obj["pending"] == nil && (obj["approval_id"] != nil || obj["command"] != nil || obj["description"] != nil) {
            candidate = obj
        } else {
            candidate = nil
        }
        guard let c = candidate else { return nil }
        let approvalId = (c["approval_id"]?.stringValue ?? c["approvalId"]?.stringValue ?? c["id"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let command = (c["command"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let description = (c["description"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if approvalId.isEmpty && command.isEmpty && description.isEmpty { return nil }
        let sid = (obj["sessionId"]?.stringValue ?? c["session_id"]?.stringValue ?? sessionId).trimmingCharacters(in: .whitespacesAndNewlines)
        return HermesPendingApproval(sessionId: sid, approvalId: approvalId, command: command, description: description)
    }

    private static func parseClarify(_ obj: [String: JsonValue], sessionId: String) -> HermesPendingClarify? {
        let candidate: [String: JsonValue]?
        if let pending = obj["pending"]?.objectValue {
            candidate = pending
        } else if obj["pending"] == nil && (obj["clarify_id"] != nil || obj["question"] != nil || obj["choices_offered"] != nil) {
            candidate = obj
        } else {
            candidate = nil
        }
        guard let c = candidate else { return nil }
        let clarifyId = (c["clarify_id"]?.stringValue ?? c["clarifyId"]?.stringValue ?? c["id"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let rawQuestion = (c["question"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let choices = ((c["choices_offered"]?.arrayValue ?? c["choices"]?.arrayValue) ?? [])
            .compactMap { $0.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        if clarifyId.isEmpty && rawQuestion.isEmpty && choices.isEmpty { return nil }
        let sid = (obj["sessionId"]?.stringValue ?? c["session_id"]?.stringValue ?? sessionId).trimmingCharacters(in: .whitespacesAndNewlines)
        return HermesPendingClarify(
            sessionId: sid,
            clarifyId: clarifyId,
            question: rawQuestion.isEmpty ? "Hermes needs more information before continuing." : rawQuestion,
            choices: choices
        )
    }

    private static func summarizeArgs(_ args: [String: JsonValue]?) -> String {
        guard let args else { return "" }
        let priority = ["command", "cmd", "path", "file_path", "file", "query", "q", "url", "pattern", "prompt", "message", "text", "title", "name"]
        for key in priority {
            if let v = args[key]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty {
                return String(v.replacingOccurrences(of: "\n", with: " ").prefix(120))
            }
        }
        for val in args.values {
            if let v = val.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty {
                return String(v.replacingOccurrences(of: "\n", with: " ").prefix(120))
            }
        }
        return ""
    }

    private static func normalizeModelOption(_ entry: JsonValue, providerId: String, providerName: String) -> HermesModelOption? {
        if let raw = entry.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) {
            let parsed = parseModelValue(raw)
            guard !parsed.model.isEmpty else { return nil }
            let pId = providerId.isEmpty ? parsed.providerId : providerId
            let pName = providerName.isEmpty ? titleCaseProvider(pId) : providerName
            return HermesModelOption(id: raw, bareId: parsed.model, name: parsed.model, providerId: pId, providerName: pName, value: formatModelValue(parsed.model, providerId: pId))
        }
        guard let obj = entry.objectValue else { return nil }
        let raw = (obj["id"]?.stringValue ?? obj["model"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let parsed = parseModelValue(raw)
        guard !parsed.model.isEmpty else { return nil }
        let pId = (obj["provider_id"]?.stringValue ?? obj["providerId"]?.stringValue ?? (providerId.isEmpty ? parsed.providerId : providerId)).trimmingCharacters(in: .whitespacesAndNewlines)
        let pName = (obj["provider_name"]?.stringValue ?? obj["providerName"]?.stringValue ?? (providerName.isEmpty ? titleCaseProvider(pId) : providerName)).trimmingCharacters(in: .whitespacesAndNewlines)
        let name = (obj["name"]?.stringValue ?? obj["label"]?.stringValue ?? parsed.model).trimmingCharacters(in: .whitespacesAndNewlines)
        return HermesModelOption(id: raw, bareId: parsed.model, name: name.isEmpty ? parsed.model : name, providerId: pId, providerName: pName, value: formatModelValue(parsed.model, providerId: pId))
    }

    private static func titleCaseProvider(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "Models" }
        let known: [String: String] = [
            "openai": "OpenAI",
            "anthropic": "Anthropic",
            "xai": "xAI",
            "google": "Google",
            "gemini": "Google Gemini",
            "openrouter": "OpenRouter",
            "deepseek": "DeepSeek",
            "groq": "Groq",
            "mistral": "Mistral",
            "nous": "Nous Portal",
            "ollama": "Ollama",
            "lmstudio": "LM Studio",
        ]
        if let hit = known[trimmed.lowercased()] { return hit }
        return trimmed
            .split(whereSeparator: { $0 == "-" || $0 == "_" || $0.isWhitespace })
            .map { $0.prefix(1).uppercased() + $0.dropFirst() }
            .joined(separator: " ")
    }

    // MARK: - Internal Helpers

    private static func isWebUiPort(_ port: Int) -> Bool {
        webUiPorts.contains(port)
    }

    private static func effectivePort(_ components: URLComponents) -> Int {
        if let port = components.port, port > 0 { return port }
        switch components.scheme?.lowercased() {
        case "https": return 443
        case "http": return 80
        default: return -1
        }
    }

    private static func formatCleanUrl(_ input: URLComponents) -> String {
        var components = input
        components.fragment = nil
        var path = components.path
        while path.hasSuffix("/") { path.removeLast() }
        components.path = path
        var out = components.string ?? ""
        while out.hasSuffix("/") && components.query == nil {
            out.removeLast()
        }
        return out
    }

    private static func withPort(_ norm: String, port: Int) -> String {
        guard var components = URLComponents(string: norm),
              let host = components.host, !host.isEmpty
        else {
            return ""
        }
        components.port = port
        return formatCleanUrl(components)
    }

    private static func parseIpv4(_ host: String) -> (Int, Int, Int, Int)? {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return nil }
        var nums: [Int] = []
        for p in parts {
            guard !p.isEmpty, p.allSatisfy({ $0.isASCII && $0.isNumber }),
                  let v = Int(p), v >= 0, v <= 255
            else {
                return nil
            }
            nums.append(v)
        }
        return (nums[0], nums[1], nums[2], nums[3])
    }
}
