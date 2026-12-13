import XCTest
@testable import BuilderCore

final class ArticleFetchCoreTests: XCTestCase {
    func testStrategiesResolveByHostAndSubdomain() {
        let ft = ArticleFetchCore.strategies(for: "https://www.ft.com/content/abc")
        XCTAssertEqual(ft.count, 1)
        XCTAssertEqual(ft[0].ua, ArticleFetchCore.googlebotUserAgent)
        XCTAssertEqual(ft[0].referer, "")
        XCTAssertEqual(ArticleFetchCore.strategies(for: "https://wsj.com/articles/x")[0].ua, ArticleFetchCore.googlebotUserAgent)
        XCTAssertEqual(ArticleFetchCore.strategies(for: "https://www.haaretz.com/news/x")[0].ua, ArticleFetchCore.bingbotUserAgent)
        let fd = ArticleFetchCore.strategies(for: "https://fd.nl/ondernemen/x")
        XCTAssertEqual(fd[0].referer, "https://www.facebook.com/")
        XCTAssertEqual(fd[0].ua, "")
        XCTAssertEqual(ArticleFetchCore.strategies(for: "https://statista.com/x")[0].referer, "https://www.google.com/")
        XCTAssertEqual(ArticleFetchCore.strategies(for: "https://law360.com/x")[0].referer, "https://t.co/")
        XCTAssertTrue(ArticleFetchCore.strategies(for: "https://example.com/story").isEmpty)
        XCTAssertTrue(ArticleFetchCore.strategies(for: "not a url").isEmpty)
        // Lookalike hosts never inherit a strategy.
        XCTAssertTrue(ArticleFetchCore.strategies(for: "https://notft.com/x").isEmpty)
        XCTAssertTrue(ArticleFetchCore.strategies(for: "https://ft.com.evil.net/x").isEmpty)
    }

    func testAttemptQueueOrderAndDedup() {
        let queue = ArticleFetchCore.attemptQueue(for: "https://www.ft.com/content/abc")
        // direct (app UA) -> googlebot strategy -> social crawler
        XCTAssertEqual(queue.count, 3)
        XCTAssertEqual(queue[0].userAgent, ArticleFetchCore.appUserAgent)
        XCTAssertEqual(queue[0].referer, "")
        XCTAssertEqual(queue[1].userAgent, ArticleFetchCore.googlebotUserAgent)
        XCTAssertEqual(queue[2].userAgent, ArticleFetchCore.socialCrawlerUserAgent)
        XCTAssertTrue(queue.allSatisfy { $0.url == "https://www.ft.com/content/abc" })

        // A referer-only strategy keeps the app UA and sets the referer.
        let fd = ArticleFetchCore.attemptQueue(for: "https://fd.nl/x")
        XCTAssertEqual(fd.count, 3)
        XCTAssertEqual(fd[1].userAgent, ArticleFetchCore.appUserAgent)
        XCTAssertEqual(fd[1].referer, "https://www.facebook.com/")

        // No strategy: direct then social only.
        let plain = ArticleFetchCore.attemptQueue(for: "https://example.com/story")
        XCTAssertEqual(plain.count, 2)
        XCTAssertEqual(plain[0].userAgent, ArticleFetchCore.appUserAgent)
        XCTAssertEqual(plain[1].userAgent, ArticleFetchCore.socialCrawlerUserAgent)
    }
}
