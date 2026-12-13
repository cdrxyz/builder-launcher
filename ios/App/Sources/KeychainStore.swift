import Foundation
import OSLog
import Security

struct AccountSession: Codable, Equatable, Sendable {
    var email: String
    var token: String
    var refreshToken: String
    var apiBase: String
    var includeAi: Bool
    var authVersion: Int
    var vaultKey: String
    var hasRecoveryKey: Bool

    static let defaultApiBase = "https://builder.cdr.xyz"

    init(
        email: String = "",
        token: String = "",
        refreshToken: String = "",
        apiBase: String = AccountSession.defaultApiBase,
        includeAi: Bool = false,
        authVersion: Int = 1,
        vaultKey: String = "",
        hasRecoveryKey: Bool = false
    ) {
        self.email = email
        self.token = token
        self.refreshToken = refreshToken
        self.apiBase = apiBase.isEmpty ? AccountSession.defaultApiBase : apiBase
        self.includeAi = includeAi
        self.authVersion = authVersion
        self.vaultKey = vaultKey
        self.hasRecoveryKey = hasRecoveryKey
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        email = try c.decodeIfPresent(String.self, forKey: .email) ?? ""
        token = try c.decodeIfPresent(String.self, forKey: .token) ?? ""
        refreshToken = try c.decodeIfPresent(String.self, forKey: .refreshToken) ?? ""
        let rawBase = try c.decodeIfPresent(String.self, forKey: .apiBase) ?? AccountSession.defaultApiBase
        apiBase = rawBase.isEmpty ? AccountSession.defaultApiBase : rawBase
        includeAi = try c.decodeIfPresent(Bool.self, forKey: .includeAi) ?? false
        authVersion = try c.decodeIfPresent(Int.self, forKey: .authVersion) ?? 1
        vaultKey = try c.decodeIfPresent(String.self, forKey: .vaultKey) ?? ""
        hasRecoveryKey = try c.decodeIfPresent(Bool.self, forKey: .hasRecoveryKey) ?? false
    }

    var isSignedIn: Bool {
        !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var isVaultUnlocked: Bool {
        !vaultKey.isEmpty
    }
}

struct S3Credentials: Codable, Equatable, Sendable {
    var endpoint: String
    var bucket: String
    var accessKey: String
    var secretKey: String
    var encryptionKey: String

    init(
        endpoint: String = "",
        bucket: String = "",
        accessKey: String = "",
        secretKey: String = "",
        encryptionKey: String = ""
    ) {
        self.endpoint = endpoint
        self.bucket = bucket
        self.accessKey = accessKey
        self.secretKey = secretKey
        self.encryptionKey = encryptionKey
    }

    var isConfigured: Bool {
        !endpoint.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !bucket.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !accessKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !secretKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !encryptionKey.isEmpty
    }
}

struct LocalAiCredentials: Codable, Equatable, Sendable {
    var apiKey: String
    var oauthAccess: String
    var oauthRefresh: String
    var oauthAccount: String
    var oauthExpiresAtEpochMs: Int64

    init(
        apiKey: String = "",
        oauthAccess: String = "",
        oauthRefresh: String = "",
        oauthAccount: String = "",
        oauthExpiresAtEpochMs: Int64 = 0
    ) {
        self.apiKey = apiKey
        self.oauthAccess = oauthAccess
        self.oauthRefresh = oauthRefresh
        self.oauthAccount = oauthAccount
        self.oauthExpiresAtEpochMs = oauthExpiresAtEpochMs
    }

    var isEmpty: Bool {
        apiKey.isEmpty && oauthAccess.isEmpty && oauthRefresh.isEmpty
            && oauthAccount.isEmpty && oauthExpiresAtEpochMs <= 0
    }
}

enum KeychainStore {
    private static let logger = Logger(subsystem: "xyz.cdr.builderlauncher.ios", category: "Keychain")
    private static let service = "xyz.cdr.builderlauncher.ios"
    private static let sessionAccount = "account_session"
    private static let s3Account = "s3_credentials"
    private static let localAiAccount = "local_ai_credentials"

    static func loadSession() -> AccountSession? {
        guard let data = readData(account: sessionAccount) else { return nil }
        return try? JSONDecoder().decode(AccountSession.self, from: data)
    }

    @discardableResult
    static func saveSession(_ session: AccountSession) -> Bool {
        guard let data = try? JSONEncoder().encode(session) else { return false }
        return writeData(data, account: sessionAccount)
    }

    @discardableResult
    static func clearSession() -> Bool {
        deleteData(account: sessionAccount)
    }

    static func loadS3() -> S3Credentials {
        guard let data = readData(account: s3Account),
              let decoded = try? JSONDecoder().decode(S3Credentials.self, from: data)
        else {
            return S3Credentials()
        }
        return decoded
    }

    @discardableResult
    static func saveS3(_ creds: S3Credentials) -> Bool {
        guard let data = try? JSONEncoder().encode(creds) else { return false }
        return writeData(data, account: s3Account)
    }

    @discardableResult
    static func clearS3() -> Bool {
        deleteData(account: s3Account)
    }

    static func loadLocalAiCredentials() -> LocalAiCredentials {
        guard let data = readData(account: localAiAccount),
              let decoded = try? JSONDecoder().decode(LocalAiCredentials.self, from: data)
        else {
            return LocalAiCredentials()
        }
        return decoded
    }

    @discardableResult
    static func saveLocalAiCredentials(_ creds: LocalAiCredentials) -> Bool {
        if creds.isEmpty {
            return deleteData(account: localAiAccount)
        }
        guard let data = try? JSONEncoder().encode(creds) else { return false }
        return writeData(data, account: localAiAccount)
    }

    @discardableResult
    static func clearLocalAiCredentials() -> Bool {
        deleteData(account: localAiAccount)
    }

    private static func readData(account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess {
            return result as? Data
        }
        if status != errSecItemNotFound {
            logger.error("Keychain read failed for \(account, privacy: .public): OSStatus \(status)")
        }
        return nil
    }

    private static func writeData(_ data: Data, account: String) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let updateStatus = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if updateStatus == errSecSuccess {
            return true
        }
        if updateStatus == errSecItemNotFound {
            var addQuery = query
            addQuery[kSecValueData as String] = data
            addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
            if addStatus != errSecSuccess {
                logger.error("Keychain add failed for \(account, privacy: .public): OSStatus \(addStatus)")
                return false
            }
            return true
        }
        logger.error("Keychain update failed for \(account, privacy: .public): OSStatus \(updateStatus)")
        return false
    }

    private static func deleteData(account: String) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let status = SecItemDelete(query as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound {
            return true
        }
        logger.error("Keychain delete failed for \(account, privacy: .public): OSStatus \(status)")
        return false
    }
}
