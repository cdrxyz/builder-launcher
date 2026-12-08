import BuilderCore
import SwiftUI

public struct BuilderTheme: Equatable {
    public let uiTheme: BuilderUiTheme
    public let uiTone: BuilderUiTone
    public let isLight: Bool
    public let isMono: Bool

    public let bg: Color
    public let surface: Color
    public let surfaceAlt: Color
    public let field: Color
    public let fg: Color
    public let muted: Color
    public let line: Color
    public let accent: Color
    public let onAccent: Color
    public let secondaryContainer: Color
    public let onSecondaryContainer: Color
    public let up: Color
    public let danger: Color

    public let cardRadius: CGFloat
    public let fieldRadius: CGFloat
    public let showsCardBorder: Bool

    public var isTui: Bool { uiTheme == .cyberpunk }
    public var isPlain: Bool { uiTheme == .plain }
    public var isMaterial: Bool { uiTheme == .material }
    public var isIos: Bool { uiTheme == .ios }

    public var fontDesign: Font.Design {
        isMono ? .monospaced : .default
    }

    public var colorScheme: ColorScheme {
        isLight ? .light : .dark
    }

    public static let cyberpunkDark = BuilderTheme(
        uiTheme: .cyberpunk,
        uiTone: .dark,
        isLight: false,
        isMono: true,
        bg: Color(hex: 0x0B0B0B),
        surface: Color(hex: 0x121212),
        surfaceAlt: Color(hex: 0x161616),
        field: Color(hex: 0x0B0B0B),
        fg: Color(hex: 0xE8E4D9),
        muted: Color(hex: 0x8A867C),
        line: Color(hex: 0x2A2A2A),
        accent: Color(hex: 0x00FF41),
        onAccent: Color(hex: 0x0B0B0B),
        secondaryContainer: Color(hex: 0x161616),
        onSecondaryContainer: Color(hex: 0xE8E4D9),
        up: Color(hex: 0x8FBF8F),
        danger: Color(hex: 0xC47C7C),
        cardRadius: 4,
        fieldRadius: 4,
        showsCardBorder: true
    )

    public static let cyberpunkLight = BuilderTheme(
        uiTheme: .cyberpunk,
        uiTone: .light,
        isLight: true,
        isMono: true,
        bg: Color(hex: 0xF4F1E8),
        surface: Color(hex: 0xFAF8F2),
        surfaceAlt: Color(hex: 0xEBE6DA),
        field: Color(hex: 0xF4F1E8),
        fg: Color(hex: 0x1A1A1A),
        muted: Color(hex: 0x6A665C),
        line: Color(hex: 0xD4CFC4),
        accent: Color(hex: 0x008C28),
        onAccent: Color(hex: 0xF4F1E8),
        secondaryContainer: Color(hex: 0xEBE6DA),
        onSecondaryContainer: Color(hex: 0x1A1A1A),
        up: Color(hex: 0x1E8E3E),
        danger: Color(hex: 0xC5221F),
        cardRadius: 4,
        fieldRadius: 4,
        showsCardBorder: true
    )

    // Minimal OS (Minimal Phone 2): pure OLED black / warm e-ink paper, 1pt outlined 12pt cards, vermilion coral accent.
    public static let plainDark = BuilderTheme(
        uiTheme: .plain,
        uiTone: .dark,
        isLight: false,
        isMono: false,
        bg: Color(hex: 0x000000),
        surface: Color(hex: 0x050505),
        surfaceAlt: Color(hex: 0x0A0A0A),
        field: Color(hex: 0x0A0A0A),
        fg: Color(hex: 0xF5F5F5),
        muted: Color(hex: 0x888888),
        line: Color(hex: 0x2E2E2E),
        accent: Color(hex: 0xF05232),
        onAccent: Color(hex: 0xFFFFFF),
        secondaryContainer: Color(hex: 0x1A1A1A),
        onSecondaryContainer: Color(hex: 0xF5F5F5),
        up: Color(hex: 0x4CAF6A),
        danger: Color(hex: 0xF05232),
        cardRadius: 12,
        fieldRadius: 18,
        showsCardBorder: true
    )

