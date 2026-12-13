import CommonCrypto
import CryptoKit
import Foundation
import Security

public enum VaultCryptoError: Error, Equatable, LocalizedError {
    case emptyPassword
    case invalidParameters
    case randomGenerationFailed
    case keyDerivationFailed
    case invalidFormat
    case encryptionFailed
    case wrongKey
    case invalidRecoveryKey

    public var errorDescription: String? {
        switch self {
        case .emptyPassword:
            return "Password is required."
        case .invalidParameters:
            return "Invalid encryption parameters."
        case .randomGenerationFailed:
            return "Could not generate random bytes."
        case .keyDerivationFailed:
            return "Key derivation failed."
        case .invalidFormat:
            return "Invalid encrypted payload format."
        case .encryptionFailed:
            return "Encryption failed."
        case .wrongKey:
            return "Wrong password or recovery key."
        case .invalidRecoveryKey:
            return "Invalid recovery key format."
        }
    }
}

/// Zero-knowledge private vault encryption (BLV1 / BLW1),
/// byte-compatible with website/public/web/vault-crypto.js, Android VaultCrypto.kt,
/// and Omarchy crypto.cpp.
public enum VaultCrypto {
    public static let kdfIterations: UInt32 = 210_000
    public static let wrapMagic = Data("BLW1".utf8)
    public static let vaultMagic = Data("BLV1".utf8)
    public static let authDomain = "builder-launcher:auth:v1"
    public static let kekDomain = "builder-launcher:kek:v1"
    public static let recoveryAuthDomain = "builder-launcher:recovery-auth:v1"
    public static let recoveryKekDomain = "builder-launcher:recovery-kek:v1"

    public static let saltLength = 16
    public static let keyLength = 32
    public static let ivLength = 12
    public static let tagLength = 16
    public static let recoveryBytesLength = 20

    private static let base32Alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")

    public struct DerivedPasswordKeys: Equatable, Sendable {
        public let masterKey: Data
        public let authKeyHex: String
        public let kek: Data
    }

    public struct DerivedRecoveryKeys: Equatable, Sendable {
        public let recoveryBytes: Data
        public let recoveryAuthKeyHex: String
        public let recoveryKek: Data
    }

    public struct RecoveryBundle: Equatable, Sendable {
        public let recoveryKey: String
        public let recoveryAuthKeyHex: String
        public let recoveryWrappedKey: String
    }

    public static func bytesToHex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    public static func hexToBytes(_ hex: String) throws -> Data {
        let clean = hex.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !clean.isEmpty, clean.count % 2 == 0 else {
            throw VaultCryptoError.invalidParameters
        }
        var out = Data()
        out.reserveCapacity(clean.count / 2)
        var idx = clean.startIndex
        while idx < clean.endIndex {
            let next = clean.index(idx, offsetBy: 2)
            guard let byte = UInt8(clean[idx..<next], radix: 16) else {
                throw VaultCryptoError.invalidParameters
            }
            out.append(byte)
            idx = next
        }
        return out
    }

    public static func randomSaltHex() throws -> String {
        bytesToHex(try randomBytes(count: saltLength))
    }

    public static func randomVaultKey() throws -> Data {
        try randomBytes(count: keyLength)
    }

    public static func randomRecoveryBytes() throws -> Data {
        try randomBytes(count: recoveryBytesLength)
    }

    public static func formatRecoveryKey(_ bytes: Data) throws -> String {
        guard bytes.count == recoveryBytesLength else {
            throw VaultCryptoError.invalidRecoveryKey
        }
        var bits = 0
        var value: UInt32 = 0
        var chars: [Character] = []
        chars.reserveCapacity(32)
        for byte in bytes {
            value = (value << 8) | UInt32(byte)
            bits += 8
            while bits >= 5 {
                bits -= 5
                chars.append(base32Alphabet[Int((value >> bits) & 31)])
            }
        }
        var groups: [String] = []
        groups.reserveCapacity(8)
        for start in stride(from: 0, to: chars.count, by: 4) {
            groups.append(String(chars[start..<min(start + 4, chars.count)]))
        }
        return groups.joined(separator: "-")
    }

