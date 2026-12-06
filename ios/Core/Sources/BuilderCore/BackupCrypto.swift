import CommonCrypto
import CryptoKit
import Foundation
import Security

public enum BackupCryptoError: Error, Equatable, LocalizedError {
    case emptyPassphrase
    case invalidParameters
    case randomGenerationFailed
    case keyDerivationFailed
    case invalidFormat
    case encryptionFailed
    case wrongPassphrase

    public var errorDescription: String? {
        switch self {
        case .emptyPassphrase:
            return "Encryption key is required."
        case .invalidParameters:
            return "Invalid encryption parameters."
        case .randomGenerationFailed:
            return "Could not generate random bytes."
        case .keyDerivationFailed:
            return "Key derivation failed."
        case .invalidFormat:
            return "Not an encrypted Builder Launcher backup."
        case .encryptionFailed:
            return "Encryption failed."
        case .wrongPassphrase:
            return "Wrong encryption key."
        }
    }
}

/// BLB1 AES-256-GCM + PBKDF2-HMAC-SHA256 (120,000 iterations) encrypted vault format,
/// byte-for-byte compatible with `website/public/web/crypto.js`, `omarchy/src/crypto.cpp`,
/// and Android `BackupCrypto.kt`.
public enum BackupCrypto {
    public static let magic = Data("BLB1".utf8)
    public static let saltLength = 16
    public static let ivLength = 12
    public static let tagLength = 16
    public static let keyLength = 32
    public static let pbkdf2Iterations: UInt32 = 120_000

    public static func encryptBackup(_ plain: Data, passphrase: String) throws -> Data {
        guard !passphrase.isEmpty else {
            throw BackupCryptoError.emptyPassphrase
        }
        let salt = try randomBytes(count: saltLength)
        let iv = try randomBytes(count: ivLength)
        return try encryptBackupDeterministic(plain, passphrase: passphrase, salt: salt, iv: iv)
    }

    public static func encryptBackupDeterministic(
        _ plain: Data,
        passphrase: String,
        salt: Data,
        iv: Data
    ) throws -> Data {
        guard !passphrase.isEmpty else {
            throw BackupCryptoError.emptyPassphrase
        }
        guard salt.count == saltLength, iv.count == ivLength else {
            throw BackupCryptoError.invalidParameters
        }

        let key = try deriveKey(passphrase: passphrase, salt: salt)
        let nonce: AES.GCM.Nonce
        do {
            nonce = try AES.GCM.Nonce(data: iv)
        } catch {
            throw BackupCryptoError.invalidParameters
        }

        let sealed: AES.GCM.SealedBox
        do {
            sealed = try AES.GCM.seal(plain, using: key, nonce: nonce)
        } catch {
            throw BackupCryptoError.encryptionFailed
        }

        var out = Data()
        out.reserveCapacity(magic.count + saltLength + ivLength + sealed.ciphertext.count + tagLength)
        out.append(magic)
        out.append(salt)
        out.append(iv)
        out.append(sealed.ciphertext)
        out.append(sealed.tag)
        return out
    }

    public static func decryptBackup(_ blob: Data, passphrase: String) throws -> Data {
        guard !passphrase.isEmpty else {
            throw BackupCryptoError.emptyPassphrase
        }
        let bytes = Data(blob)
        let minLength = magic.count + saltLength + ivLength + tagLength
        guard bytes.count >= minLength, bytes.prefix(magic.count) == magic else {
            throw BackupCryptoError.invalidFormat
        }

        let saltStart = magic.count
        let ivStart = saltStart + saltLength
        let ctStart = ivStart + ivLength
        let tagStart = bytes.count - tagLength

        let salt = bytes.subdata(in: saltStart..<ivStart)
        let iv = bytes.subdata(in: ivStart..<ctStart)
        let ciphertext = bytes.subdata(in: ctStart..<tagStart)
        let tag = bytes.subdata(in: tagStart..<bytes.count)

        let key = try deriveKey(passphrase: passphrase, salt: salt)
        let nonce: AES.GCM.Nonce
        let box: AES.GCM.SealedBox
        do {
            nonce = try AES.GCM.Nonce(data: iv)
            box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
        } catch {
            throw BackupCryptoError.invalidFormat
        }

        do {
            return try AES.GCM.open(box, using: key)
        } catch {
            throw BackupCryptoError.wrongPassphrase
        }
    }

    private static func deriveKey(passphrase: String, salt: Data) throws -> SymmetricKey {
        let passBytes = Array(passphrase.utf8).map { Int8(bitPattern: $0) }
        let saltBytes = [UInt8](salt)
        var derived = [UInt8](repeating: 0, count: keyLength)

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
                        pbkdf2Iterations,
                        keyPtr.baseAddress,
                        keyLength
                    )
                }
            }
        }

        guard status == Int32(kCCSuccess) else {
            throw BackupCryptoError.keyDerivationFailed
        }
        return SymmetricKey(data: derived)
    }

    private static func randomBytes(count: Int) throws -> Data {
        var bytes = [UInt8](repeating: 0, count: count)
        let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        guard status == errSecSuccess else {
            throw BackupCryptoError.randomGenerationFailed
        }
        return Data(bytes)
    }
}
