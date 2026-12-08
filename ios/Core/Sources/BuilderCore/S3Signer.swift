import CryptoKit
import Foundation

/// Direct path-style AWS Signature Version 4 signer for S3-compatible object storage
/// (Cloudflare R2, AWS S3, MinIO, Backblaze B2), matching Android `S3Signer.kt` and Web `s3.js`.
public enum S3Signer {
    public static let objectKey = "builder-launcher/backup.enc"

    private static let unreservedBytes: Set<UInt8> = Set(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~".utf8
    )

    private static let hexUpper: [Character] = Array("0123456789ABCDEF")

    private final class AmzDateFormatterBox: @unchecked Sendable {
        private let lock = NSLock()
        private let formatter: DateFormatter

        init() {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.timeZone = TimeZone(secondsFromGMT: 0)
            f.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
            self.formatter = f
        }

        func format(_ date: Date) -> String {
            lock.lock()
            defer { lock.unlock() }
            return formatter.string(from: date)
        }
    }

    private static let amzDateFormatter = AmzDateFormatterBox()

    public static func regionFor(_ endpoint: String) -> String {
        let host = hostOf(endpoint)
        if host.hasSuffix("r2.cloudflarestorage.com") { return "auto" }
        if host == "s3.amazonaws.com" || host == "s3.dualstack.amazonaws.com" { return "us-east-1" }
        if host.hasPrefix("s3.") {
            let parts = host.split(separator: ".")
            if parts.count >= 2 && !parts[1].isEmpty {
                return String(parts[1])
            }
        }
        return "us-east-1"
    }

    public static func objectUrl(endpoint: String, bucket: String, key: String = objectKey) -> String {
        var base = endpoint.trimmingCharacters(in: .whitespacesAndNewlines)
        while base.hasSuffix("/") { base.removeLast() }
        var cleanBucket = bucket.trimmingCharacters(in: .whitespacesAndNewlines)
        while cleanBucket.hasPrefix("/") { cleanBucket.removeFirst() }
        while cleanBucket.hasSuffix("/") { cleanBucket.removeLast() }
        var cleanKey = key
        while cleanKey.hasPrefix("/") { cleanKey.removeFirst() }
        return "\(base)/\(cleanBucket)/\(cleanKey)"
    }

    public static func credentialsReady(
        endpoint: String,
        bucket: String,
        accessKey: String,
        secretKey: String
    ) -> Bool {
        let ep = endpoint.trimmingCharacters(in: .whitespacesAndNewlines)
        let b = bucket.trimmingCharacters(in: .whitespacesAndNewlines)
        let ak = accessKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let sk = secretKey.trimmingCharacters(in: .whitespacesAndNewlines)
        return !ep.isEmpty && !b.isEmpty && !ak.isEmpty && !sk.isEmpty
            && (ep.hasPrefix("https://") || ep.hasPrefix("http://"))
    }

    public static func ready(
        endpoint: String,
        bucket: String,
        accessKey: String,
        secretKey: String,
        encryptionKey: String
    ) -> Bool {
        credentialsReady(endpoint: endpoint, bucket: bucket, accessKey: accessKey, secretKey: secretKey)
            && !encryptionKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    public static func amzDateUtc(_ date: Date = Date()) -> String {
        amzDateFormatter.format(date)
    }

    public static func sign(
        method: String,
        url: String,
        accessKey: String,
        secretKey: String,
        region: String,
        payload: Data,
        amzDate: String,
        extraHeaders: [String: String] = [:]
    ) -> [String: String] {
        let host = hostOf(url)
        let uri = pathOf(url)
        let payloadHash = sha256Hex(payload)

        var headers: [String: String] = [
            "host": host,
            "x-amz-content-sha256": payloadHash,
            "x-amz-date": amzDate,
        ]
        for (k, v) in extraHeaders {
            headers[k.lowercased()] = v
        }

        let signedNames = headers.keys.sorted()
        let canonicalHeaders = signedNames.map { name in
            let val = (headers[name] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return "\(name):\(val)\n"
        }.joined()
        let signedHeaderList = signedNames.joined(separator: ";")

        let canonical = [
            method.uppercased(),
            uri,
            "",
            canonicalHeaders,
            signedHeaderList,
            payloadHash,
        ].joined(separator: "\n")

        let dateStamp = String(amzDate.prefix(8))
        let scope = "\(dateStamp)/\(region)/s3/aws4_request"
        let canonicalHash = sha256Hex(Data(canonical.utf8))
        let stringToSign = "AWS4-HMAC-SHA256\n\(amzDate)\n\(scope)\n\(canonicalHash)"

        let key = signingKey(secret: secretKey, dateStamp: dateStamp, region: region)
        let signature = hmacHex(key: key, data: stringToSign)
        let authorization =
            "AWS4-HMAC-SHA256 Credential=\(accessKey)/\(scope), SignedHeaders=\(signedHeaderList), Signature=\(signature)"

        headers["authorization"] = authorization
        return headers
    }

    public static func uriEncode(_ input: String, encodeSlash: Bool) -> String {
        let slashByte: UInt8 = 0x2F
        var out = ""
        out.reserveCapacity(input.utf8.count)
        for byte in input.utf8 {
            if unreservedBytes.contains(byte) || (byte == slashByte && !encodeSlash) {
                out.append(Character(UnicodeScalar(byte)))
            } else {
                out.append("%")
                out.append(hexUpper[Int(byte >> 4)])
                out.append(hexUpper[Int(byte & 0x0F)])
            }
        }
        return out
    }

    public static func sha256Hex(_ data: Data) -> String {
        let digest = SHA256.hash(data: data)
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private static func signingKey(secret: String, dateStamp: String, region: String) -> Data {
        let kDate = hmac(key: Data("AWS4\(secret)".utf8), data: dateStamp)
        let kRegion = hmac(key: kDate, data: region)
        let kService = hmac(key: kRegion, data: "s3")
        return hmac(key: kService, data: "aws4_request")
    }

    private static func hmac(key: Data, data: String) -> Data {
        let symKey = SymmetricKey(data: key)
        let mac = HMAC<SHA256>.authenticationCode(for: Data(data.utf8), using: symKey)
        return Data(mac)
    }

    private static func hmacHex(key: Data, data: String) -> String {
        hmac(key: key, data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func hostOf(_ url: String) -> String {
        let noScheme: Substring
        if let range = url.range(of: "://") {
            noScheme = url[range.upperBound...]
        } else {
            noScheme = url[...]
        }
        let beforeSlash = noScheme.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
        let beforeQuery = beforeSlash.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
        return String(beforeQuery).lowercased()
    }

    private static func pathOf(_ url: String) -> String {
        let noScheme: Substring
        if let range = url.range(of: "://") {
            noScheme = url[range.upperBound...]
        } else {
            noScheme = url[...]
        }
        guard let slashIdx = noScheme.firstIndex(of: "/") else {
            return "/"
        }
        let afterSlash = noScheme[noScheme.index(after: slashIdx)...]
        let beforeQuery = afterSlash.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
        if beforeQuery.isEmpty {
            return "/"
        }
        let encoded = beforeQuery
            .split(separator: "/", omittingEmptySubsequences: false)
            .map { uriEncode(String($0), encodeSlash: true) }
            .joined(separator: "/")
        return "/\(encoded)"
    }
}
