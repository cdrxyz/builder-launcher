import Foundation

public struct StoredSpeechRow: Equatable, Hashable, Sendable {
    public let index: Int
    public let text: String
    public let startMs: Int64
    public let endMs: Int64

    public init(index: Int, text: String, startMs: Int64, endMs: Int64) {
        self.index = index
        self.text = text
        self.startMs = startMs
        self.endMs = endMs
    }
}

/// Cross-platform article ID, FNV-1a 64-bit speech hashing, piece splitting, and voice IDs
/// matching `website/public/web/article-audio.js`, `website/public/web/reads.js`, and `omarchy/src/library.cpp`.
public enum ArticleAudioCore {
    public static let speakStoreChars = 60_000
    public static let wordsPerMinute: Int64 = 160
    public static let defaultVoice = "leo"
    public static let articleVoiceIds: [String] = [
        "leo", "eve", "ara", "rex", "sal", "orion", "luna", "atlas",
    ]

    private static let fnvOffset: UInt64 = 0xcbf29ce484222325
    private static let fnvPrime: UInt64 = 0x100000001b3

    public static func fnv1a64Hex(_ text: String) -> String {
        var hash = fnvOffset
        for byte in text.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* fnvPrime
        }
        return String(format: "%016llx", hash)
    }

    public static func speechHash(_ text: String) -> String {
        fnv1a64Hex("\(speakStoreChars)\nclean\n\(text)")
    }

    public static func normalizeArticleVoice(_ raw: String) -> String {
        let id = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return articleVoiceIds.contains(id) ? id : defaultVoice
    }

    public static func articleIdForUrl(_ raw: String) -> String {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else {
            return ""
        }
        if !text.contains("://") {
            guard text.contains("."), !text.hasPrefix("/"), !text.hasPrefix(".") else {
                return ""
            }
            text = "https://" + text
        }
        guard var components = URLComponents(string: text),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil
        else {
            return ""
        }
        components.scheme = scheme
        components.host = host.lowercased()
        components.fragment = nil
        if (scheme == "https" && components.port == 443) || (scheme == "http" && components.port == 80) {
            components.port = nil
        }
        if components.path.count > 1 && components.path.hasSuffix("/") {
            components.path.removeLast()
        }
        guard let normalized = components.string, !normalized.isEmpty else {
            return ""
        }
        return "r" + fnv1a64Hex(normalized)
    }

    public static func storedPieces(_ text: String, maxChars: Int = speakStoreChars) -> [String] {
        let source = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !source.isEmpty, maxChars > 0 else { return [] }

        let chars = Array(source)
        let total = chars.count
        var rows: [String] = []
        var start = 0

        while start < total {
            var end = min(total, start + maxChars)
            if end < total {
                let window = String(chars[start..<end])
                var bestDot = -1
                for marker in [". ", "! ", "? ", "\n"] {
                    if let range = window.range(of: marker, options: .backwards) {
                        let offset = window.distance(from: window.startIndex, to: range.lowerBound)
                        if offset > bestDot {
                            bestDot = offset
                        }
                    }
                }
                if bestDot > 80 {
                    end = start + bestDot + 1
                }
            }
            let slice = String(chars[start..<end]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !slice.isEmpty {
                rows.append(slice)
            }
            start = end
            while start < total && chars[start].isWhitespace {
                start += 1
            }
        }
        return rows
    }

    public static func speechDurationMs(_ text: String) -> Int64 {
        let visible = ArticleLinksCore.plainText(text)
        var words: Int64 = 0
        for token in visible.split(whereSeparator: { $0.isWhitespace }) {
            if token.unicodeScalars.contains(where: { isAsciiAlnum($0) }) {
                words += 1
            }
        }
        guard words > 0 else { return 0 }
        return (words * 60_000) / wordsPerMinute
    }

    public static func storedRows(_ text: String) -> [StoredSpeechRow] {
        var cursor: Int64 = 0
        return storedPieces(text).enumerated().map { index, piece in
            let slice = max(Int64(1), speechDurationMs(piece))
            let row = StoredSpeechRow(index: index, text: piece, startMs: cursor, endMs: cursor + slice)
            cursor += slice
            return row
        }
    }

    public static func speechObjectKey(
        userId: String,
        articleId: String,
        voice: String,
        hash: String,
        index: Int
    ) -> String {
        guard isArticleId(articleId), isHexHash16(hash), index >= 0, index <= 80, !userId.isEmpty else {
            return ""
        }
        let voiceSlug = normalizeArticleVoice(voice)
        return "speech/\(userId)/\(articleId)/\(voiceSlug)/\(hash)/\(index).mp3"
    }

    private static func isAsciiAlnum(_ scalar: UnicodeScalar) -> Bool {
        let v = scalar.value
        return (v >= 0x30 && v <= 0x39) || (v >= 0x41 && v <= 0x5A) || (v >= 0x61 && v <= 0x7A)
    }

    public static func isArticleId(_ value: String) -> Bool {
        guard value.count == 17, value.first == "r" else { return false }
        return isHexHash16(String(value.dropFirst()))
    }

    private static func isHexHash16(_ value: String) -> Bool {
        guard value.count == 16 else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            let v = scalar.value
            return (v >= 0x30 && v <= 0x39) || (v >= 0x61 && v <= 0x66)
        }
    }
}
