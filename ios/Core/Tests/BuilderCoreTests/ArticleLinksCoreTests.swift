import BuilderCore
import XCTest

final class ArticleLinksCoreTests: XCTestCase {
    func testParsesPublicMarkdownLinksAndPreservesPlainText() {
        let raw = "Read [the full report](https://example.com/report) and [notes](http://news.example.org/a?b=1)."
        let parsed = ArticleLinksCore.parse(raw)
        XCTAssertEqual(parsed.plain, "Read the full report and notes.")
        XCTAssertEqual(parsed.links.count, 2)
        XCTAssertEqual(parsed.links[0], ArticleLinkSpan(start: 5, end: 20, url: "https://example.com/report"))
        XCTAssertEqual(parsed.links[1], ArticleLinkSpan(start: 25, end: 30, url: "http://news.example.org/a?b=1"))
    }

    func testRejectsPrivateAndUnsafeSchemes() {
        XCTAssertFalse(ArticleLinksCore.isPublicHttpUrl("javascript:alert(1)"))
        XCTAssertFalse(ArticleLinksCore.isPublicHttpUrl("file:///etc/passwd"))
        XCTAssertFalse(ArticleLinksCore.isPublicHttpUrl("https://localhost/admin"))
        XCTAssertFalse(ArticleLinksCore.isPublicHttpUrl("http://192.168.1.1/status"))
        XCTAssertFalse(ArticleLinksCore.isPublicHttpUrl("http://169.254.169.254/latest"))
        XCTAssertTrue(ArticleLinksCore.isPublicHttpUrl("https://example.com/post"))

        let raw = "Ignore [bad](javascript:alert(1)) and [lan](http://127.0.0.1/x)."
        let parsed = ArticleLinksCore.parse(raw)
        XCTAssertTrue(parsed.links.isEmpty)
        XCTAssertEqual(parsed.plain, raw)
    }

    func testSpeechDurationCountsVisibleWordsNotUrls() {
        let plain = Array(repeating: "word", count: 160).joined(separator: " ")
        let linked = Array(repeating: "[word](https://example.com/very/long/path/that/should/not/inflate/duration)", count: 160)
            .joined(separator: " ")
        XCTAssertEqual(ArticleAudioCore.speechDurationMs(linked), ArticleAudioCore.speechDurationMs(plain))
    }
}
