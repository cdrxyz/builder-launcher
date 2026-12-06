import SwiftUI

public struct BuilderTheme: Equatable {
    public let isLight: Bool
    public let isMono: Bool

    public let bg: Color
    public let surface: Color
    public let surfaceAlt: Color
    public let fg: Color
    public let muted: Color
    public let line: Color
    public let accent: Color
    public let up: Color
    public let danger: Color

    public var fontDesign: Font.Design {
        isMono ? .monospaced : .default
    }

    public var colorScheme: ColorScheme {
        isLight ? .light : .dark
    }

    public static let darkOled = BuilderTheme(
        isLight: false,
        isMono: false,
        bg: Color(hex: 0x0B0B0B),
        surface: Color(hex: 0x161616),
        surfaceAlt: Color(hex: 0x141414),
        fg: Color(hex: 0xE8E4D9),
        muted: Color(hex: 0x8A867C),
        line: Color(hex: 0x2A2A2A),
        accent: Color(hex: 0xB7C9A8),
        up: Color(hex: 0x8FBF8F),
        danger: Color(hex: 0xC47C7C)
    )

    public static let lightWarm = BuilderTheme(
        isLight: true,
        isMono: false,
        bg: Color(hex: 0xF4F1E8),
        surface: Color(hex: 0xFFFFFF),
        surfaceAlt: Color(hex: 0xEBE6DA),
        fg: Color(hex: 0x1A1A1A),
        muted: Color(hex: 0x6A665C),
        line: Color(hex: 0xD4CFC4),
        accent: Color(hex: 0x008C28),
        up: Color(hex: 0x1E8E3E),
        danger: Color(hex: 0xC5221F)
    )

    public static func resolved(tone: String, fontStyle: String) -> BuilderTheme {
        let light = tone.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "light"
        let cleanFont = fontStyle.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let mono = cleanFont == "mono" || cleanFont == "monospace"
        let base = light ? lightWarm : darkOled
        return BuilderTheme(
            isLight: base.isLight,
            isMono: mono,
            bg: base.bg,
            surface: base.surface,
            surfaceAlt: base.surfaceAlt,
            fg: base.fg,
            muted: base.muted,
            line: base.line,
            accent: base.accent,
            up: base.up,
            danger: base.danger
        )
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
    static let defaultValue: BuilderTheme = .darkOled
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
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(theme.line, lineWidth: 1)
            )
    }
}

extension View {
    func builderCard(padding: CGFloat = 14) -> some View {
        modifier(BuilderCardModifier(padding: padding))
    }
}
