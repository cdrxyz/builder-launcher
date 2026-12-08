import Foundation

public enum BuilderUiTheme: String, CaseIterable, Equatable, Sendable {
    case cyberpunk = "CYBERPUNK"
    case plain = "PLAIN"
    case material = "MATERIAL"
    case ios = "IOS"

    public var displayName: String {
        switch self {
        case .cyberpunk: return "Cyberpunk"
        case .plain: return "Minimal"
        case .material: return "Material"
        case .ios: return "iOS"
        }
    }

    public var blurb: String {
        switch self {
        case .cyberpunk: return "Terminal UI. Monospace, green on black."
        case .plain: return "Minimal OS (Minimal Phone 2). Peek widget, 24-dot activity bar, coral accent."
        case .material: return "Android Material 3. Tonal cards, pill search, segmented buttons."
        case .ios: return "Apple iOS. Large titles, inset grouped cards, segmented controls."
        }
    }

    public var defaultTone: BuilderUiTone {
        switch self {
        case .cyberpunk, .plain: return .dark
        case .material, .ios: return .light
        }
    }

    public func defaultAccentHex(tone: BuilderUiTone) -> String {
        switch self {
        case .cyberpunk: return tone == .light ? "#008C28" : "#00FF41"
        case .plain: return tone == .light ? "#E04828" : "#F05232"
        case .material: return tone == .light ? "#6750A4" : "#D0BCFF"
        case .ios: return tone == .light ? "#007AFF" : "#0A84FF"
        }
    }
}

public enum BuilderUiTone: String, CaseIterable, Equatable, Sendable {
    case dark = "DARK"
    case light = "LIGHT"

    public var displayName: String {
        switch self {
        case .dark: return "Dark"
        case .light: return "Light"
        }
    }
}

public enum ThemeCore {
    public static func parseTheme(_ raw: String?) -> BuilderUiTheme {
        let clean = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if clean == "MINIMAL" || clean == "MINIMAL_OS" {
            return .plain
        }
        return BuilderUiTheme(rawValue: clean) ?? .cyberpunk
    }

    public static func parseTone(_ raw: String?, fallback: BuilderUiTone = .dark) -> BuilderUiTone {
        let clean = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if clean == "LIGHT" { return .light }
        if clean == "DARK" { return .dark }
        return fallback
    }

    public static func parseHexRgb(_ raw: String?) -> UInt32? {
        var clean = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.hasPrefix("#") {
            clean.removeFirst()
        }
        guard clean.count == 6, let value = UInt32(clean, radix: 16) else {
            return nil
        }
        return value
    }

    public static func normalizeAccentHex(_ raw: String?) -> String {
        guard let rgb = parseHexRgb(raw) else { return "" }
        return String(format: "#%06X", rgb)
    }
}
