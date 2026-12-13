import BuilderCore
import Foundation
import XCTest

final class VaultCryptoTests: XCTestCase {
    func testMatchesCanonicalCrossPlatformVector() throws {
        let derived = try VaultCrypto.derivePasswordKeys(
            password: "correct horse battery staple",
            saltHex: "000102030405060708090a0b0c0d0e0f",
            iterations: 1000
        )
        XCTAssertEqual(
            VaultCrypto.bytesToHex(derived.masterKey),
            "a69b179e3add3c1e0aaf227a0eb3aa2aa8645ab86fecf6ca00c17512697c719e"
        )
        XCTAssertEqual(
            derived.authKeyHex,
            "ac5df2f8fa13ac23f0415b91e5d4b092bcb01efdc12d2ff21358672fa6852d47"
        )
        XCTAssertEqual(
            VaultCrypto.bytesToHex(derived.kek),
            "3e66ca75b56a8ec6dbc858ba2f8481e9775dfa6ba9c448a75047797597ae6e7c"
        )

        let vaultKey = try VaultCrypto.hexToBytes("101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f")
        let wrapIv = try VaultCrypto.hexToBytes("a0a1a2a3a4a5a6a7a8a9aaab")
        let wrapped = try VaultCrypto.wrapVaultKey(vaultKey, wrappingKey: derived.kek, iv: wrapIv)
        XCTAssertEqual(
            wrapped,
            "QkxXMaChoqOkpaanqKmqq5ejdIPz7To77noKVjp/3mzclP3veo0A1DdhBS7RWCouaE2UDJDe90iogIHQJQ+XTg=="
        )
        XCTAssertEqual(try VaultCrypto.unwrapVaultKey(wrapped, wrappingKey: derived.kek), vaultKey)

        let vaultIv = try VaultCrypto.hexToBytes("b0b1b2b3b4b5b6b7b8b9babb")
        let plaintext = #"{"items":[{"id":"t1","text":"buy milk"}]}"#
        let ciphertext = try VaultCrypto.encryptVaultText(plaintext, vaultKey: vaultKey, iv: vaultIv)
        XCTAssertEqual(
            ciphertext,
            "QkxWMbCxsrO0tba3uLm6u1EFkz8YUj3S1EZH4CONfvlUjIGEZBZY4ENsjsB1FdJoGnB86xLQdyc0TiBmO+PdEFk8e/HxumkMxg=="
        )
        XCTAssertEqual(try VaultCrypto.decryptVaultText(ciphertext, vaultKey: vaultKey), plaintext)

        let recBytes = try VaultCrypto.hexToBytes("0102030405060708090a0b0c0d0e0f1011121314")
        let recIv = try VaultCrypto.hexToBytes("c0c1c2c3c4c5c6c7c8c9cacb")
        let bundle = try VaultCrypto.generateRecoveryBundle(vaultKey: vaultKey, recoveryBytes: recBytes, iv: recIv)
        XCTAssertEqual(bundle.recoveryKey, "AEBA-GBAF-AYDQ-QCIK-BMGA-2DQP-CAIR-EEYU")
        XCTAssertEqual(
            bundle.recoveryAuthKeyHex,
            "9ce602eb29ff93bdbd9ec7da6e6c24d4404fa3c4c8e3ce53db7bd2eca6be1bc7"
        )
        XCTAssertEqual(
            bundle.recoveryWrappedKey,
            "QkxXMcDBwsPExcbHyMnKy+yzSjnJ59ZbNbVgys7rp//q6WPJLvK1xVSOH3lCpOImThsTJUJaVe/k+k8IZh+8nw=="
        )

        let parsed = try VaultCrypto.deriveRecoveryKeys(
            recoveryKey: bundle.recoveryKey.lowercased().replacingOccurrences(of: "-", with: " ")
        )
        XCTAssertEqual(parsed.recoveryAuthKeyHex, bundle.recoveryAuthKeyHex)
        XCTAssertEqual(try VaultCrypto.unwrapVaultKey(bundle.recoveryWrappedKey, wrappingKey: parsed.recoveryKek), vaultKey)
    }
}
