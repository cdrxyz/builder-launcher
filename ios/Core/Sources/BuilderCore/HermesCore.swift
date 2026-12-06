import Foundation

public struct HermesResolvedUrls: Equatable, Hashable, Sendable {
    public let webUrl: String
    public let apiBase: String

    public init(webUrl: String, apiBase: String) {
        self.webUrl = webUrl
        self.apiBase = apiBase
    }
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
