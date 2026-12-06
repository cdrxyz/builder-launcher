import Foundation
import Security

struct AccountSession: Codable, Equatable, Sendable {
    var email: String
    var token: String
    var refreshToken: String
    var apiBase: String
    var includeAi: Bool

    static let defaultApiBase = "https://builder.cdr.xyz"

    init(
        email: String = "",
        token: String = "",
        refreshToken: String = "",
        apiBase: String = AccountSession.defaultApiBase,
        includeAi: Bool = false
    ) {
        self.email = email
        self.token = token
        self.refreshToken = refreshToken
        self.apiBase = apiBase.isEmpty ? AccountSession.defaultApiBase : apiBase
        self.includeAi = includeAi
    }

    var isSignedIn: Bool {
        !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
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

enum KeychainStore {
    private static let service = "xyz.cdr.builderlauncher.ios"
    private static let sessionAccount = "account_session"
    private static let s3Account = "s3_credentials"

    static func loadSession() -> AccountSession? {
        guard let data = readData(account: sessionAccount) else { return nil }
        return try? JSONDecoder().decode(AccountSession.self, from: data)
    }

    static func saveSession(_ session: AccountSession) {
        guard let data = try? JSONEncoder().encode(session) else { return }
        writeData(data, account: sessionAccount)
    }

    static func clearSession() {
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

    static func saveS3(_ creds: S3Credentials) {
        guard let data = try? JSONEncoder().encode(creds) else { return }
        writeData(data, account: s3Account)
    }

    static func clearS3() {
        deleteData(account: s3Account)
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
        guard status == errSecSuccess else { return nil }
        return result as? Data
    }

    private static func writeData(_ data: Data, account: String) {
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
        if updateStatus == errSecItemNotFound {
            var addQuery = query
            addQuery[kSecValueData as String] = data
            addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            _ = SecItemAdd(addQuery as CFDictionary, nil)
        }
    }

    private static func deleteData(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        _ = SecItemDelete(query as CFDictionary)
    }
}
