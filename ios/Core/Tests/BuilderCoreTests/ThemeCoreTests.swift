import Foundation
import XCTest
@testable import BuilderCore

final class ThemeCoreTests: XCTestCase {
    func testParseThemeAndAliases() {
        XCTAssertEqual(ThemeCore.parseTheme(nil), .cyberpunk)
        XCTAssertEqual(ThemeCore.parseTheme("unknown"), .cyberpunk)
        XCTAssertEqual(ThemeCore.parseTheme("cyberpunk"), .cyberpunk)
        XCTAssertEqual(ThemeCore.parseTheme("plain"), .plain)
        XCTAssertEqual(ThemeCore.parseTheme("minimal"), .plain)
        XCTAssertEqual(ThemeCore.parseTheme("minimal_os"), .plain)
        XCTAssertEqual(ThemeCore.parseTheme("material"), .material)
        XCTAssertEqual(ThemeCore.parseTheme("ios"), .ios)
    }

    func testDefaultTonesAndAccentsMatchCrossPlatform() {
        XCTAssertEqual(BuilderUiTheme.cyberpunk.defaultTone, .dark)
        XCTAssertEqual(BuilderUiTheme.plain.defaultTone, .dark)
        XCTAssertEqual(BuilderUiTheme.material.defaultTone, .light)
        XCTAssertEqual(BuilderUiTheme.ios.defaultTone, .light)

        XCTAssertEqual(BuilderUiTheme.cyberpunk.defaultAccentHex(tone: .dark), "#00FF41")
        XCTAssertEqual(BuilderUiTheme.cyberpunk.defaultAccentHex(tone: .light), "#008C28")
        XCTAssertEqual(BuilderUiTheme.plain.defaultAccentHex(tone: .dark), "#F05232")
        XCTAssertEqual(BuilderUiTheme.plain.defaultAccentHex(tone: .light), "#E04828")
        XCTAssertEqual(BuilderUiTheme.material.defaultAccentHex(tone: .light), "#6750A4")
        XCTAssertEqual(BuilderUiTheme.material.defaultAccentHex(tone: .dark), "#D0BCFF")
        XCTAssertEqual(BuilderUiTheme.ios.defaultAccentHex(tone: .light), "#007AFF")
        XCTAssertEqual(BuilderUiTheme.ios.defaultAccentHex(tone: .dark), "#0A84FF")
    }

    func testParseToneAndHex() {
        XCTAssertEqual(ThemeCore.parseTone("light"), .light)
        XCTAssertEqual(ThemeCore.parseTone("DARK"), .dark)
        XCTAssertEqual(ThemeCore.parseTone("", fallback: .light), .light)
        XCTAssertEqual(ThemeCore.parseHexRgb("#007aff"), 0x007AFF)
        XCTAssertEqual(ThemeCore.normalizeAccentHex("6750a4"), "#6750A4")
        XCTAssertNil(ThemeCore.parseHexRgb("nope"))
        XCTAssertEqual(ThemeCore.normalizeAccentHex("xyz"), "")
    }
}
