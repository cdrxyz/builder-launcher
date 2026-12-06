import Foundation
import XCTest
@testable import BuilderCore

final class ArticleAudioCoreTests: XCTestCase {
    func testSpeechHashMatchesWebAndDesktopVectors() {
        XCTAssertEqual(ArticleAudioCore.speechHash("Hello world. Second sentence here!"), "9770aedd20226a76")
        XCTAssertEqual(ArticleAudioCore.speechHash(""), "eaa118b081a00518")
        XCTAssertEqual(ArticleAudioCore.speechHash("Æblegrød og blåbær — café"), "c7e8e31d08af4783")
    }

    func testVoicesAndStoredPieces() {
        XCTAssertEqual(ArticleAudioCore.articleVoiceIds, ["leo", "eve", "ara", "rex", "sal", "orion", "luna", "atlas"])
        XCTAssertEqual(ArticleAudioCore.normalizeArticleVoice("  EVE "), "eve")
        XCTAssertEqual(ArticleAudioCore.normalizeArticleVoice("unknown"), "leo")

        XCTAssertEqual(ArticleAudioCore.storedPieces("Short article text."), ["Short article text."])
        XCTAssertEqual(ArticleAudioCore.storedPieces("   "), [])

        let partA = String(repeating: "Word ", count: 25) + "End sentence. "
        let partB = String(repeating: "More ", count: 25) + "Done."
        let pieces = ArticleAudioCore.storedPieces(partA + partB, maxChars: 160)
        XCTAssertEqual(pieces.count, 2)
        XCTAssertTrue(pieces[0].hasSuffix("End sentence."))
        XCTAssertTrue(pieces[1].hasPrefix("More"))
    }

    func testArticleIdForUrlNormalization() {
        let a = ArticleAudioCore.articleIdForUrl("https://EXAMPLE.COM:443/post/#section")
        let b = ArticleAudioCore.articleIdForUrl("https://example.com/post/")
        let c = ArticleAudioCore.articleIdForUrl("example.com/post")
        XCTAssertTrue(a.hasPrefix("r"))
        XCTAssertEqual(a.count, 17)
        XCTAssertEqual(a, b)
        XCTAssertEqual(b, c)
        XCTAssertEqual(ArticleAudioCore.articleIdForUrl("not a url"), "")
        XCTAssertEqual(ArticleAudioCore.articleIdForUrl("ftp://example.com/file"), "")
    }

    func testSpeechDurationAndObjectKey() {
        XCTAssertEqual(ArticleAudioCore.speechDurationMs("one two three four"), 1500)
        let artId = ArticleAudioCore.articleIdForUrl("https://example.com/post")
        let hash = ArticleAudioCore.speechHash("Hello world. Second sentence here!")
        XCTAssertEqual(
            ArticleAudioCore.speechObjectKey(userId: "u1", articleId: artId, voice: "EVE", hash: hash, index: 0),
            "speech/u1/\(artId)/eve/\(hash)/0.mp3"
        )
        XCTAssertEqual(ArticleAudioCore.speechObjectKey(userId: "u1", articleId: "bad", voice: "eve", hash: hash, index: 0), "")
    }
}
