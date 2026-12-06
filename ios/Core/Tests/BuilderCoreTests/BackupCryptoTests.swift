import Foundation
import XCTest
@testable import BuilderCore

final class BackupCryptoTests: XCTestCase {
    private func dataFromHex(_ hex: String) -> Data {
        var bytes: [UInt8] = []
        bytes.reserveCapacity(hex.count / 2)
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            let byte = UInt8(hex[index..<next], radix: 16)!
            bytes.append(byte)
            index = next
        }
        return Data(bytes)
    }

    private func hexFromData(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    func testCrossPlatformBLB1DeterministicVector() throws {
        let salt = dataFromHex("000102030405060708090a0b0c0d0e0f")
        let iv = dataFromHex("101112131415161718191a1b")
        let plain = Data("{\"items\":[{\"id\":\"t1\",\"text\":\"Cedar joint\"}]}".utf8)
        let expectedHex =
            "424c4231000102030405060708090a0b0c0d0e0f101112131415161718191a1b" +
            "4e3d4db7d2a32163a885532528748af6a9edc8d2f0569de88d8376cbf3895516" +
            "ab5c9b9b7622ee81b5c6540e1b27516ead7e420080eeb53aff0004cb"

        let encrypted = try BackupCrypto.encryptBackupDeterministic(
            plain,
            passphrase: "hunter2-secret",
            salt: salt,
            iv: iv
        )
        XCTAssertEqual(hexFromData(encrypted), expectedHex)

        let decrypted = try BackupCrypto.decryptBackup(encrypted, passphrase: "hunter2-secret")
        XCTAssertEqual(decrypted, plain)
    }

    func testRandomRoundTripAndErrors() throws {
        let plain = Data("{\"hello\":\"Æblegrød — café\"}".utf8)
        let encrypted = try BackupCrypto.encryptBackup(plain, passphrase: "passphrase-123")
        XCTAssertEqual(encrypted.prefix(4), Data("BLB1".utf8))

        let decrypted = try BackupCrypto.decryptBackup(encrypted, passphrase: "passphrase-123")
        XCTAssertEqual(decrypted, plain)

        XCTAssertThrowsError(try BackupCrypto.decryptBackup(encrypted, passphrase: "wrong-key")) { error in
            XCTAssertEqual(error as? BackupCryptoError, .wrongPassphrase)
        }

        XCTAssertThrowsError(try BackupCrypto.decryptBackup(Data("NOT_BLB1_DATA".utf8), passphrase: "passphrase-123")) { error in
            XCTAssertEqual(error as? BackupCryptoError, .invalidFormat)
        }

        XCTAssertThrowsError(try BackupCrypto.encryptBackup(plain, passphrase: "")) { error in
            XCTAssertEqual(error as? BackupCryptoError, .emptyPassphrase)
        }
    }
}