    public static func parseRecoveryKey(_ input: String) throws -> Data {
        let clean = input.uppercased().filter { !$0.isWhitespace && $0 != "-" }
        guard clean.count == 32 else {
            throw VaultCryptoError.invalidRecoveryKey
        }
        var bits = 0
        var value: UInt32 = 0
        var out = Data()
        out.reserveCapacity(recoveryBytesLength)
        for ch in clean {
            guard let idx = base32Alphabet.firstIndex(of: ch) else {
                throw VaultCryptoError.invalidRecoveryKey
            }
            value = (value << 5) | UInt32(idx)
            bits += 5
            if bits >= 8 {
                bits -= 8
                out.append(UInt8((value >> bits) & 0xff))
            }
        }
        guard out.count == recoveryBytesLength else {
            throw VaultCryptoError.invalidRecoveryKey
        }
        return out
    }

    public static func derivePasswordKeys(
        password: String,
        saltHex: String,
        iterations: UInt32 = kdfIterations
    ) throws -> DerivedPasswordKeys {
        guard !password.isEmpty else {
            throw VaultCryptoError.emptyPassword
        }
        let salt = try hexToBytes(saltHex)
        guard salt.count == saltLength, iterations > 0 else {
            throw VaultCryptoError.invalidParameters
        }
        let masterKey = try pbkdf2Sha256(password: password, salt: salt, iterations: iterations, length: keyLength)
        let authKey = hmacSha256(key: masterKey, domain: authDomain)
        let kek = hmacSha256(key: masterKey, domain: kekDomain)
        return DerivedPasswordKeys(
            masterKey: masterKey,
            authKeyHex: bytesToHex(authKey),
            kek: kek
        )
    }

    public static func deriveRecoveryKeys(recoveryKey: String) throws -> DerivedRecoveryKeys {
        let raw = try parseRecoveryKey(recoveryKey)
        let auth = hmacSha256(key: raw, domain: recoveryAuthDomain)
        let kek = hmacSha256(key: raw, domain: recoveryKekDomain)
        return DerivedRecoveryKeys(
            recoveryBytes: raw,
            recoveryAuthKeyHex: bytesToHex(auth),
            recoveryKek: kek
        )
    }

    public static func wrapVaultKey(
        _ vaultKey: Data,
        wrappingKey: Data,
        iv: Data? = nil
    ) throws -> String {
        guard vaultKey.count == keyLength else {
            throw VaultCryptoError.invalidParameters
        }
        return try aesGcmSeal(magic: wrapMagic, plain: vaultKey, key: wrappingKey, iv: iv)
    }

    public static func unwrapVaultKey(_ wrappedB64: String, wrappingKey: Data) throws -> Data {
        let plain = try aesGcmOpen(magic: wrapMagic, encodedB64: wrappedB64, key: wrappingKey)
        guard plain.count == keyLength else {
            throw VaultCryptoError.invalidFormat
        }
        return plain
    }

    public static func encryptVaultText(
        _ plainText: String,
        vaultKey: Data,
        iv: Data? = nil
    ) throws -> String {
        try aesGcmSeal(magic: vaultMagic, plain: Data(plainText.utf8), key: vaultKey, iv: iv)
    }

    public static func decryptVaultText(_ ciphertextB64: String, vaultKey: Data) throws -> String {
        let plain = try aesGcmOpen(magic: vaultMagic, encodedB64: ciphertextB64, key: vaultKey)
        guard let str = String(data: plain, encoding: .utf8) else {
            throw VaultCryptoError.invalidFormat
        }
        return str
    }

    public static func generateRecoveryBundle(
        vaultKey: Data,
        recoveryBytes: Data? = nil,
        iv: Data? = nil
    ) throws -> RecoveryBundle {
        let raw = try recoveryBytes ?? randomRecoveryBytes()
        let keyText = try formatRecoveryKey(raw)
        let derived = try deriveRecoveryKeys(recoveryKey: keyText)
        let wrapped = try wrapVaultKey(vaultKey, wrappingKey: derived.recoveryKek, iv: iv)
        return RecoveryBundle(
            recoveryKey: keyText,
            recoveryAuthKeyHex: derived.recoveryAuthKeyHex,
            recoveryWrappedKey: wrapped
        )
    }