    public static let plainLight = BuilderTheme(
        uiTheme: .plain,
        uiTone: .light,
        isLight: true,
        isMono: false,
        bg: Color(hex: 0xFAF9F6),
        surface: Color(hex: 0xFFFFFF),
        surfaceAlt: Color(hex: 0xF2F1EC),
        field: Color(hex: 0xF2F1EC),
        fg: Color(hex: 0x111111),
        muted: Color(hex: 0x636360),
        line: Color(hex: 0xD6D5CF),
        accent: Color(hex: 0xE04828),
        onAccent: Color(hex: 0xFFFFFF),
        secondaryContainer: Color(hex: 0xEBEAE4),
        onSecondaryContainer: Color(hex: 0x111111),
        up: Color(hex: 0x2E7D45),
        danger: Color(hex: 0xE04828),
        cardRadius: 12,
        fieldRadius: 18,
        showsCardBorder: true
    )

    // Android Material 3 (Material You): M3 tonal surfaces, pill SearchBar, FilterChips.
    public static let materialLight = BuilderTheme(
        uiTheme: .material,
        uiTone: .light,
        isLight: true,
        isMono: false,
        bg: Color(hex: 0xFEF7FF),
        surface: Color(hex: 0xF3EDF7),
        surfaceAlt: Color(hex: 0xECE6F0),
        field: Color(hex: 0xECE6F0),
        fg: Color(hex: 0x1D1B20),
        muted: Color(hex: 0x49454F),
        line: Color(hex: 0xCAC4D0),
        accent: Color(hex: 0x6750A4),
        onAccent: Color(hex: 0xFFFFFF),
        secondaryContainer: Color(hex: 0xE8DEF8),
        onSecondaryContainer: Color(hex: 0x1D192B),
        up: Color(hex: 0x146C2E),
        danger: Color(hex: 0xB3261E),
        cardRadius: 18,
        fieldRadius: 24,
        showsCardBorder: false
    )

    public static let materialDark = BuilderTheme(
        uiTheme: .material,
        uiTone: .dark,
        isLight: false,
        isMono: false,
        bg: Color(hex: 0x141218),
        surface: Color(hex: 0x211F26),
        surfaceAlt: Color(hex: 0x2B2930),
        field: Color(hex: 0x2B2930),
        fg: Color(hex: 0xE6E0E9),
        muted: Color(hex: 0xCAC4D0),
        line: Color(hex: 0x49454F),
        accent: Color(hex: 0xD0BCFF),
        onAccent: Color(hex: 0x381E72),
        secondaryContainer: Color(hex: 0x4A4458),
        onSecondaryContainer: Color(hex: 0xE8DEF8),
        up: Color(hex: 0x6DD58C),
        danger: Color(hex: 0xF2B8B5),
        cardRadius: 18,
        fieldRadius: 24,
        showsCardBorder: false
    )

    // Apple iOS (HIG): systemGroupedBackground, white/dark inset grouped cards, systemBlue.
    public static let iosLight = BuilderTheme(
        uiTheme: .ios,
        uiTone: .light,
        isLight: true,
        isMono: false,
        bg: Color(hex: 0xF2F2F7),
        surface: Color(hex: 0xFFFFFF),
        surfaceAlt: Color(hex: 0xE3E3E8),
        field: Color(hex: 0xE3E3E8),
        fg: Color(hex: 0x000000),
        muted: Color(hex: 0x6C6C70),
        line: Color(hex: 0xC6C6C8),
        accent: Color(hex: 0x007AFF),
        onAccent: Color(hex: 0xFFFFFF),
        secondaryContainer: Color(hex: 0xE3E3E8),
        onSecondaryContainer: Color(hex: 0xFFFFFF),
        up: Color(hex: 0x34C759),
        danger: Color(hex: 0xFF3B30),
        cardRadius: 12,
        fieldRadius: 12,
        showsCardBorder: false
    )

