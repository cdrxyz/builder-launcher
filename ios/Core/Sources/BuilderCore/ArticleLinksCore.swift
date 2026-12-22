import Foundation

public struct ArticleLinkSpan: Equatable, Hashable, Sendable {
    public let start: Int
    public let end: Int
    public let url: String

    public init(start: Int, end: Int, url: String) {
        self.start = start
        self.end = end
        self.url = url
    }
}

public struct ParsedArticleLinks: Equatable, Sendable {
    public let plain: String
    public let links: [ArticleLinkSpan]

    public init(plain: String, links: [ArticleLinkSpan]) {
        self.plain = plain
        self.links = links
    }
}

public enum ArticleLinksCore {
    public static func isPublicHttpUrl(_ raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else {
            return false
        }
        guard let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let rawHost = components.host, !rawHost.isEmpty,
              components.user == nil, components.password == nil
        else {
            return false
        }
        let host = rawHost.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        if host.isEmpty || !host.contains(".") || host.contains(":") || host.hasPrefix("[") || host.hasSuffix("]") {
            return false
        }
        if host == "localhost"
            || host.hasSuffix(".localhost")
            || host.hasSuffix(".local")
            || host.hasSuffix(".localdomain")
            || host.hasSuffix(".lan")
            || host.hasSuffix(".home.arpa")
            || host.hasSuffix(".internal")
        {
            return false
        }
        let parts = host.split(separator: ".")
        if parts.count == 4, parts.allSatisfy({ part in
            !part.isEmpty && part.allSatisfy(\.isASCII) && part.allSatisfy(\.isNumber)
        }) {
            let octets = parts.compactMap { Int($0) }
            if octets.count != 4 || octets.contains(where: { $0 < 0 || $0 > 255 }) {
                return false
            }
            let a = octets[0]
            let b = octets[1]
            let c = octets[2]
            if a == 0 || a == 10 || (a == 100 && b >= 64 && b <= 127) || a == 127
                || (a == 169 && b == 254) || (a == 172 && b >= 16 && b <= 31)
                || (a == 192 && b == 0 && c == 0) || (a == 192 && b == 168)
                || (a == 198 && (b == 18 || b == 19)) || a >= 224
            {
                return false
            }
        }
        return true
    }

    public static func parse(_ raw: String) -> ParsedArticleLinks {
        guard raw.contains("](") else {
            return ParsedArticleLinks(plain: raw, links: [])
        }
        let chars = Array(raw)
        let len = chars.count
        var out: [Character] = []
        out.reserveCapacity(len)
        var links: [ArticleLinkSpan] = []
        var i = 0

        while i < len {
            if chars[i] == "!" && i + 1 < len && chars[i + 1] == "[" {
                var closeBracket = -1
                var j = i + 2
                while j + 1 < len {
                    if chars[j] == "\n" || chars[j] == "[" {
                        break
                    }
                    if chars[j] == "]" && chars[j + 1] == "(" {
                        closeBracket = j
                        break
                    }
                    j += 1
                }
                if closeBracket >= i + 2 {
                    var closeParen = -1
                    var k = closeBracket + 2
                    while k < len {
                        if chars[k] == ")" {
                            closeParen = k
                            break
                        }
                        k += 1
                    }
                    if closeParen > closeBracket + 2 {
                        let rawUrl = String(chars[(closeBracket + 2)..<closeParen]).trimmingCharacters(in: .whitespacesAndNewlines)
                        if isPublicHttpUrl(rawUrl) {
                            i = closeParen + 1
                            if i < len && chars[i] == "\n" && (out.isEmpty || out.last == "\n") {
                                i += 1
                            }
                            continue
                        }
                    }
                }
            }
            if chars[i] == "[" {
                var closeBracket = -1
                var j = i + 1
                while j + 1 < len {
                    if chars[j] == "\n" || chars[j] == "[" {
                        break
                    }
                    if chars[j] == "]" && chars[j + 1] == "(" {
                        closeBracket = j
                        break
                    }
                    j += 1
                }
                if closeBracket > i + 1 {
                    var closeParen = -1
                    var k = closeBracket + 2
                    while k < len {
                        if chars[k] == "\n" {
                            break
                        }
                        if chars[k] == ")" {
                            closeParen = k
                            break
                        }
                        k += 1
                    }
                    if closeParen > closeBracket + 2 {
                        let label = String(chars[(i + 1)..<closeBracket])
                        let rawUrl = String(chars[(closeBracket + 2)..<closeParen])
                            .trimmingCharacters(in: .whitespacesAndNewlines)
                        if !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && isPublicHttpUrl(rawUrl) {
                            let start = out.count
                            out.append(contentsOf: chars[(i + 1)..<closeBracket])
                            let end = out.count
                            links.append(ArticleLinkSpan(start: start, end: end, url: rawUrl))
                            i = closeParen + 1
                            continue
                        }
                    }
                }
            }
            out.append(chars[i])
            i += 1
        }

        return ParsedArticleLinks(plain: String(out), links: links)
    }

    public static func plainText(_ raw: String) -> String {
        guard raw.contains("](") else { return raw }
        return parse(raw).plain
    }
}