    private static func hmacSha256(key: Data, domain: String) -> Data {
        let symKey = SymmetricKey(data: key)
        let code = HMAC<SHA256>.authenticationCode(for: Data(domain.utf8), using: symKey)
        return Data(code)
    }

    private static func pbkdf2Sha256(
        password: String,
        salt: Data,
        iterations: UInt32,
        length: Int
    ) throws -> Data {
        let passBytes = Array(password.utf8).map { Int8(bitPattern: $0) }
        let saltBytes = [UInt8](salt)
        var derived = [UInt8](repeating: 0, count: length)
        let status: Int32 = passBytes.withUnsafeBufferPointer { passPtr in
            saltBytes.withUnsafeBufferPointer { saltPtr in
                derived.withUnsafeMutableBufferPointer { keyPtr in
                    CCKeyDerivationPBKDF(
                        CCPBKDFAlgorithm(kCCPBKDF2),
                        passPtr.baseAddress,
                        passBytes.count,
                        saltPtr.baseAddress,
                        saltBytes.count,
                        CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                        iterations,
                        keyPtr.baseAddress,
                        length
                    )
                }
            }
        }
        guard status == Int32(kCCSuccess) else {
            throw VaultCryptoError.keyDerivationFailed
        }
        return Data(derived)
    }

    private static func aesGcmSeal(
        magic: Data,
        plain: Data,
        key: Data,
        iv: Data?
    ) throws -> String {
        guard key.count == keyLength else {
            throw VaultCryptoError.invalidParameters
        }
        let ivBytes = try iv ?? randomBytes(count: ivLength)
        guard ivBytes.count == ivLength else {
            throw VaultCryptoError.invalidParameters
        }
        let nonce: AES.GCM.Nonce
        do {
            nonce = try AES.GCM.Nonce(data: ivBytes)
        } catch {
            throw VaultCryptoError.invalidParameters
        }
        let sealed: AES.GCM.SealedBox
        do {
            sealed = try AES.GCM.seal(plain, using: SymmetricKey(data: key), nonce: nonce)
        } catch {
            throw VaultCryptoError.encryptionFailed
        }
        var out = Data()
        out.reserveCapacity(magic.count + ivLength + sealed.ciphertext.count + tagLength)
        out.append(magic)
        out.append(ivBytes)
        out.append(sealed.ciphertext)
        out.append(sealed.tag)
        return out.base64EncodedString()
    }

    private static func aesGcmOpen(
        magic: Data,
        encodedB64: String,
        key: Data
    ) throws -> Data {
        guard key.count == keyLength else {
            throw VaultCryptoError.invalidParameters
        }
        guard let blob = Data(base64Encoded: encodedB64.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw VaultCryptoError.invalidFormat
        }
        let minLen = magic.count + ivLength + tagLength
        guard blob.count >= minLen, blob.prefix(magic.count) == magic else {
            throw VaultCryptoError.invalidFormat
        }
        let ivStart = magic.count
        let ctStart = ivStart + ivLength
        let tagStart = blob.count - tagLength
        let iv = blob.subdata(in: ivStart..<ctStart)
        let ct = blob.subdata(in: ctStart..<tagStart)
        let tag = blob.subdata(in: tagStart..<blob.count)
        let box: AES.GCM.SealedBox
        do {
            let nonce = try AES.GCM.Nonce(data: iv)
            box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ct, tag: tag)
        } catch {
            throw VaultCryptoError.invalidFormat
        }
        do {
            return try AES.GCM.open(box, using: SymmetricKey(data: key))
        } catch {
            throw VaultCryptoError.wrongKey
        }
    }

    private static func randomBytes(count: Int) throws -> Data {
        var bytes = [UInt8](repeating: 0, count: count)
        let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        guard status == errSecSuccess else {
            throw VaultCryptoError.randomGenerationFailed
        }
        return Data(bytes)
    }
}
