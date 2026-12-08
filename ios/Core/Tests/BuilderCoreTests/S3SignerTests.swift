import Foundation
import XCTest
@testable import BuilderCore

final class S3SignerTests: XCTestCase {
    func testRegionObjectUrlAndReadiness() {
        XCTAssertEqual(S3Signer.regionFor("https://abc.r2.cloudflarestorage.com"), "auto")
        XCTAssertEqual(S3Signer.regionFor("https://s3.us-west-2.amazonaws.com"), "us-west-2")
        XCTAssertEqual(S3Signer.regionFor("https://s3.amazonaws.com"), "us-east-1")
        XCTAssertEqual(S3Signer.regionFor("https://minio.local:9000"), "us-east-1")

        XCTAssertEqual(
            S3Signer.objectUrl(endpoint: "https://abc.r2.cloudflarestorage.com/", bucket: "my-bucket"),
            "https://abc.r2.cloudflarestorage.com/my-bucket/builder-launcher/backup.enc"
        )

        XCTAssertTrue(S3Signer.credentialsReady(endpoint: "https://x", bucket: "b", accessKey: "a", secretKey: "s"))
        XCTAssertFalse(S3Signer.credentialsReady(endpoint: "ftp://x", bucket: "b", accessKey: "a", secretKey: "s"))
        XCTAssertFalse(S3Signer.credentialsReady(endpoint: "https://x", bucket: "b", accessKey: "a", secretKey: ""))
        XCTAssertFalse(S3Signer.ready(endpoint: "https://x", bucket: "b", accessKey: "a", secretKey: "s", encryptionKey: ""))
        XCTAssertTrue(S3Signer.ready(endpoint: "https://x", bucket: "b", accessKey: "a", secretKey: "s", encryptionKey: "pass"))

        XCTAssertEqual(S3Signer.uriEncode("a b/c~d", encodeSlash: true), "a%20b%2Fc~d")
        XCTAssertEqual(S3Signer.uriEncode("a b/c~d", encodeSlash: false), "a%20b/c~d")
        XCTAssertEqual(S3Signer.amzDateUtc(Date(timeIntervalSince1970: 1_369_353_600)), "20130524T000000Z")
    }

    func testSigV4DeterministicVector() {
        let headers = S3Signer.sign(
            method: "PUT",
            url: "https://s3.us-east-1.amazonaws.com/bucket/builder-launcher/backup.enc",
            accessKey: "AKIAIOSFODNN7EXAMPLE",
            secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            region: "us-east-1",
            payload: Data("hello".utf8),
            amzDate: "20130524T000000Z",
            extraHeaders: ["content-type": "application/octet-stream"]
        )

        XCTAssertEqual(
            headers["x-amz-content-sha256"],
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        )
        XCTAssertEqual(headers["x-amz-date"], "20130524T000000Z")
        XCTAssertEqual(headers["host"], "s3.us-east-1.amazonaws.com")
        XCTAssertEqual(
            headers["authorization"],
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=390950e95ad999850a2094e921324f8ec47003837ddc1c932c74f60ae74bf60e"
        )
    }
}