    public static let iosDark = BuilderTheme(
        uiTheme: .ios,
        uiTone: .dark,
        isLight: false,
        isMono: false,
        bg: Color(hex: 0x000000),
        surface: Color(hex: 0x1C1C1E),
        surfaceAlt: Color(hex: 0x2C2C2E),
        field: Color(hex: 0x1C1C1E),
        fg: Color(hex: 0xFFFFFF),
        muted: Color(hex: 0x98989F),
        line: Color(hex: 0x38383A),
        accent: Color(hex: 0x0A84FF),
        onAccent: Color(hex: 0xFFFFFF),
        secondaryContainer: Color(hex: 0x1C1C1E),
        onSecondaryContainer: Color(hex: 0x636366),
        up: Color(hex: 0x30D158),
        danger: Color(hex: 0xFF453A),
        cardRadius: 12,
        fieldRadius: 12,
        showsCardBorder: false
    )

    public static let darkOled = cyberpunkDark
    public static let lightWarm = cyberpunkLight

    public static func resolved(
        uiTheme rawTheme: String?,
        uiTone rawTone: String?,
        accentHex: String? = nil,
        legacyFontStyle: String? = nil
    ) -> BuilderTheme {
        let theme = ThemeCore.parseTheme(rawTheme)
        let tone = ThemeCore.parseTone(rawTone, fallback: theme.defaultTone)
        let base: BuilderTheme
        switch (theme, tone) {
        case (.cyberpunk, .dark): base = cyberpunkDark
        case (.cyberpunk, .light): base = cyberpunkLight
        case (.plain, .dark): base = plainDark
        case (.plain, .light): base = plainLight
        case (.material, .light): base = materialLight
        case (.material, .dark): base = materialDark
        case (.ios, .light): base = iosLight
        case (.ios, .dark): base = iosDark
        }
        let customRgb = ThemeCore.parseHexRgb(accentHex)
        let customAccent = customRgb.map { Color(hex: $0) }
        let resolvedOnAccent: Color
        if let rgb = customRgb {
            let r = Double((rgb >> 16) & 0xFF) / 255.0
            let g = Double((rgb >> 8) & 0xFF) / 255.0
            let b = Double(rgb & 0xFF) / 255.0
            let luminance = 0.299 * r + 0.587 * g + 0.114 * b
            resolvedOnAccent = luminance > 0.6 ? Color(hex: 0x0B0B0B) : Color.white
        } else {
            resolvedOnAccent = base.onAccent
        }
        let legacyFont = (legacyFontStyle ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let mono = theme == .cyberpunk || legacyFont == "mono" || legacyFont == "monospace"
        return BuilderTheme(
            uiTheme: base.uiTheme,
            uiTone: base.uiTone,
            isLight: base.isLight,
            isMono: mono,
            bg: base.bg,
            surface: base.surface,
            surfaceAlt: base.surfaceAlt,
            field: base.field,
            fg: base.fg,
            muted: base.muted,
            line: base.line,
            accent: customAccent ?? base.accent,
            onAccent: resolvedOnAccent,
            secondaryContainer: base.secondaryContainer,
            onSecondaryContainer: base.onSecondaryContainer,
            up: base.up,
            danger: base.danger,
            cardRadius: base.cardRadius,
            fieldRadius: base.fieldRadius,
            showsCardBorder: base.showsCardBorder
        )
    }

    public static func resolved(tone: String, fontStyle: String) -> BuilderTheme {
        resolved(uiTheme: nil, uiTone: tone, accentHex: nil, legacyFontStyle: fontStyle)
    }

    public func font(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: fontDesign)
    }

    public func mono(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .monospaced)
    }
}

extension Color {
    init(hex: UInt32, alpha: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: alpha)
    }
}

private struct BuilderThemeKey: EnvironmentKey {
    static let defaultValue: BuilderTheme = .cyberpunkDark
}

extension EnvironmentValues {
    var builderTheme: BuilderTheme {
        get { self[BuilderThemeKey.self] }
        set { self[BuilderThemeKey.self] = newValue }
    }
}

struct BuilderCardModifier: ViewModifier {
    @Environment(\.builderTheme) private var theme
    let padding: CGFloat

    func body(content: Content) -> some View {
        content
            .padding(padding)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                    .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
            )
    }
}

extension View {
    func builderCard(padding: CGFloat = 14) -> some View {
        modifier(BuilderCardModifier(padding: padding))
    }
}
