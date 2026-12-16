import BuilderCore
import Foundation
import Network
import SwiftUI
import UserNotifications

final class ForegroundNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    static let shared = ForegroundNotificationDelegate()

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }
}

@MainActor
final class AppStore: ObservableObject {
    @Published var doc: JsonValue = VaultMerge.emptyDoc()
    @Published var session: AccountSession?
    @Published var s3: S3Credentials = S3Credentials()
    @Published var route: Route = .home
    @Published var routeHistory: [Route] = []
    @Published var commandInput: String = ""
    @Published var statusBanner: String = ""
    @Published var isOffline: Bool = false
    @Published var isSyncing: Bool = false
    @Published var lastSyncedAt: Date?
    @Published var autoSyncEnabled: Bool = true
    @Published var isDirty: Bool = false

    // Transient UI data
    @Published var videoSearchHits: [VideoSearchHit] = []
    @Published var isSearchingVideos: Bool = false
    @Published var channelFeedVideos: [YouTubeChannelVideo] = []
    @Published var isRefreshingChannels: Bool = false

    @Published var podcastSearchHits: [PodcastSearchHit] = []
    @Published var isSearchingPodcasts: Bool = false
    @Published var episodesByFeed: [String: [PodcastEpisodeItem]] = [:]
    @Published var loadingFeedUrl: String = ""

    @Published var weatherSnapshot: WeatherSnapshot?
    @Published var weatherSearchHits: [WeatherCity] = []
    @Published var isLoadingWeather: Bool = false

    @Published var stockCharts: [String: StockChartData] = [:]
    @Published var stockSearchHits: [StockSearchHit] = []
    @Published var selectedStockRange: String = "1d"
    @Published var isLoadingStocks: Bool = false

    @Published var activeChatId: String = ""
    @Published var isAskingAI: Bool = false
    @Published var hermesProbeResult: HermesProbeResult?
    @Published var isProbingHermes: Bool = false

    @Published var timers: [CountdownTimerItem] = []

    // Multiple task lists & collaborative sharing
    @Published var activeTaskListId: String = ""
    @Published var pendingInvites: [PendingShareInvite] = []
    @Published var sharedResources: [SharedResourceItem] = []
    @Published var shareStatusMessage: String = ""
    @Published var isSharingBusy: Bool = false
    @Published var recoveryKeyBanner: String = ""
    @Published var showRecoveryReminder: Bool = false
    private var vaultRevision: Int = 0

    private var dirtyShareIds: Set<String> = []
    private var pendingShareDeletes: [String: Set<String>] = [:]
    private var sharePushTask: Task<Void, Never>?

    let api: ApiClient = ApiClient()
    let media: MediaManager = MediaManager()

    private let pathMonitor = NWPathMonitor()
    private let monitorQueue = DispatchQueue(label: "xyz.cdr.builderlauncher.network")
    private let vaultIoQueue = DispatchQueue(label: "xyz.cdr.builderlauncher.vaultio", qos: .utility)
    private var syncDebounceTask: Task<Void, Never>?
    private var saveDebounceTask: Task<Void, Never>?
    private var bannerTask: Task<Void, Never>?
    private var editGeneration: UInt64 = 0
    private var pendingResync: Bool = false
    private let timersDefaultsKey = "builder_countdown_timers_v1"
    private let autoSyncDefaultsKey = "builder_auto_sync_v1"

    init() {
        UNUserNotificationCenter.current().delegate = ForegroundNotificationDelegate.shared
        self.session = KeychainStore.loadSession()
        self.s3 = KeychainStore.loadS3()
        if UserDefaults.standard.object(forKey: autoSyncDefaultsKey) != nil {
            self.autoSyncEnabled = UserDefaults.standard.bool(forKey: autoSyncDefaultsKey)
        }

        api.session = session
        api.onSessionUpdated = { [weak self] next in
            self?.session = next
            KeychainStore.saveSession(next)
        }
        api.onSessionExpired = { [weak self] in
            self?.showBanner("Session expired. Sign in again in Settings.")
        }

        media.apiClient = api
        media.onVideoProgress = { [weak self] videoId, posMs, durMs in
            self?.recordVideoProgress(videoId: videoId, positionMs: posMs, durationMs: durMs)
        }
        media.onArticleProgress = { [weak self] articleId, posMs, durMs, voice in
            self?.recordArticleProgress(articleId: articleId, positionMs: posMs, durationMs: durMs, voice: voice)
        }
        media.onPodcastProgress = { [weak self] episodeId, posMs, durMs in
            self?.recordPodcastProgress(episodeId: episodeId, positionMs: posMs, durationMs: durMs)
        }
        media.onRestoreVideoUI = { [weak self] videoId in
            self?.navigate(to: .videoDetail(videoId))
        }

        loadLocalVault()
        loadTimers()
        startNetworkMonitor()

        if session?.isSignedIn == true {
            Task { [weak self] in
                await self?.pullVault(quiet: true)
            }
        }
        Task { [weak self] in
            await self?.loadWeatherIfConfigured()
        }
    }

    // MARK: - Theme & Settings Accessors

    var settingsDict: [String: JsonValue] {
        doc["settings"]?.objectValue ?? [:]
    }

    var theme: BuilderTheme {
        let uiTheme = settingsDict["uiTheme"]?.stringValue ?? settingsDict["theme"]?.stringValue
        let uiTone = settingsDict["uiTone"]?.stringValue ?? settingsDict["tone"]?.stringValue
        let accentHex = settingsDict["accentHex"]?.stringValue
        let legacyFont = settingsDict["font"]?.stringValue
        return BuilderTheme.resolved(
            uiTheme: uiTheme,
            uiTone: uiTone,
            accentHex: accentHex,
            legacyFontStyle: legacyFont
        )
    }

    func selectUiTheme(_ next: BuilderUiTheme) {
        let tone = next.defaultTone
        let accent = next.defaultAccentHex(tone: tone)
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var settings = root["settings"]?.objectValue ?? [:]
            settings["uiTheme"] = .string(next.rawValue)
            settings["uiTone"] = .string(tone.rawValue)
            settings["accentHex"] = .string(accent)
            settings["tone"] = .string(tone.rawValue.lowercased())
            root["settings"] = .object(settings)
            return VaultMerge.touchExported(.object(root), nowMs: VaultMerge.currentEpochMs())
        }
    }

    func selectUiTone(_ next: BuilderUiTone) {
        let currentTheme = theme.uiTheme
        let accent = currentTheme.defaultAccentHex(tone: next)
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var settings = root["settings"]?.objectValue ?? [:]
            settings["uiTone"] = .string(next.rawValue)
            settings["accentHex"] = .string(accent)
            settings["tone"] = .string(next.rawValue.lowercased())
            root["settings"] = .object(settings)
            return VaultMerge.touchExported(.object(root), nowMs: VaultMerge.currentEpochMs())
        }
    }

    var customAccentHex: String {
        ThemeCore.normalizeAccentHex(settingsDict["accentHex"]?.stringValue)
    }

    func setCustomAccentHex(_ raw: String) {
        let normalized = ThemeCore.normalizeAccentHex(raw)
        guard !normalized.isEmpty else { return }
        updateSetting("accentHex", value: .string(normalized))
    }

    func resetAccentHex() {
        let defaultHex = theme.uiTheme.defaultAccentHex(tone: theme.uiTone)
        updateSetting("accentHex", value: .string(defaultHex))
    }

    var weatherPlace: String {
        if let place = settingsDict["weatherPlace"]?.stringValue,
           !place.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        {
            return place
        }
        if let legacy = settingsDict["weatherCity"]?.stringValue,
           !legacy.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        {
            return legacy
        }
        return "San Francisco"
    }

    var useFahrenheit: Bool {
        if let units = settingsDict["weatherUnits"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(),
           !units.isEmpty
        {
            return units == "IMPERIAL" || units == "F"
        }
        let legacy = (settingsDict["tempUnit"]?.stringValue ?? settingsDict["weatherUnit"]?.stringValue ?? "C")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased()
        return legacy == "F" || legacy == "IMPERIAL"
    }

    func toggleWeatherUnits() {
        let nextUnits = useFahrenheit ? "METRIC" : "IMPERIAL"
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var settings = root["settings"]?.objectValue ?? [:]
            settings["weatherUnits"] = .string(nextUnits)
            settings.removeValue(forKey: "tempUnit")
            root["settings"] = .object(settings)
            return VaultMerge.touchExported(.object(root), nowMs: VaultMerge.currentEpochMs())
        }
    }

    var sponsorBlockEnabled: Bool {
        settingsDict["sponsorBlockEnabled"]?.boolValue
            ?? settingsDict["sponsorBlock"]?.boolValue
            ?? true
    }

    var captionsDefaultEnabled: Bool {
        settingsDict["captionsEnabled"]?.boolValue
            ?? settingsDict["captions"]?.boolValue
            ?? true
    }

    var pipedResolverUrl: String {
        if let canonical = settingsDict["videoResolverUrl"]?.stringValue {
            return canonical
        }
        return settingsDict["videoResolver"]?.stringValue ?? ""
    }

    func updateSetting(_ key: String, value: JsonValue) {
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var settings = root["settings"]?.objectValue ?? [:]
            settings[key] = value
            root["settings"] = .object(settings)
            return VaultMerge.touchExported(.object(root), nowMs: VaultMerge.currentEpochMs())
        }
    }

    func setAutoSync(_ enabled: Bool) {
        autoSyncEnabled = enabled
        UserDefaults.standard.set(enabled, forKey: autoSyncDefaultsKey)
    }

    // MARK: - Navigation & Command Bar

    func navigate(to next: Route) {
        if route != next {
            routeHistory.append(route)
            if routeHistory.count > 24 {
                routeHistory.removeFirst()
            }
            route = next
        }
    }

    func goBack() {
        if let prev = routeHistory.popLast() {
            route = prev
        } else {
            route = .home
        }
    }

    func submitCommand(_ raw: String? = nil) {
        let text = raw ?? commandInput
        let intent = CommandCore.classifyCommand(text)
        commandInput = ""

        switch intent {
        case .empty:
            return
        case .math(let expr, let result):
            showBanner("\(expr) = \(result)")
        case .route(let name):
            handleSlashRoute(name)
        case .ask(let question):
            navigate(to: .chat)
            if !question.isEmpty {
                Task { await sendChatMessage(question) }
            }
        case .task(let taskText):
            addTask(taskText)
            showBanner("Added task")
        }
    }

    private func handleSlashRoute(_ name: String) {
        switch name {
        case "home":
            routeHistory.removeAll()
            route = .home
        case "tasks", "todos":
            navigate(to: .tasks)
        case "habits":
            navigate(to: .habits)
        case "notes":
            navigate(to: .notes)
        case "videos":
            navigate(to: .videos)
        case "articles", "reads", "read":
            navigate(to: .reads)
        case "podcasts":
            navigate(to: .podcasts)
        case "chat", "ai", "ask":
            navigate(to: .chat)
        case "weather":
            navigate(to: .weather)
        case "stocks":
            navigate(to: .stocks)
        case "clock", "timers", "timer":
            navigate(to: .timers)
        case "settings":
            navigate(to: .settings)
        case "pull":
            Task { await pullVault(quiet: false) }
        case "push":
            Task { await syncNow() }
        case "help", "keybindings":
            showBanner("Try /tasks, /videos, /reads, /podcasts, ?question, or =2+2")
        default:
            showBanner("Unknown command /\(name)")
        }
    }

    func showBanner(_ text: String) {
        statusBanner = text
        bannerTask?.cancel()
        bannerTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_200_000_000)
            guard !Task.isCancelled else { return }
            self?.statusBanner = ""
        }
    }

    // MARK: - Vault Persistence & Sync

    private var vaultFileUrl: URL {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return appSupport.appendingPathComponent("BuilderLauncher", isDirectory: true)
            .appendingPathComponent("vault.json")
    }

    private func loadLocalVault() {
        let url = vaultFileUrl
        var loadedDoc: JsonValue
        if FileManager.default.fileExists(atPath: url.path),
           let data = try? Data(contentsOf: url),
           let parsed = try? JsonValue.parse(data),
           case .object = parsed
        {
            loadedDoc = parsed
        } else {
            // Stamp exportedAt = 0 on fresh empty install so remote vault wins on first sign-in.
            loadedDoc = VaultMerge.emptyDoc(nowMs: 0)
        }

        // Restore Keychain-protected local AI credentials when not stored in vault.json.
        let localAi = KeychainStore.loadLocalAiCredentials()
        if !localAi.isEmpty {
            var root = loadedDoc.objectValue ?? [:]
            var settings = root["settings"]?.objectValue ?? [:]
            if (settings["apiKey"]?.stringValue ?? "").isEmpty && !localAi.apiKey.isEmpty {
                settings["apiKey"] = .string(localAi.apiKey)
            }
            if (settings["oauthAccess"]?.stringValue ?? "").isEmpty && !localAi.oauthAccess.isEmpty {
                settings["oauthAccess"] = .string(localAi.oauthAccess)
            }
            if (settings["oauthRefresh"]?.stringValue ?? "").isEmpty && !localAi.oauthRefresh.isEmpty {
                settings["oauthRefresh"] = .string(localAi.oauthRefresh)
            }
            if (settings["oauthAccount"]?.stringValue ?? "").isEmpty && !localAi.oauthAccount.isEmpty {
                settings["oauthAccount"] = .string(localAi.oauthAccount)
            }
            if (settings["oauthExpiresAtEpochMs"]?.int64Value ?? 0) <= 0 && localAi.oauthExpiresAtEpochMs > 0 {
                settings["oauthExpiresAtEpochMs"] = .int64(localAi.oauthExpiresAtEpochMs)
            }
            root["settings"] = .object(settings)
            loadedDoc = .object(root)
        }

        doc = loadedDoc
    }

    private func extractLocalAiCredentials(from docVal: JsonValue) -> LocalAiCredentials {
        let settings = docVal["settings"]?.objectValue ?? [:]
        return LocalAiCredentials(
            apiKey: settings["apiKey"]?.stringValue ?? "",
            oauthAccess: settings["oauthAccess"]?.stringValue ?? "",
            oauthRefresh: settings["oauthRefresh"]?.stringValue ?? "",
            oauthAccount: settings["oauthAccount"]?.stringValue ?? "",
            oauthExpiresAtEpochMs: settings["oauthExpiresAtEpochMs"]?.int64Value ?? 0
        )
    }

    private func saveLocalVault(debounced: Bool = false) {
        if debounced {
            saveDebounceTask?.cancel()
            saveDebounceTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 400_000_000)
                guard !Task.isCancelled else { return }
                self?.saveLocalVaultNow()
            }
            return
        }
        saveDebounceTask?.cancel()
        saveDebounceTask = nil
        saveLocalVaultNow()
    }

    func flushPendingSave() {
        guard saveDebounceTask != nil else { return }
        saveDebounceTask?.cancel()
        saveDebounceTask = nil
        saveLocalVaultNow()
    }

    private func saveLocalVaultNow() {
        let url = vaultFileUrl
        let includeAi = session?.includeAi ?? false
        let diskDoc: JsonValue
        if includeAi {
            KeychainStore.clearLocalAiCredentials()
            diskDoc = doc
        } else {
            let localAi = extractLocalAiCredentials(from: doc)
            KeychainStore.saveLocalAiCredentials(localAi)
            diskDoc = VaultMerge.stripAiCredentials(doc)
        }
        vaultIoQueue.async {
            do {
                try FileManager.default.createDirectory(
                    at: url.deletingLastPathComponent(),
                    withIntermediateDirectories: true
                )
                let data = try diskDoc.encodeData(sortedKeys: true)
                try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } catch {
                // Keep running even if disk write fails transiently.
            }
        }
    }

    private func isDocEffectivelyEmpty(_ value: JsonValue) -> Bool {
        let root = value.objectValue ?? [:]
        if (root["exportedAt"]?.doubleValue ?? 0) <= 0 {
            return true
        }
        let hasItems = !(root["items"]?.arrayValue?.isEmpty ?? true)
        let hasWatch = !(root["watchlist"]?.arrayValue?.isEmpty ?? true)
        let hasHabits = !(root["habits"]?.arrayValue?.isEmpty ?? true)
        let hasMarks = !(root["habitMarks"]?.arrayValue?.isEmpty ?? true)
        let hasChats = !(root["chats"]?.arrayValue?.isEmpty ?? true)
        let hasAlarms = !(root["alarms"]?.arrayValue?.isEmpty ?? true)
        let hasZones = !(root["zones"]?.arrayValue?.isEmpty ?? true)
        let hasShows = !(root["podcasts"]?["shows"]?.arrayValue?.isEmpty ?? true)
        let hasArticles = !(root["reads"]?["articles"]?.arrayValue?.isEmpty ?? true)
        let hasVideos = !(root["videos"]?["videos"]?.arrayValue?.isEmpty ?? true)
        let hasChannels = !(root["videos"]?["channels"]?.arrayValue?.isEmpty ?? true)
        let hasSettings = !(root["settings"]?.objectValue?.isEmpty ?? true)
        return !(hasItems || hasWatch || hasHabits || hasMarks || hasChats || hasAlarms || hasZones
            || hasShows || hasArticles || hasVideos || hasChannels || hasSettings)
    }

    func mutateDoc(debounceDiskWrite: Bool = false, _ transform: (JsonValue) -> JsonValue) {
        doc = transform(doc)
        editGeneration &+= 1
        isDirty = true
        saveLocalVault(debounced: debounceDiskWrite)
        scheduleAutoSync()
    }

    private func scheduleAutoSync() {
        guard autoSyncEnabled, session?.isSignedIn == true, !isOffline else { return }
        syncDebounceTask?.cancel()
        syncDebounceTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard !Task.isCancelled else { return }
            await self?.syncNow(quiet: true)
        }
    }

    private func decodeVaultResponse(_ res: VaultResponse) throws -> JsonValue? {
        if res.encrypted {
            guard let keyB64 = session?.vaultKey, !keyB64.isEmpty, let keyData = Data(base64Encoded: keyB64) else {
                throw ApiError.message("Vault is end-to-end encrypted. Enter your password in Settings to unlock.")
            }
            guard let ct = res.ciphertext, !ct.isEmpty else { return nil }
            let plain = try VaultCrypto.decryptVaultText(ct, vaultKey: keyData)
            return try JsonValue.parse(Data(plain.utf8))
        }
        return res.document
    }

    func pullVault(quiet: Bool = false) async {
        guard session?.isSignedIn == true, !isOffline, !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let res = try await api.getVault()
            vaultRevision = res.revision
            if let remote = try decodeVaultResponse(res) {
                let merged = VaultMerge.joinDocs(local: doc, remote: remote)
                if !jsonEqual(merged, doc) {
                    doc = merged
                    saveLocalVault()
                }
            }
            lastSyncedAt = Date()
            await syncShares()
            if !quiet {
                showBanner("Synced with account")
            }
        } catch {
            if !quiet {
                showBanner("Sync error: \(error.localizedDescription)")
            }
        }
    }

    func syncNow(quiet: Bool = false) async {
        guard session?.isSignedIn == true else {
            if !quiet { showBanner("Sign in to sync.") }
            return
        }
        guard !isOffline else {
            if !quiet { showBanner("Offline — changes saved locally.") }
            return
        }
        if isSyncing {
            pendingResync = true
            return
        }
        flushPendingSave()
        isSyncing = true
        defer { isSyncing = false }

        var remainingPasses = 3
        var showSuccessBanner = !quiet
        while remainingPasses > 0 {
            remainingPasses -= 1
            pendingResync = false
            let startGen = editGeneration
            do {
                let includeAi = session?.includeAi ?? false
                var working = doc
                let finalRev: Int
                if let keyB64 = session?.vaultKey, !keyB64.isEmpty, let keyData = Data(base64Encoded: keyB64) {
                    var expectedRev = vaultRevision
                    var savedRev: Int? = nil
                    for attempt in 0..<3 {
                        var candidate = VaultMerge.slimDoc(working)
                        if !includeAi {
                            candidate = VaultMerge.stripAiCredentials(candidate)
                        }
                        let plainData = try candidate.encodeData()
                        guard let plainText = String(data: plainData, encoding: .utf8) else {
                            throw ApiError.message("Could not encode vault.")
                        }
                        let ct = try VaultCrypto.encryptVaultText(plainText, vaultKey: keyData)
                        let res = try await api.putEncryptedVault(ciphertext: ct, expectedRevision: expectedRev)
                        if res.conflict && attempt < 2 {
                            expectedRev = res.revision
                            vaultRevision = expectedRev
                            if let conflictDoc = try decodeVaultResponse(res) {
                                working = VaultMerge.joinDocs(local: working, remote: conflictDoc)
                            }
                            continue
                        }
                        if res.conflict {
                            throw ApiError.message("Vault changed during sync. Retry to merge.")
                        }
                        working = candidate
                        savedRev = res.revision
                        break
                    }
                    guard let rev = savedRev else {
                        throw ApiError.message("Vault changed during sync. Retry to merge.")
                    }
                    finalRev = rev
                    vaultRevision = rev
                    doc = VaultMerge.joinDocs(local: doc, remote: working)
                } else {
                    var payload = VaultMerge.slimDoc(doc)
                    if !includeAi {
                        payload = VaultMerge.stripAiCredentials(payload)
                    }
                    let res = try await api.putVault(payload)
                    let merged = VaultMerge.joinDocs(local: doc, remote: res.document ?? payload)
                    doc = merged
                    finalRev = res.revision
                    vaultRevision = res.revision
                }
                let mutatedInFlight = editGeneration != startGen
                if !mutatedInFlight {
                    isDirty = false
                } else {
                    isDirty = true
                    pendingResync = true
                }
                saveLocalVault()
                lastSyncedAt = Date()
                await syncShares()
                if showSuccessBanner {
                    showBanner("Vault synced (rev \(finalRev))")
                    showSuccessBanner = false
                }
                if !pendingResync || isOffline || session?.isSignedIn != true {
                    break
                }
            } catch {
                if !quiet {
                    showBanner("Sync failed: \(error.localizedDescription)")
                }
                break
            }
        }
    }

    func signIn(email: String, password: String, base: String) async throws {
        guard password.count >= 8 && password.count <= 128 else {
            throw ApiError.message("Password must be 8–128 characters.")
        }
        let params = try await api.authParams(email: email, base: base)
        var next: AccountSession
        if params.authVersion >= 2 {
            let derived = try VaultCrypto.derivePasswordKeys(
                password: password,
                saltHex: params.kdfSalt,
                iterations: params.kdfIterations
            )
            let (sess, wrapped) = try await api.loginV2(email: email, authKey: derived.authKeyHex, base: base)
            let vaultKey = try VaultCrypto.unwrapVaultKey(wrapped, wrappingKey: derived.kek)
            next = sess
            next.vaultKey = vaultKey.base64EncodedString()
        } else {
            // Staged rollout: keep existing v1 accounts on v1 during login so un-updated
            // native clients aren't locked out. Users opt in via "Enable E2EE" once ready.
            next = try await api.login(email: email, password: password, base: base)
        }
        session = next
        api.session = next
        KeychainStore.saveSession(next)
        recoveryKeyBanner = ""
        showRecoveryReminder = false

        // Pull remote vault first so a fresh empty install adopts remote settings cleanly.
        let localWasEmpty = !isDirty && isDocEffectivelyEmpty(doc)
        if let pulled = try? await api.getVault() {
            vaultRevision = pulled.revision
            if let remote = try? decodeVaultResponse(pulled) {
                let needsEncryptUpgrade = !pulled.encrypted && next.isVaultUnlocked
                if localWasEmpty && !needsEncryptUpgrade {
                    doc = remote
                    isDirty = false
                    saveLocalVault()
                    lastSyncedAt = Date()
                    await syncShares()
                    showBanner("Signed in & synced (rev \(pulled.revision))")
                    return
                } else {
                    doc = VaultMerge.joinDocs(local: doc, remote: remote)
                    saveLocalVault()
                }
            }
        }
        await syncNow(quiet: false)
    }

    func signUp(email: String, password: String, code: String, base: String) async throws {
        guard password.count >= 8 && password.count <= 128 else {
            throw ApiError.message("Password must be 8–128 characters.")
        }
        let salt = try VaultCrypto.randomSaltHex()
        let vaultKey = try VaultCrypto.randomVaultKey()
        let derived = try VaultCrypto.derivePasswordKeys(password: password, saltHex: salt)
        let wrapped = try VaultCrypto.wrapVaultKey(vaultKey, wrappingKey: derived.kek)
        var next = try await api.signupV2(
            email: email,
            code: code,
            authKey: derived.authKeyHex,
            kdfSalt: salt,
            kdfIterations: VaultCrypto.kdfIterations,
            wrappedVaultKey: wrapped,
            base: base
        )
        next.vaultKey = vaultKey.base64EncodedString()
        session = next
        api.session = next
        vaultRevision = 0
        recoveryKeyBanner = ""
        showRecoveryReminder = next.authVersion >= 2 && !next.hasRecoveryKey
        KeychainStore.saveSession(next)
        await syncNow(quiet: false)
    }

    struct PendingE2eeUpgrade: Sendable {
        let vaultKey: Data
        let recoveryKey: String
        let recoveryAuthKeyHex: String
        let recoveryWrappedKey: String
    }

    func exportBackupJsonData() throws -> Data {
        flushPendingSave()
        let includeAi = session?.includeAi ?? false
        var exported = doc
        if !includeAi {
            exported = VaultMerge.stripAiCredentials(exported)
        }
        return try exported.encodeData(prettyPrinted: true)
    }

    func prepareE2eeUpgrade() throws -> PendingE2eeUpgrade {
        let vaultKey = try VaultCrypto.randomVaultKey()
        let bundle = try VaultCrypto.generateRecoveryBundle(vaultKey: vaultKey)
        return PendingE2eeUpgrade(
            vaultKey: vaultKey,
            recoveryKey: bundle.recoveryKey,
            recoveryAuthKeyHex: bundle.recoveryAuthKeyHex,
            recoveryWrappedKey: bundle.recoveryWrappedKey
        )
    }

    func completeE2eeUpgrade(password: String, pending: PendingE2eeUpgrade) async throws {
        guard var current = session, current.isSignedIn else { return }
        guard password.count >= 8 && password.count <= 128 else {
            throw ApiError.message("Password must be 8–128 characters.")
        }
        let salt = try VaultCrypto.randomSaltHex()
        let derived = try VaultCrypto.derivePasswordKeys(password: password, saltHex: salt)
        let wrapped = try VaultCrypto.wrapVaultKey(pending.vaultKey, wrappingKey: derived.kek)
        let hasRecovery = try await api.upgradeAccount(
            currentPassword: password,
            authKey: derived.authKeyHex,
            kdfSalt: salt,
            kdfIterations: VaultCrypto.kdfIterations,
            wrappedVaultKey: wrapped,
            recoveryAuthKey: pending.recoveryAuthKeyHex,
            recoveryWrappedKey: pending.recoveryWrappedKey
        )
        current.authVersion = 2
        current.vaultKey = pending.vaultKey.base64EncodedString()
        current.hasRecoveryKey = hasRecovery
        session = current
        api.session = current
        showRecoveryReminder = false
        KeychainStore.saveSession(current)
        await pullVault(quiet: false)
        await syncNow(quiet: true)
    }

    func unlockOrUpgradeVault(password: String) async throws {
        guard var current = session, current.isSignedIn else { return }
        guard password.count >= 8 && password.count <= 128 else {
            throw ApiError.message("Password must be 8–128 characters.")
        }
        let me = try await api.me()
        if me.authVersion >= 2 {
            let derived = try VaultCrypto.derivePasswordKeys(
                password: password,
                saltHex: me.kdfSalt,
                iterations: me.kdfIterations
            )
            let vaultKey = try VaultCrypto.unwrapVaultKey(me.wrappedVaultKey, wrappingKey: derived.kek)
            current.authVersion = 2
            current.vaultKey = vaultKey.base64EncodedString()
            current.hasRecoveryKey = me.hasRecoveryKey
        } else {
            let salt = try VaultCrypto.randomSaltHex()
            let vaultKey = try VaultCrypto.randomVaultKey()
            let derived = try VaultCrypto.derivePasswordKeys(password: password, saltHex: salt)
            let wrapped = try VaultCrypto.wrapVaultKey(vaultKey, wrappingKey: derived.kek)
            let hasRecovery = try await api.upgradeAccount(
                currentPassword: password,
                authKey: derived.authKeyHex,
                kdfSalt: salt,
                kdfIterations: VaultCrypto.kdfIterations,
                wrappedVaultKey: wrapped
            )
            current.authVersion = 2
            current.vaultKey = vaultKey.base64EncodedString()
            current.hasRecoveryKey = hasRecovery
            showRecoveryReminder = !hasRecovery
        }
        session = current
        api.session = current
        KeychainStore.saveSession(current)
        await pullVault(quiet: false)
        await syncNow(quiet: true)
    }

    func generateRecoveryKey() async throws {
        guard var current = session,
              let keyData = Data(base64Encoded: current.vaultKey),
              !keyData.isEmpty
        else {
            throw ApiError.message("Unlock your encrypted vault first.")
        }
        let bundle = try VaultCrypto.generateRecoveryBundle(vaultKey: keyData)
        try await api.saveRecoveryKey(
            recoveryAuthKey: bundle.recoveryAuthKeyHex,
            recoveryWrappedKey: bundle.recoveryWrappedKey
        )
        current.hasRecoveryKey = true
        session = current
        api.session = current
        KeychainStore.saveSession(current)
        showRecoveryReminder = false
        recoveryKeyBanner = bundle.recoveryKey
        showBanner("Recovery key created. Save it somewhere safe.")
    }

    func recoverAccountWithKey(email: String, recoveryKey: String, newPassword: String, base: String) async throws {
        guard newPassword.count >= 8 && newPassword.count <= 128 else {
            throw ApiError.message("New password must be 8–128 characters.")
        }
        let derivedRec = try VaultCrypto.deriveRecoveryKeys(recoveryKey: recoveryKey)
        let wrappedRec = try await api.recoveryParams(
            email: email,
            recoveryAuthKey: derivedRec.recoveryAuthKeyHex,
            base: base
        )
        let vaultKey = try VaultCrypto.unwrapVaultKey(wrappedRec, wrappingKey: derivedRec.recoveryKek)
        let salt = try VaultCrypto.randomSaltHex()
        let derivedPass = try VaultCrypto.derivePasswordKeys(password: newPassword, saltHex: salt)
        let wrapped = try VaultCrypto.wrapVaultKey(vaultKey, wrappingKey: derivedPass.kek)
        var next = try await api.recoverAccount(
            email: email,
            recoveryAuthKey: derivedRec.recoveryAuthKeyHex,
            authKey: derivedPass.authKeyHex,
            kdfSalt: salt,
            kdfIterations: VaultCrypto.kdfIterations,
            wrappedVaultKey: wrapped,
            base: base
        )
        next.vaultKey = vaultKey.base64EncodedString()
        session = next
        api.session = next
        recoveryKeyBanner = ""
        KeychainStore.saveSession(next)
        await pullVault(quiet: false)
    }

    func signOut() async {
        await api.logout()
        session = nil
        api.session = nil
        vaultRevision = 0
        recoveryKeyBanner = ""
        showRecoveryReminder = false
        KeychainStore.clearSession()
        activeTaskListId = ""
        pendingInvites = []
        sharedResources = []
        dirtyShareIds = []
        pendingShareDeletes = [:]
        shareStatusMessage = ""
        showBanner("Signed out")
    }

    func setIncludeAiCredentials(_ include: Bool) {
        guard var current = session else { return }
        current.includeAi = include
        session = current
        api.session = current
        KeychainStore.saveSession(current)
        saveLocalVaultNow()
    }

    func saveS3Credentials(_ creds: S3Credentials) {
        s3 = creds
        if KeychainStore.saveS3(creds) {
            showBanner("S3 credentials saved in Keychain")
        } else {
            showBanner("Could not save S3 credentials to Keychain")
        }
    }

    func s3Push() async {
        guard s3.isConfigured else {
            showBanner("Complete S3 fields and encryption key first.")
            return
        }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let slim = VaultMerge.slimDoc(doc)
            let passphrase = s3.encryptionKey
            let creds = s3
            let blob = try await Task.detached(priority: .userInitiated) {
                let plain = try slim.encodeData(sortedKeys: true)
                return try BackupCrypto.encryptBackup(plain, passphrase: passphrase)
            }.value
            try await api.s3Put(creds: creds, encryptedBlob: blob)
            showBanner("Encrypted S3 backup pushed")
        } catch {
            showBanner("S3 push failed: \(error.localizedDescription)")
        }
    }

    func s3Pull() async {
        guard s3.isConfigured else {
            showBanner("Complete S3 fields and encryption key first.")
            return
        }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let creds = s3
            let passphrase = s3.encryptionKey
            let blob = try await api.s3Get(creds: creds)
            let remote = try await Task.detached(priority: .userInitiated) {
                let plain = try BackupCrypto.decryptBackup(blob, passphrase: passphrase)
                return try JsonValue.parse(plain)
            }.value
            doc = VaultMerge.joinDocs(local: doc, remote: remote)
            saveLocalVault()
            showBanner("Encrypted S3 backup merged")
        } catch {
            showBanner("S3 pull failed: \(error.localizedDescription)")
        }
    }

    // MARK: - Tasks, Lists & Collaborative Notes

    var prioritiesOpenTasks: [[String: JsonValue]] {
        VaultMerge.openTodos(doc).filter { VaultMerge.itemListId($0).isEmpty }
    }

    var allTaskListTabs: [TaskListTabItem] {
        var tabs: [TaskListTabItem] = [
            TaskListTabItem(id: "", name: "Priorities", isOwner: true, shared: false, ownerEmail: "", members: []),
        ]
        let rawLists = (doc["taskLists"]?.arrayValue ?? []).compactMap { $0.objectValue }
            .filter { !($0["id"]?.stringValue ?? "").isEmpty }
            .sorted { a, b in
                let oa = a["order"]?.doubleValue ?? 0
                let ob = b["order"]?.doubleValue ?? 0
                if oa != 0 || ob != 0 {
                    if oa == 0 { return false }
                    if ob == 0 { return true }
                    if oa != ob { return oa > ob }
                }
                return (a["createdAt"]?.doubleValue ?? 0) < (b["createdAt"]?.doubleValue ?? 0)
            }
        var seen = Set<String>()
        for entry in rawLists {
            let id = entry["id"]?.stringValue ?? ""
            seen.insert(id)
            let res = shareResource(id: id)
            let members = res?.members ?? []
            tabs.append(TaskListTabItem(
                id: id,
                name: entry["name"]?.stringValue ?? "List",
                isOwner: true,
                shared: !members.isEmpty,
                ownerEmail: res?.ownerEmail ?? "",
                members: members
            ))
        }
        for res in sharedResources where res.kind == "list" && !res.isOwner && !seen.contains(res.id) {
            let name = res.document?["list"]?["name"]?.stringValue ?? res.title
            tabs.append(TaskListTabItem(
                id: res.id,
                name: name.isEmpty ? "Shared list" : name,
                isOwner: false,
                shared: true,
                ownerEmail: res.ownerEmail,
                members: res.members
            ))
        }
        return tabs
    }

    var listInvites: [PendingShareInvite] {
        pendingInvites.filter { $0.kind == "list" }
    }

    var noteInvites: [PendingShareInvite] {
        pendingInvites.filter { $0.kind == "note" }
    }

    func shareResource(id: String) -> SharedResourceItem? {
        guard !id.isEmpty else { return nil }
        return sharedResources.first(where: { $0.id == id })
    }

    private func isCollaboratorList(_ id: String) -> Bool {
        guard let res = shareResource(id: id) else { return false }
        return res.kind == "list" && !res.isOwner
    }

    private func isCollaboratorNote(_ id: String) -> Bool {
        guard let res = shareResource(id: id) else { return false }
        return res.kind == "note" && !res.isOwner
    }

    var openTasks: [[String: JsonValue]] {
        if !activeTaskListId.isEmpty, let res = shareResource(id: activeTaskListId), res.kind == "list", !res.isOwner {
            return VaultMerge.openTodos(res.document ?? .object([:]))
        }
        return VaultMerge.openTodos(doc).filter { VaultMerge.itemListId($0) == activeTaskListId }
    }

    var doneTasks: [[String: JsonValue]] {
        if !activeTaskListId.isEmpty, let res = shareResource(id: activeTaskListId), res.kind == "list", !res.isOwner {
            return VaultMerge.doneTodos(res.document ?? .object([:]))
        }
        return VaultMerge.doneTodos(doc).filter { VaultMerge.itemListId($0) == activeTaskListId }
    }

    var notes: [[String: JsonValue]] {
        let personal = VaultMerge.notesOf(doc)
        let personalIds = Set(personal.compactMap { $0["id"]?.stringValue })
        let external: [[String: JsonValue]] = sharedResources
            .filter { $0.kind == "note" && !$0.isOwner && !personalIds.contains($0.id) }
            .compactMap { res in
                guard var note = res.document?["note"]?.objectValue else { return nil }
                note["id"] = .string(res.id)
                note["kind"] = .string("note")
                return note
            }
        return (personal + external).sorted { a, b in
            let ra = (a["order"]?.doubleValue ?? 0) != 0 ? (a["order"]?.doubleValue ?? 0) : max(a["updatedAt"]?.doubleValue ?? 0, a["createdAt"]?.doubleValue ?? 0)
            let rb = (b["order"]?.doubleValue ?? 0) != 0 ? (b["order"]?.doubleValue ?? 0) : max(b["updatedAt"]?.doubleValue ?? 0, b["createdAt"]?.doubleValue ?? 0)
            return ra > rb
        }
    }

    func createTaskList(name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        var createdId = ""
        mutateDoc { current in
            let res = VaultMerge.addTaskList(current, name: trimmed)
            createdId = res.id
            return res.doc
        }
        if !createdId.isEmpty {
            activeTaskListId = createdId
        }
    }

    func renameTaskList(id: String, name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty, !trimmed.isEmpty else { return }
        mutateDoc { VaultMerge.renameTaskList($0, id: id, name: trimmed) }
        if shareResource(id: id)?.isOwner == true {
            scheduleSharePush(id)
        }
        shareStatusMessage = "Saved."
    }

    func deleteTaskList(id: String) {
        guard !id.isEmpty else { return }
        let wasOwnedShared = shareResource(id: id)?.isOwner == true
        mutateDoc { VaultMerge.deleteTaskList($0, id: id) }
        if wasOwnedShared {
            sharedResources.removeAll { $0.id == id }
            Task { [weak self] in
                try? await self?.api.deleteSharedResource(resourceId: id)
            }
        }
        if activeTaskListId == id {
            activeTaskListId = ""
        }
    }

    func addTask(_ text: String, listId: String? = nil) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let targetListId = listId ?? (route == .tasks ? activeTaskListId : "")
        if !targetListId.isEmpty && isCollaboratorList(targetListId),
           var res = shareResource(id: targetListId)
        {
            let nextDoc = VaultMerge.addTask(res.document ?? .object(["items": .array([])]), text: trimmed, listId: targetListId)
            res = SharedResourceItem(
                id: res.id, kind: res.kind, title: res.title, ownerEmail: res.ownerEmail,
                isOwner: res.isOwner, revision: res.revision, updatedAt: res.updatedAt,
                members: res.members, document: nextDoc
            )
            upsertSharedResourceLocal(res)
            scheduleSharePush(targetListId)
            return
        }
        mutateDoc { VaultMerge.addTask($0, text: trimmed, listId: targetListId) }
        if !targetListId.isEmpty && shareResource(id: targetListId)?.isOwner == true {
            scheduleSharePush(targetListId)
        }
    }

    func toggleTask(id: String) {
        if let res = sharedResources.first(where: {
            $0.kind == "list" && !$0.isOwner &&
                ($0.document?["items"]?.arrayValue ?? []).contains(where: { $0["id"]?.stringValue == id })
        }) {
            let nextDoc = VaultMerge.toggleTask(res.document ?? .object([:]), id: id)
            upsertSharedResourceLocal(SharedResourceItem(
                id: res.id, kind: res.kind, title: res.title, ownerEmail: res.ownerEmail,
                isOwner: res.isOwner, revision: res.revision, updatedAt: res.updatedAt,
                members: res.members, document: nextDoc
            ))
            scheduleSharePush(res.id)
            return
        }
        let existingListId = (doc["items"]?.arrayValue ?? [])
            .compactMap { $0.objectValue }
            .first(where: { $0["id"]?.stringValue == id })
            .map { VaultMerge.itemListId($0) } ?? ""
        mutateDoc { VaultMerge.toggleTask($0, id: id) }
        if !existingListId.isEmpty && shareResource(id: existingListId)?.isOwner == true {
            scheduleSharePush(existingListId)
        }
    }

    func editTask(id: String, text: String) {
        if let res = sharedResources.first(where: {
            $0.kind == "list" && !$0.isOwner &&
                ($0.document?["items"]?.arrayValue ?? []).contains(where: { $0["id"]?.stringValue == id })
        }) {
            let nextDoc = VaultMerge.editTask(res.document ?? .object([:]), id: id, text: text)
            upsertSharedResourceLocal(SharedResourceItem(
                id: res.id, kind: res.kind, title: res.title, ownerEmail: res.ownerEmail,
                isOwner: res.isOwner, revision: res.revision, updatedAt: res.updatedAt,
                members: res.members, document: nextDoc
            ))
            scheduleSharePush(res.id)
            return
        }
        let existingListId = (doc["items"]?.arrayValue ?? [])
            .compactMap { $0.objectValue }
            .first(where: { $0["id"]?.stringValue == id })
            .map { VaultMerge.itemListId($0) } ?? ""
        mutateDoc { VaultMerge.editTask($0, id: id, text: text) }
        if !existingListId.isEmpty && shareResource(id: existingListId)?.isOwner == true {
            scheduleSharePush(existingListId)
        }
    }

    func moveTask(id: String, toListId targetListId: String) {
        let nowMs = VaultMerge.currentEpochMs()
        let sourceCollab = sharedResources.first(where: {
            $0.kind == "list" && !$0.isOwner &&
                ($0.document?["items"]?.arrayValue ?? []).contains(where: { $0["id"]?.stringValue == id })
        })
        let taskObj: [String: JsonValue]?
        if let src = sourceCollab {
            taskObj = (src.document?["items"]?.arrayValue ?? [])
                .compactMap { $0.objectValue }
                .first(where: { $0["id"]?.stringValue == id })
        } else {
            taskObj = (doc["items"]?.arrayValue ?? [])
                .compactMap { $0.objectValue }
                .first(where: { $0["id"]?.stringValue == id })
        }
        guard let task = taskObj else { return }
        let sourceListId = sourceCollab?.id ?? VaultMerge.itemListId(task)
        guard sourceListId != targetListId else { return }

        let destCollab = isCollaboratorList(targetListId) ? shareResource(id: targetListId) : nil
        let sourceOwnedShared = !sourceListId.isEmpty && shareResource(id: sourceListId)?.isOwner == true
        let destOwnedShared = !targetListId.isEmpty && shareResource(id: targetListId)?.isOwner == true
        let crossesShared = sourceCollab != nil || destCollab != nil || sourceOwnedShared || destOwnedShared

        if !crossesShared {
            mutateDoc { VaultMerge.moveTaskToList($0, id: id, targetListId: targetListId, nowMs: nowMs) }
            return
        }

        let movedCopy: JsonValue = .object([
            "id": .string(VaultMerge.newId(nowMs: nowMs)),
            "kind": .string("todo"),
            "text": .string(task["text"]?.stringValue ?? ""),
            "listId": .string(targetListId),
            "createdAt": task["createdAt"] ?? .number(Double(nowMs)),
            "completedAt": task["completedAt"] ?? .null,
            "updatedAt": .number(Double(nowMs)),
            "order": .number(0),
            "orderedAt": .number(0),
        ])

        if let dest = destCollab {
            var dObj = dest.document?.objectValue ?? [:]
            var items = dObj["items"]?.arrayValue ?? []
            items.insert(movedCopy, at: 0)
            dObj["items"] = .array(items)
            upsertSharedResourceLocal(SharedResourceItem(
                id: dest.id, kind: dest.kind, title: dest.title, ownerEmail: dest.ownerEmail,
                isOwner: dest.isOwner, revision: dest.revision, updatedAt: dest.updatedAt,
                members: dest.members, document: .object(dObj)
            ))
            scheduleSharePush(dest.id)
        } else {
            mutateDoc { current in
                var root = current.objectValue ?? [:]
                var items = root["items"]?.arrayValue ?? []
                items.insert(movedCopy, at: 0)
                root["items"] = .array(items)
                return VaultMerge.touchExported(.object(root), nowMs: nowMs)
            }
            if destOwnedShared { scheduleSharePush(targetListId) }
        }

        if let src = sourceCollab {
            let nextDoc = VaultMerge.deleteItem(src.document ?? .object([:]), id: id, nowMs: nowMs)
            upsertSharedResourceLocal(SharedResourceItem(
                id: src.id, kind: src.kind, title: src.title, ownerEmail: src.ownerEmail,
                isOwner: src.isOwner, revision: src.revision, updatedAt: src.updatedAt,
                members: src.members, document: nextDoc
            ))
            scheduleSharePush(src.id)
        } else {
            mutateDoc { VaultMerge.deleteItem($0, id: id, nowMs: nowMs) }
            if sourceOwnedShared {
                pendingShareDeletes[sourceListId, default: []].insert(id)
                scheduleSharePush(sourceListId)
            }
        }
    }

    func deleteItem(id: String) {
        if let res = sharedResources.first(where: {
            $0.kind == "list" && !$0.isOwner &&
                ($0.document?["items"]?.arrayValue ?? []).contains(where: { $0["id"]?.stringValue == id })
        }) {
            let nextDoc = VaultMerge.deleteItem(res.document ?? .object([:]), id: id)
            upsertSharedResourceLocal(SharedResourceItem(
                id: res.id, kind: res.kind, title: res.title, ownerEmail: res.ownerEmail,
                isOwner: res.isOwner, revision: res.revision, updatedAt: res.updatedAt,
                members: res.members, document: nextDoc
            ))
            scheduleSharePush(res.id)
            return
        }
        if isCollaboratorNote(id) { return }
        let existing = (doc["items"]?.arrayValue ?? []).compactMap { $0.objectValue }.first(where: { $0["id"]?.stringValue == id })
        mutateDoc { VaultMerge.deleteItem($0, id: id) }
        if let existing {
            let kind = (existing["kind"]?.stringValue ?? "").lowercased()
            if kind == "todo" {
                let lid = VaultMerge.itemListId(existing)
                if !lid.isEmpty && shareResource(id: lid)?.isOwner == true {
                    pendingShareDeletes[lid, default: []].insert(id)
                    scheduleSharePush(lid)
                }
            } else if kind == "note", shareResource(id: id)?.isOwner == true {
                sharedResources.removeAll { $0.id == id }
                Task { [weak self] in
                    try? await self?.api.deleteSharedResource(resourceId: id)
                }
            }
        }
    }

    func addNote(title: String) -> String {
        let nowMs = VaultMerge.currentEpochMs()
        let newNoteId = VaultMerge.newId(nowMs: nowMs)
        mutateDoc { VaultMerge.addNote($0, title: title, id: newNoteId, nowMs: nowMs) }
        return newNoteId
    }

    func updateNote(id: String, text: String) {
        if isCollaboratorNote(id), let res = shareResource(id: id) {
            let nowMs = VaultMerge.currentEpochMs()
            var noteObj = res.document?["note"]?.objectValue ?? [:]
            noteObj["id"] = .string(id)
            noteObj["kind"] = .string("note")
            noteObj["text"] = .string(text)
            noteObj["updatedAt"] = .number(Double(nowMs))
            upsertSharedResourceLocal(SharedResourceItem(
                id: res.id, kind: res.kind, title: res.title, ownerEmail: res.ownerEmail,
                isOwner: res.isOwner, revision: res.revision, updatedAt: res.updatedAt,
                members: res.members, document: .object(["note": .object(noteObj)])
            ))
            scheduleSharePush(id)
            return
        }
        mutateDoc(debounceDiskWrite: true) { VaultMerge.updateNote($0, id: id, text: text) }
        if shareResource(id: id)?.isOwner == true {
            scheduleSharePush(id)
        }
    }

    // MARK: - Share API Actions

    private func upsertSharedResourceLocal(_ res: SharedResourceItem) {
        sharedResources.removeAll { $0.id == res.id }
        sharedResources.insert(res, at: 0)
    }

    private func buildOwnedShareDocument(kind: String, resourceId: String) -> JsonValue? {
        if kind == "list" {
            guard let listObj = (doc["taskLists"]?.arrayValue ?? [])
                .compactMap({ $0.objectValue })
                .first(where: { $0["id"]?.stringValue == resourceId })
            else { return nil }
            let items = (doc["items"]?.arrayValue ?? []).filter { val in
                let o = val.objectValue ?? [:]
                return (o["kind"]?.stringValue ?? "").lowercased() == "todo" && VaultMerge.itemListId(o) == resourceId
            }
            let del = Array(pendingShareDeletes[resourceId] ?? []).map { JsonValue.string($0) }
            return .object([
                "list": .object(listObj),
                "items": .array(items),
                "deletedIds": .array(del),
            ])
        } else if kind == "note" {
            guard let noteObj = (doc["items"]?.arrayValue ?? [])
                .compactMap({ $0.objectValue })
                .first(where: { $0["id"]?.stringValue == resourceId && ($0["kind"]?.stringValue ?? "").lowercased() == "note" })
            else { return nil }
            return .object(["note": .object(noteObj)])
        }
        return nil
    }

    private func scheduleSharePush(_ resourceId: String) {
        guard !resourceId.isEmpty else { return }
        dirtyShareIds.insert(resourceId)
        guard session?.isSignedIn == true, !isOffline else { return }
        sharePushTask?.cancel()
        sharePushTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 900_000_000)
            guard !Task.isCancelled else { return }
            await self?.flushDirtyShares()
        }
    }

    func flushDirtyShares() async {
        guard session?.isSignedIn == true, !isOffline, !dirtyShareIds.isEmpty else { return }
        for id in Array(dirtyShareIds) {
            guard let res = shareResource(id: id) else {
                dirtyShareIds.remove(id)
                continue
            }
            let payload: JsonValue? = res.isOwner ? buildOwnedShareDocument(kind: res.kind, resourceId: id) : res.document
            guard let payload else {
                dirtyShareIds.remove(id)
                continue
            }
            if let updated = try? await api.putSharedResource(resourceId: id, document: payload) {
                dirtyShareIds.remove(id)
                pendingShareDeletes.removeValue(forKey: id)
                upsertSharedResourceLocal(updated)
                if updated.isOwner {
                    mergeOwnedSharesIntoDoc([updated])
                }
            }
        }
    }

    func syncShares() async {
        guard session?.isSignedIn == true, !isOffline else { return }
        await flushDirtyShares()
        guard let resp = try? await api.getShares() else { return }
        pendingInvites = resp.invites
        sharedResources = resp.resources
        mergeOwnedSharesIntoDoc(resp.resources)
        if !activeTaskListId.isEmpty && !allTaskListTabs.contains(where: { $0.id == activeTaskListId }) {
            activeTaskListId = ""
        }
    }

    private func mergeOwnedSharesIntoDoc(_ resources: [SharedResourceItem]) {
        var root = doc.objectValue ?? [:]
        var lists = root["taskLists"]?.arrayValue ?? []
        var items = root["items"]?.arrayValue ?? []
        let deletedLists = Set((root["deletedTaskListIds"]?.arrayValue ?? []).compactMap { $0.stringValue })
        let deletedItems = Set((root["deletedIds"]?.arrayValue ?? []).compactMap { $0.stringValue })
        var changed = false

        for res in resources where res.isOwner {
            guard let remoteDoc = res.document else { continue }
            if res.kind == "list" && !deletedLists.contains(res.id) {
                let listIdx = lists.firstIndex { $0["id"]?.stringValue == res.id }
                let localListItems = items.filter { val in
                    let o = val.objectValue ?? [:]
                    return (o["kind"]?.stringValue ?? "").lowercased() == "todo" && VaultMerge.itemListId(o) == res.id
                }
                let otherItems = items.filter { val in
                    let o = val.objectValue ?? [:]
                    return !((o["kind"]?.stringValue ?? "").lowercased() == "todo" && VaultMerge.itemListId(o) == res.id)
                }
                var localBundle: [String: JsonValue] = [
                    "items": .array(localListItems),
                    "deletedIds": .array([]),
                ]
                if let idx = listIdx { localBundle["list"] = lists[idx] }
                let merged = VaultMerge.mergeSharedListDoc(.object(localBundle), remoteDoc, resourceId: res.id)
                if let mergedList = merged["list"] {
                    if let idx = listIdx {
                        if !jsonEqual(lists[idx], mergedList) {
                            lists[idx] = mergedList
                            changed = true
                        }
                    } else {
                        lists.append(mergedList)
                        changed = true
                    }
                }
                let mergedItems = merged["items"]?.arrayValue ?? []
                if !jsonEqual(.array(localListItems), .array(mergedItems)) {
                    items = mergedItems + otherItems
                    changed = true
                }
            } else if res.kind == "note" && !deletedItems.contains(res.id) {
                let idx = items.firstIndex { $0["id"]?.stringValue == res.id }
                let localBundle: JsonValue? = idx.map { .object(["note": items[$0]]) }
                let merged = VaultMerge.mergeSharedNoteDoc(localBundle, remoteDoc, resourceId: res.id)
                if let mergedNote = merged["note"] {
                    if let idx {
                        if !jsonEqual(items[idx], mergedNote) {
                            items[idx] = mergedNote
                            changed = true
                        }
                    } else {
                        items.insert(mergedNote, at: 0)
                        changed = true
                    }
                }
            }
        }
        if changed {
            root["taskLists"] = .array(lists)
            root["items"] = .array(items)
            doc = .object(root)
            saveLocalVault()
        }
    }

    func inviteCollaborator(kind: String, resourceId: String, email: String) async {
        guard session?.isSignedIn == true else {
            shareStatusMessage = "Sign in to share by email."
            return
        }
        guard let payload = buildOwnedShareDocument(kind: kind, resourceId: resourceId) else {
            shareStatusMessage = "Item not found."
            return
        }
        isSharingBusy = true
        shareStatusMessage = ""
        defer { isSharingBusy = false }
        do {
            let res = try await api.inviteShare(kind: kind, resourceId: resourceId, email: email, document: payload)
            upsertSharedResourceLocal(res)
            shareStatusMessage = "Invited \(email.trimmingCharacters(in: .whitespacesAndNewlines))."
        } catch {
            shareStatusMessage = error.localizedDescription
        }
    }

    func revokeCollaborator(resourceId: String, email: String) async {
        guard session?.isSignedIn == true else { return }
        isSharingBusy = true
        shareStatusMessage = ""
        defer { isSharingBusy = false }
        do {
            let res = try await api.revokeShareMember(resourceId: resourceId, email: email)
            upsertSharedResourceLocal(res)
            shareStatusMessage = "Removed \(email)."
        } catch {
            shareStatusMessage = error.localizedDescription
        }
    }

    func leaveShared(kind: String, resourceId: String) async {
        guard session?.isSignedIn == true else { return }
        isSharingBusy = true
        shareStatusMessage = ""
        defer { isSharingBusy = false }
        do {
            try await api.leaveSharedResource(resourceId: resourceId)
            sharedResources.removeAll { $0.id == resourceId }
            if kind == "list" && activeTaskListId == resourceId {
                activeTaskListId = ""
            }
        } catch {
            shareStatusMessage = error.localizedDescription
        }
    }

    func acceptInvite(_ invite: PendingShareInvite) async {
        do {
            let res = try await api.acceptShareInvite(shareId: invite.shareId)
            pendingInvites.removeAll { $0.shareId == invite.shareId }
            upsertSharedResourceLocal(res)
            if invite.kind == "list" {
                activeTaskListId = invite.resourceId
            }
            showBanner("Joined \"\(invite.title)\"")
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func declineInvite(_ invite: PendingShareInvite) async {
        do {
            try await api.declineShareInvite(shareId: invite.shareId)
            pendingInvites.removeAll { $0.shareId == invite.shareId }
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    // MARK: - Habits

    var habits: [[String: JsonValue]] {
        (doc["habits"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    var habitMarks: [[String: JsonValue]] {
        (doc["habitMarks"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    func addHabit(phrase: String) -> Bool {
        let trimmed = phrase.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let draft = CommandCore.parseHabit(trimmed) ?? HabitDraft(
            name: trimmed,
            kind: "daily",
            everyMinutes: 0,
            times: [CommandCore.defaultHabitMinute]
        )
        let nowMs = VaultMerge.currentEpochMs()
        let id = VaultMerge.newId(nowMs: nowMs)
        let row: JsonValue = .object([
            "id": .string(id),
            "name": .string(draft.name),
            "kind": .string(draft.kind),
            "everyMinutes": .int(draft.everyMinutes),
            "times": .array(draft.times.map { .int($0) }),
            "enabled": .bool(true),
            "createdAt": .int64(nowMs),
            "updatedAt": .int64(nowMs),
        ])
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var list = root["habits"]?.arrayValue ?? []
            list.insert(row, at: 0)
            root["habits"] = .array(list)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
        return true
    }

    func deleteHabit(id: String) {
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            let kept = (root["habits"]?.arrayValue ?? []).filter { ($0["id"]?.stringValue ?? "") != id }
            let keptMarks = (root["habitMarks"]?.arrayValue ?? []).filter { ($0["habitId"]?.stringValue ?? "") != id }
            var del = root["deletedHabitIds"]?.arrayValue ?? []
            if !del.contains(where: { $0.stringValue == id }) {
                del.append(.string(id))
            }
            root["habits"] = .array(kept)
            root["habitMarks"] = .array(keptMarks)
            root["deletedHabitIds"] = .array(del)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
        removeHabitNotifications(habitId: id)
    }

    func daySlotMs(daysAgo: Int = 0) -> Int64 {
        let cal = Calendar.current
        let todayStart = cal.startOfDay(for: Date())
        let target = cal.date(byAdding: .day, value: -daysAgo, to: todayStart) ?? todayStart
        return Int64((target.timeIntervalSince1970 * 1000.0).rounded())
    }

    private func habitIntervalMinutes(_ habit: [String: JsonValue]) -> [Int] {
        let step = habit["everyMinutes"]?.intValue ?? 0
        guard step > 0 else { return [] }
        let start = habit["times"]?[0]?.intValue ?? CommandCore.defaultHabitMinute
        let phase = ((start % step) + step) % step
        var minutes: [Int] = []
        var m = phase
        while m < CommandCore.dayMinutes {
            minutes.append(m)
            m += step
        }
        return minutes
    }

    func habitSlotsOnDay(
        _ habit: [String: JsonValue],
        daysAgo: Int = 0,
        ignoreCreatedAt: Bool = false
    ) -> [Int64] {
        if habit["enabled"]?.boolValue == false {
            return []
        }
        let cal = Calendar.current
        let todayStart = cal.startOfDay(for: Date())
        let dayStart = cal.date(byAdding: .day, value: -daysAgo, to: todayStart) ?? todayStart
        let nextDayStart = cal.date(byAdding: .day, value: 1, to: dayStart) ?? dayStart.addingTimeInterval(86_400)
        let dayStartMs = Int64((dayStart.timeIntervalSince1970 * 1000.0).rounded())
        let nextDayStartMs = Int64((nextDayStart.timeIntervalSince1970 * 1000.0).rounded())
        let createdAt = ignoreCreatedAt ? 0 : (habit["createdAt"]?.int64Value ?? 0)
        if !ignoreCreatedAt && createdAt >= nextDayStartMs {
            return []
        }
        let kind = (habit["kind"]?.stringValue ?? "daily").lowercased()
        if kind == "daily" {
            return [dayStartMs]
        }
        let minutes: [Int]
        if kind == "interval" {
            minutes = habitIntervalMinutes(habit)
        } else {
            minutes = (habit["times"]?.arrayValue ?? []).compactMap { $0.intValue }.sorted()
        }
        let dayComps = cal.dateComponents([.year, .month, .day], from: dayStart)
        return minutes.compactMap { minute -> Int64? in
            var comps = dayComps
            comps.hour = minute / 60
            comps.minute = minute % 60
            comps.second = 0
            guard let slotDate = cal.date(from: comps) else { return nil }
            let ms = Int64((slotDate.timeIntervalSince1970 * 1000.0).rounded())
            guard ms >= createdAt && ms < nextDayStartMs else { return nil }
            return ms
        }
    }

    func openHabitSlot(_ habit: [String: JsonValue], nowMs: Int64 = VaultMerge.currentEpochMs()) -> Int64 {
        let kind = (habit["kind"]?.stringValue ?? "daily").lowercased()
        let slots = habitSlotsOnDay(habit, daysAgo: 0)
        if kind == "daily" {
            return slots.first ?? daySlotMs(daysAgo: 0)
        }
        let candidates = slots.isEmpty ? habitSlotsOnDay(habit, daysAgo: 0, ignoreCreatedAt: true) : slots
        if let current = candidates.last(where: { $0 <= nowMs }) {
            return current
        }
        return candidates.first ?? daySlotMs(daysAgo: 0)
    }

    func isHabitSlotDone(habitId: String, slotAt: Int64, allowSameDayFallback: Bool = false) -> Bool {
        let cal = Calendar.current
        let targetDate = Date(timeIntervalSince1970: Double(slotAt) / 1000.0)
        for mark in habitMarks {
            guard (mark["habitId"]?.stringValue ?? "") == habitId,
                  mark["done"]?.boolValue == true,
                  let markSlot = mark["slotAt"]?.int64Value
            else { continue }
            if markSlot == slotAt { return true }
            if allowSameDayFallback {
                let d1 = Date(timeIntervalSince1970: Double(markSlot) / 1000.0)
                if cal.isDate(d1, inSameDayAs: targetDate) { return true }
            }
        }
        return false
    }

    func isHabitDoneToday(_ habit: [String: JsonValue]) -> Bool {
        let id = habit["id"]?.stringValue ?? ""
        let kind = (habit["kind"]?.stringValue ?? "daily").lowercased()
        let slot = openHabitSlot(habit)
        return isHabitSlotDone(habitId: id, slotAt: slot, allowSameDayFallback: kind == "daily")
    }

    func habitTodayProgress(_ habit: [String: JsonValue]) -> (done: Int, total: Int) {
        let id = habit["id"]?.stringValue ?? ""
        let kind = (habit["kind"]?.stringValue ?? "daily").lowercased()
        let slots = habitSlotsOnDay(habit, daysAgo: 0)
        if kind == "daily" {
            let done = isHabitDoneToday(habit) ? 1 : 0
            return (done, 1)
        }
        let effectiveSlots = slots.isEmpty ? habitSlotsOnDay(habit, daysAgo: 0, ignoreCreatedAt: true) : slots
        guard !effectiveSlots.isEmpty else { return (0, 0) }
        let completed = effectiveSlots.filter { isHabitSlotDone(habitId: id, slotAt: $0) }.count
        return (completed, effectiveSlots.count)
    }

    func isHabitDone(habitId: String, daysAgo: Int = 0) -> Bool {
        if let habit = habits.first(where: { ($0["id"]?.stringValue ?? "") == habitId }) {
            let kind = (habit["kind"]?.stringValue ?? "daily").lowercased()
            if kind != "daily" {
                let slots = habitSlotsOnDay(habit, daysAgo: daysAgo)
                if !slots.isEmpty {
                    return slots.contains { isHabitSlotDone(habitId: habitId, slotAt: $0) }
                }
            }
        }
        let slot = daySlotMs(daysAgo: daysAgo)
        return isHabitSlotDone(habitId: habitId, slotAt: slot, allowSameDayFallback: true)
    }

    func toggleHabitToday(habitId: String) {
        let slot: Int64
        if let habit = habits.first(where: { ($0["id"]?.stringValue ?? "") == habitId }) {
            slot = openHabitSlot(habit)
        } else {
            slot = daySlotMs(daysAgo: 0)
        }
        mutateDoc { VaultMerge.toggleHabitCompletion($0, habitId: habitId, slotAt: slot) }
    }

    private func removeHabitNotifications(habitId: String) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { requests in
            let ids = requests
                .map(\.identifier)
                .filter { $0 == "habit-\(habitId)" || $0.hasPrefix("habit-\(habitId)-") }
            if !ids.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: ids)
            }
        }
    }

    func scheduleHabitReminder(habit: [String: JsonValue]) {
        let id = habit["id"]?.stringValue ?? ""
        let name = habit["name"]?.stringValue ?? "Habit"
        let kind = (habit["kind"]?.stringValue ?? "daily").lowercased()
        guard !id.isEmpty else { return }

        let rawMinutes: [Int]
        if kind == "interval" {
            rawMinutes = Array(habitIntervalMinutes(habit).prefix(48))
        } else {
            let parsed = (habit["times"]?.arrayValue ?? []).compactMap { $0.intValue }
            rawMinutes = parsed.isEmpty ? [CommandCore.defaultHabitMinute] : Array(Set(parsed)).sorted()
        }
        let minutes = rawMinutes.isEmpty ? [CommandCore.defaultHabitMinute] : rawMinutes

        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                guard granted else {
                    self.showBanner("Enable notifications in iOS Settings for habit reminders.")
                    return
                }
                let pending = await center.pendingNotificationRequests()
                let staleIds = pending
                    .map(\.identifier)
                    .filter { $0 == "habit-\(id)" || $0.hasPrefix("habit-\(id)-") }
                if !staleIds.isEmpty {
                    center.removePendingNotificationRequests(withIdentifiers: staleIds)
                }
                for minute in minutes {
                    let content = UNMutableNotificationContent()
                    content.title = "Builder Habit"
                    content.body = name
                    content.sound = .default
                    var comps = DateComponents()
                    comps.hour = minute / 60
                    comps.minute = minute % 60
                    let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: true)
                    let req = UNNotificationRequest(
                        identifier: "habit-\(id)-\(minute)",
                        content: content,
                        trigger: trigger
                    )
                    try? await center.add(req)
                }
                if minutes.count == 1 {
                    self.showBanner("Daily reminder set for \(CommandCore.formatHabitMinute(minutes[0]))")
                } else {
                    self.showBanner("Scheduled \(minutes.count) daily reminders for \(name)")
                }
            }
        }
    }

    // MARK: - Videos & Channels

    var savedVideos: [[String: JsonValue]] {
        (doc["videos"]?["videos"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    var subscribedChannels: [[String: JsonValue]] {
        (doc["videos"]?["channels"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    func videoProgressMs(videoId: String) -> Int64 {
        let rows = doc["videos"]?["progress"]?.arrayValue ?? []
        for row in rows {
            if (row["videoId"]?.stringValue ?? "") == videoId {
                return row["positionMs"]?.int64Value ?? 0
            }
        }
        return 0
    }

    func recordVideoProgress(videoId: String, positionMs: Int64, durationMs: Int64) {
        mutateDoc {
            VaultMerge.upsertVideoProgress($0, videoId: videoId, positionMs: positionMs, durationMs: durationMs)
        }
    }

    func isChannelSubscribed(channelId: String) -> Bool {
        let cid = VideoCore.extractChannelId(channelId)
        guard !cid.isEmpty else { return false }
        return subscribedChannels.contains(where: { ($0["channelId"]?.stringValue ?? "") == cid })
    }

    func subscribeChannel(channelId: String, title: String, feedUrl: String = "") {
        mutateDoc { VaultMerge.upsertChannel($0, channelId: channelId, title: title, feedUrl: feedUrl) }
        showBanner("Subscribed to \(title.isEmpty ? channelId : title)")
    }

    func unsubscribeChannel(channelId: String) {
        let cleanId = VideoCore.extractChannelId(channelId)
        let target = cleanId.isEmpty ? channelId : cleanId
        mutateDoc { VaultMerge.deleteChannel($0, channelId: target) }
        channelFeedVideos.removeAll { v in
            if !v.channelId.isEmpty {
                return v.channelId == target
            }
            return subscribedChannels.allSatisfy { ($0["title"]?.stringValue ?? "") != v.author }
        }
        showBanner("Unsubscribed")
    }

    func handleVideoInput(_ raw: String) async {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        let ytId = VideoCore.youtubeId(trimmed)
        if !ytId.isEmpty {
            await saveAndOpenVideo(youtubeId: ytId, title: "Video", author: "", durationMs: 0)
            return
        }

        if VideoCore.looksLikeChannelUrl(trimmed) {
            isSearchingVideos = true
            defer { isSearchingVideos = false }
            do {
                let feed = try await api.resolveChannelFromInput(trimmed)
                subscribeChannel(channelId: feed.channelId, title: feed.title, feedUrl: feed.feedUrl)
                mergeChannelFeedVideos(feed.videos)
            } catch {
                showBanner(error.localizedDescription)
            }
            return
        }

        isSearchingVideos = true
        defer { isSearchingVideos = false }
        do {
            videoSearchHits = try await api.searchVideos(query: trimmed, resolver: pipedResolverUrl)
            if videoSearchHits.isEmpty {
                showBanner("No videos found.")
            }
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func saveAndOpenVideo(youtubeId: String, title: String, author: String, durationMs: Int64) async {
        let savedId = VideoCore.savedVideoId(youtubeId)
        guard !savedId.isEmpty else { return }
        let url = VideoCore.canonicalVideoUrl(youtubeId)
        mutateDoc {
            VaultMerge.upsertVideo($0, id: savedId, url: url, title: title, author: author, durationMs: durationMs)
        }
        openSavedVideo(savedId: savedId)
    }

    func openSavedVideo(savedId: String) {
        let row = savedVideos.first(where: { ($0["id"]?.stringValue ?? "") == savedId })
        let rawUrl = row?["url"]?.stringValue ?? ""
        let ytId = VideoCore.youtubeId(rawUrl.isEmpty ? String(savedId.dropFirst()) : rawUrl)
        let title = row?["title"]?.stringValue ?? "Video"
        let author = row?["author"]?.stringValue ?? ""
        let startMs = videoProgressMs(videoId: savedId)
        navigate(to: .videoDetail(savedId))

        if media.kind == .video && media.activeVideoId == savedId && media.resolvedVideo != nil {
            return
        }
        Task { [weak self] in
            guard let self else { return }
            await self.media.loadVideo(
                savedId: savedId,
                youtubeId: ytId,
                fallbackTitle: title,
                fallbackAuthor: author,
                startMs: startMs,
                resolver: self.pipedResolverUrl,
                sponsorBlock: self.sponsorBlockEnabled,
                captionsDefault: self.captionsDefaultEnabled
            )
            if let resolved = self.media.resolvedVideo, resolved.ok {
                self.mutateDoc {
                    VaultMerge.upsertVideo(
                        $0,
                        id: savedId,
                        url: VideoCore.canonicalVideoUrl(ytId),
                        title: resolved.title,
                        author: resolved.author,
                        durationMs: resolved.durationMs
                    )
                }
            }
        }
    }

    func deleteVideo(savedId: String) {
        if let row = savedVideos.first(where: { ($0["id"]?.stringValue ?? "") == savedId }) {
            let ytId = VideoCore.youtubeId(row["url"]?.stringValue ?? String(savedId.dropFirst()))
            if !ytId.isEmpty { media.removeOfflineVideo(youtubeId: ytId) }
        }
        if media.kind == .video && media.activeVideoId == savedId {
            media.stopAll()
        }
        mutateDoc { VaultMerge.deleteVideo($0, id: savedId) }
    }

    func refreshChannelFeeds() async {
        let channels = subscribedChannels
        guard !channels.isEmpty else { return }
        isRefreshingChannels = true
        defer { isRefreshingChannels = false }
        var combined: [YouTubeChannelVideo] = []
        for ch in channels {
            let cid = ch["channelId"]?.stringValue ?? ""
            guard !cid.isEmpty else { continue }
            if let feed = try? await api.fetchChannelFeed(channelId: cid) {
                combined.append(contentsOf: feed.videos)
            }
        }
        mergeChannelFeedVideos(combined)
    }

    private func mergeChannelFeedVideos(_ incoming: [YouTubeChannelVideo]) {
        var byId: [String: YouTubeChannelVideo] = [:]
        for v in channelFeedVideos { byId[v.id] = v }
        for v in incoming { byId[v.id] = v }
        channelFeedVideos = Array(byId.values.sorted { $0.publishedAt > $1.publishedAt }.prefix(60))
    }

    // MARK: - Articles / Reads

    var savedArticles: [[String: JsonValue]] {
        (doc["reads"]?["articles"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    var preferredArticleVoice: String {
        ArticleAudioCore.normalizeArticleVoice(doc["reads"]?["voice"]?.stringValue ?? ArticleAudioCore.defaultVoice)
    }

    func articleProgressMs(articleId: String) -> Int64 {
        for row in doc["reads"]?["progress"]?.arrayValue ?? [] {
            if (row["articleId"]?.stringValue ?? "") == articleId {
                return row["positionMs"]?.int64Value ?? 0
            }
        }
        return 0
    }

    func saveArticle(fromUrl rawUrl: String) async {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        do {
            let fetched = try await api.fetchArticle(url: trimmed)
            let id = ArticleAudioCore.articleIdForUrl(fetched.url)
            guard !id.isEmpty else {
                showBanner("Invalid article URL.")
                return
            }
            let nowMs = VaultMerge.currentEpochMs()
            let row: JsonValue = .object([
                "id": .string(id),
                "url": .string(fetched.url),
                "title": .string(fetched.title),
                "publication": .string(fetched.publication),
                "text": .string(fetched.text),
                "addedAt": .int64(nowMs),
            ])
            mutateDoc { current in
                var root = current.objectValue ?? [:]
                var reads = root["reads"]?.objectValue ?? [:]
                var list = (reads["articles"]?.arrayValue ?? []).filter { ($0["id"]?.stringValue ?? "") != id }
                list.insert(row, at: 0)
                reads["articles"] = .array(list)
                let delIds = (reads["deletedIds"]?.arrayValue ?? []).filter { $0.stringValue != id }
                reads["deletedIds"] = .array(delIds)
                var delAt = reads["deletedAt"]?.objectValue ?? [:]
                delAt.removeValue(forKey: id)
                reads["deletedAt"] = .object(delAt)
                root["reads"] = .object(reads)
                return VaultMerge.touchExported(.object(root), nowMs: nowMs)
            }
            showBanner("Saved article")
            navigate(to: .articleDetail(id))
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func deleteArticle(id: String) {
        let nowMs = VaultMerge.currentEpochMs()
        if media.kind == .article && media.activeArticleId == id {
            media.stopAll()
        }
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var reads = root["reads"]?.objectValue ?? [:]
            reads["articles"] = .array((reads["articles"]?.arrayValue ?? []).filter { ($0["id"]?.stringValue ?? "") != id })
            reads["progress"] = .array((reads["progress"]?.arrayValue ?? []).filter { ($0["articleId"]?.stringValue ?? "") != id })
            var delIds = reads["deletedIds"]?.arrayValue ?? []
            if !delIds.contains(where: { $0.stringValue == id }) { delIds.append(.string(id)) }
            reads["deletedIds"] = .array(delIds)
            var delAt = reads["deletedAt"]?.objectValue ?? [:]
            delAt[id] = .int64(nowMs)
            reads["deletedAt"] = .object(delAt)
            root["reads"] = .object(reads)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    func setPreferredArticleVoice(_ voice: String) {
        let nowMs = VaultMerge.currentEpochMs()
        let normalized = ArticleAudioCore.normalizeArticleVoice(voice)
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var reads = root["reads"]?.objectValue ?? [:]
            reads["voice"] = .string(normalized)
            root["reads"] = .object(reads)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    func recordArticleProgress(articleId: String, positionMs: Int64, durationMs: Int64, voice: String) {
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var reads = root["reads"]?.objectValue ?? [:]
            var list = (reads["progress"]?.arrayValue ?? []).filter { ($0["articleId"]?.stringValue ?? "") != articleId }
            list.append(.object([
                "articleId": .string(articleId),
                "positionMs": .int64(max(0, positionMs)),
                "durationMs": .int64(max(0, durationMs)),
                "updatedAt": .int64(nowMs),
            ]))
            reads["progress"] = .array(list)
            reads["voice"] = .string(ArticleAudioCore.normalizeArticleVoice(voice))
            root["reads"] = .object(reads)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    func listenArticle(_ article: [String: JsonValue]) {
        let id = article["id"]?.stringValue ?? ""
        let title = article["title"]?.stringValue ?? "Article"
        let pub = article["publication"]?.stringValue ?? ""
        let text = article["text"]?.stringValue ?? ""
        guard !id.isEmpty, !text.isEmpty else { return }

        let bearer = settingsDict["oauthAccess"]?.stringValue ?? settingsDict["apiKey"]?.stringValue ?? ""
        media.startArticleAudio(
            articleId: id,
            title: title,
            publication: pub,
            text: text,
            voice: preferredArticleVoice,
            startMs: articleProgressMs(articleId: id),
            bearer: bearer
        )
    }

    // MARK: - Podcasts

    var subscribedShows: [[String: JsonValue]] {
        (doc["podcasts"]?["shows"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    func podcastProgressMs(episodeId: String) -> Int64 {
        for row in doc["podcasts"]?["progress"]?.arrayValue ?? [] {
            if (row["episodeId"]?.stringValue ?? "") == episodeId {
                return row["positionMs"]?.int64Value ?? 0
            }
        }
        return 0
    }

    func recordPodcastProgress(episodeId: String, positionMs: Int64, durationMs: Int64) {
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var pods = root["podcasts"]?.objectValue ?? [:]
            var list = (pods["progress"]?.arrayValue ?? []).filter { ($0["episodeId"]?.stringValue ?? "") != episodeId }
            list.append(.object([
                "episodeId": .string(episodeId),
                "positionMs": .int64(max(0, positionMs)),
                "durationMs": .int64(max(0, durationMs)),
                "lastPlayedAt": .int64(nowMs),
            ]))
            pods["progress"] = .array(list)
            root["podcasts"] = .object(pods)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    func searchOrSubscribePodcast(_ query: String) async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if trimmed.lowercased().hasPrefix("http://") || trimmed.lowercased().hasPrefix("https://") {
            await subscribePodcastFeed(url: trimmed)
            return
        }
        isSearchingPodcasts = true
        defer { isSearchingPodcasts = false }
        do {
            podcastSearchHits = try await api.searchPodcasts(query: trimmed)
            if podcastSearchHits.isEmpty { showBanner("No podcasts found.") }
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func subscribePodcastFeed(url: String, title: String = "", author: String = "", artworkUrl: String = "") async {
        loadingFeedUrl = url
        defer { loadingFeedUrl = "" }
        do {
            let parsed = try await api.fetchPodcastFeed(url: url)
            episodesByFeed[url] = parsed.episodes
            let nowMs = VaultMerge.currentEpochMs()
            let showObj: JsonValue = .object([
                "feedUrl": .string(url),
                "title": .string(title.isEmpty ? parsed.title : title),
                "author": .string(author.isEmpty ? parsed.author : author),
                "artworkUrl": .string(artworkUrl.isEmpty ? parsed.artworkUrl : artworkUrl),
                "subscribedAt": .int64(nowMs),
            ])
            mutateDoc { current in
                var root = current.objectValue ?? [:]
                var pods = root["podcasts"]?.objectValue ?? [:]
                var shows = (pods["shows"]?.arrayValue ?? []).filter { ($0["feedUrl"]?.stringValue ?? "") != url }
                shows.insert(showObj, at: 0)
                pods["shows"] = .array(shows)
                var delAt = pods["deletedShowAt"]?.objectValue ?? [:]
                delAt.removeValue(forKey: url)
                pods["deletedShowAt"] = .object(delAt)
                root["podcasts"] = .object(pods)
                return VaultMerge.touchExported(.object(root), nowMs: nowMs)
            }
            showBanner("Subscribed to \(title.isEmpty ? parsed.title : title)")
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func unsubscribePodcast(feedUrl: String) {
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var pods = root["podcasts"]?.objectValue ?? [:]
            pods["shows"] = .array((pods["shows"]?.arrayValue ?? []).filter { ($0["feedUrl"]?.stringValue ?? "") != feedUrl })
            var delAt = pods["deletedShowAt"]?.objectValue ?? [:]
            delAt[feedUrl] = .int64(nowMs)
            pods["deletedShowAt"] = .object(delAt)
            root["podcasts"] = .object(pods)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    func loadEpisodes(for feedUrl: String) async {
        loadingFeedUrl = feedUrl
        defer { loadingFeedUrl = "" }
        do {
            let parsed = try await api.fetchPodcastFeed(url: feedUrl)
            episodesByFeed[feedUrl] = parsed.episodes
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func playEpisode(_ ep: PodcastEpisodeItem) {
        let startMs = podcastProgressMs(episodeId: ep.id)
        media.playPodcastEpisode(ep, startMs: startMs)
    }

    // MARK: - AI / Hermes Chat

    var chatThreads: [[String: JsonValue]] {
        let raw = (doc["chats"]?.arrayValue ?? []).compactMap { $0.objectValue }
        return raw.sorted {
            ($0["updatedAt"]?.doubleValue ?? 0) > ($1["updatedAt"]?.doubleValue ?? 0)
        }
    }

    var currentChatThread: [String: JsonValue]? {
        if let found = chatThreads.first(where: { ($0["id"]?.stringValue ?? "") == activeChatId }) {
            return found
        }
        return chatThreads.first
    }

    func createNewChat() {
        activeChatId = VaultMerge.newId()
    }

    func deleteChat(id: String) {
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            root["chats"] = .array((root["chats"]?.arrayValue ?? []).filter { ($0["id"]?.stringValue ?? "") != id })
            var del = root["deletedChatIds"]?.arrayValue ?? []
            if !del.contains(where: { $0.stringValue == id }) { del.append(.string(id)) }
            root["deletedChatIds"] = .array(del)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
        if activeChatId == id {
            activeChatId = chatThreads.first?["id"]?.stringValue ?? ""
        }
    }

    func sendChatMessage(_ text: String) async {
        let prompt = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty else { return }

        let nowMs = VaultMerge.currentEpochMs()
        let threadId = activeChatId.isEmpty ? (currentChatThread?["id"]?.stringValue ?? VaultMerge.newId(nowMs: nowMs)) : activeChatId
        activeChatId = threadId

        var turns: [(role: String, content: String)] = []
        if let existing = chatThreads.first(where: { ($0["id"]?.stringValue ?? "") == threadId }) {
            for msg in existing["messages"]?.arrayValue ?? [] {
                if let r = msg["role"]?.stringValue, let c = msg["content"]?.stringValue {
                    turns.append((r, c))
                }
            }
        }
        turns.append(("user", prompt))
        saveChatTurns(threadId: threadId, turns: turns, nowMs: nowMs)

        isAskingAI = true
        defer { isAskingAI = false }
        do {
            let reply = try await api.askAI(settings: settingsDict, messages: turns)
            turns.append(("assistant", reply))
            saveChatTurns(threadId: threadId, turns: turns, nowMs: VaultMerge.currentEpochMs())
        } catch {
            turns.append(("assistant", "Error: \(error.localizedDescription)"))
            saveChatTurns(threadId: threadId, turns: turns, nowMs: VaultMerge.currentEpochMs())
        }
    }

    private func saveChatTurns(threadId: String, turns: [(role: String, content: String)], nowMs: Int64) {
        let firstUser = turns.first(where: { $0.role == "user" })?.content ?? "Chat"
        let title = String(firstUser.prefix(48))
        let threadObj: JsonValue = .object([
            "id": .string(threadId),
            "title": .string(title),
            "updatedAt": .int64(nowMs),
            "messages": .array(turns.map { .object(["role": .string($0.role), "content": .string($0.content)]) }),
        ])
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var list = (root["chats"]?.arrayValue ?? []).filter { ($0["id"]?.stringValue ?? "") != threadId }
            list.insert(threadObj, at: 0)
            root["chats"] = .array(list)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    func probeHermes() async {
        isProbingHermes = true
        defer { isProbingHermes = false }
        let web = settingsDict["hermesWebUrl"]?.stringValue ?? ""
        let base = settingsDict["hermesBaseUrl"]?.stringValue ?? ""
        let key = settingsDict["apiKey"]?.stringValue ?? ""
        hermesProbeResult = await api.probeHermes(webUrl: web, apiBase: base, apiKey: key)
    }

    // MARK: - Weather & Stocks

    func loadWeatherIfConfigured() async {
        let city = weatherPlace
        let lat = settingsDict["weatherLat"]?.doubleValue ?? 37.7749
        let lon = settingsDict["weatherLon"]?.doubleValue ?? -122.4194
        isLoadingWeather = true
        defer { isLoadingWeather = false }
        if let snap = try? await api.fetchWeather(cityName: city, lat: lat, lon: lon) {
            weatherSnapshot = snap
        }
    }

    func searchWeatherCities(_ query: String) async {
        do {
            weatherSearchHits = try await api.searchWeather(query: query)
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func selectWeatherCity(_ city: WeatherCity) async {
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var settings = root["settings"]?.objectValue ?? [:]
            settings["weatherPlace"] = .string(city.label)
            settings.removeValue(forKey: "weatherCity")
            settings["weatherLat"] = .number(city.lat)
            settings["weatherLon"] = .number(city.lon)
            root["settings"] = .object(settings)
            return VaultMerge.touchExported(.object(root), nowMs: VaultMerge.currentEpochMs())
        }
        weatherSearchHits = []
        await loadWeatherIfConfigured()
    }

    var watchlistSymbols: [String] {
        (doc["watchlist"]?.arrayValue ?? []).compactMap { val -> String? in
            if let s = val.stringValue, !s.isEmpty { return s.uppercased() }
            if let s = val["symbol"]?.stringValue, !s.isEmpty { return s.uppercased() }
            return nil
        }
    }

    func addStockSymbol(_ symbol: String, name: String = "") {
        let s = symbol.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard !s.isEmpty else { return }
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var list = (root["watchlist"]?.arrayValue ?? []).filter {
                ($0["symbol"]?.stringValue ?? $0.stringValue ?? "").uppercased() != s
            }
            list.insert(.object([
                "symbol": .string(s),
                "name": .string(name.isEmpty ? s : name),
                "addedAt": .int64(nowMs),
            ]), at: 0)
            root["watchlist"] = .array(list)
            var delAt = root["deletedWatchAt"]?.objectValue ?? [:]
            delAt.removeValue(forKey: s)
            root["deletedWatchAt"] = .object(delAt)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
        Task { await refreshStock(symbol: s) }
    }

    func removeStockSymbol(_ symbol: String) {
        let s = symbol.uppercased()
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            root["watchlist"] = .array((root["watchlist"]?.arrayValue ?? []).filter {
                ($0["symbol"]?.stringValue ?? $0.stringValue ?? "").uppercased() != s
            })
            var delAt = root["deletedWatchAt"]?.objectValue ?? [:]
            delAt[s] = .int64(nowMs)
            root["deletedWatchAt"] = .object(delAt)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
        stockCharts.removeValue(forKey: s)
    }

    func searchStocks(_ query: String) async {
        do {
            stockSearchHits = try await api.searchStocks(query: query)
        } catch {
            showBanner(error.localizedDescription)
        }
    }

    func refreshAllStocks() async {
        let symbols = watchlistSymbols
        guard !symbols.isEmpty else { return }
        isLoadingStocks = true
        defer { isLoadingStocks = false }
        for s in symbols {
            await refreshStock(symbol: s)
        }
    }

    func refreshStock(symbol: String, range: String? = nil) async {
        let r = range ?? selectedStockRange
        let interval: String
        switch r {
        case "1d": interval = "5m"
        case "5d": interval = "15m"
        case "1mo", "3mo", "1y": interval = "1d"
        default: interval = "1wk"
        }
        if let data = try? await api.fetchStockChart(symbol: symbol, range: r, interval: interval) {
            stockCharts[symbol.uppercased()] = data
        }
    }

    // MARK: - Timers & Local Notifications

    private func loadTimers() {
        guard let data = UserDefaults.standard.data(forKey: timersDefaultsKey),
              let decoded = try? JSONDecoder().decode([CountdownTimerItem].self, from: data)
        else { return }
        timers = decoded
    }

    private func saveTimers() {
        if let data = try? JSONEncoder().encode(timers) {
            UserDefaults.standard.set(data, forKey: timersDefaultsKey)
        }
    }

    func addTimer(label: String, seconds: Int) {
        guard seconds > 0 else { return }
        let id = VaultMerge.newId()
        let end = Date().addingTimeInterval(TimeInterval(seconds))
        let item = CountdownTimerItem(
            id: id,
            label: label.isEmpty ? "Timer" : label,
            totalSeconds: seconds,
            endDate: end,
            remainingSeconds: seconds
        )
        timers.insert(item, at: 0)
        saveTimers()
        scheduleTimerNotification(item: item)
    }

    func toggleTimer(id: String) {
        guard let idx = timers.firstIndex(where: { $0.id == id }) else { return }
        var item = timers[idx]
        if item.isRunning {
            item.remainingSeconds = item.currentRemaining()
            item.endDate = nil
            UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["timer-\(id)"])
        } else {
            let secs = item.remainingSeconds > 0 ? item.remainingSeconds : item.totalSeconds
            item.remainingSeconds = secs
            item.endDate = Date().addingTimeInterval(TimeInterval(secs))
            scheduleTimerNotification(item: item)
        }
        timers[idx] = item
        saveTimers()
    }

    func resetTimer(id: String) {
        guard let idx = timers.firstIndex(where: { $0.id == id }) else { return }
        timers[idx].endDate = nil
        timers[idx].remainingSeconds = timers[idx].totalSeconds
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["timer-\(id)"])
        saveTimers()
    }

    func deleteTimer(id: String) {
        timers.removeAll { $0.id == id }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["timer-\(id)"])
        saveTimers()
    }

    private func scheduleTimerNotification(item: CountdownTimerItem) {
        guard let end = item.endDate else { return }
        let delay = max(1, end.timeIntervalSinceNow)
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = "Timer finished"
            content.body = item.label
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
            let req = UNNotificationRequest(identifier: "timer-\(item.id)", content: content, trigger: trigger)
            UNUserNotificationCenter.current().add(req)
        }
    }

    // MARK: - Alarms & World Clocks (Synced via Vault)

    var alarms: [[String: JsonValue]] {
        let raw = (doc["alarms"]?.arrayValue ?? []).compactMap { $0.objectValue }
        return raw.sorted { lhs, rhs in
            let lm = (lhs["hour"]?.intValue ?? 0) * 60 + (lhs["minute"]?.intValue ?? 0)
            let rm = (rhs["hour"]?.intValue ?? 0) * 60 + (rhs["minute"]?.intValue ?? 0)
            if lm != rm { return lm < rm }
            return (lhs["id"]?.stringValue ?? "") < (rhs["id"]?.stringValue ?? "")
        }
    }

    func addAlarm(hour: Int, minute: Int, label: String, days: [Int]) {
        let h = max(0, min(23, hour))
        let m = max(0, min(59, minute))
        let cleanDays = Array(Set(days.filter { $0 >= 1 && $0 <= 7 })).sorted()
        let nowMs = VaultMerge.currentEpochMs()
        let id = VaultMerge.newId(nowMs: nowMs)
        let row: JsonValue = .object([
            "id": .string(id),
            "hour": .int(h),
            "minute": .int(m),
            "enabled": .bool(true),
            "label": .string(label.trimmingCharacters(in: .whitespacesAndNewlines)),
            "days": .array(cleanDays.map { .int($0) }),
            "snoozeUntil": .null,
            "lastFiredAt": .null,
            "updatedAt": .int64(nowMs),
        ])
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var list = root["alarms"]?.arrayValue ?? []
            list.append(row)
            root["alarms"] = .array(list)
            let del = (root["deletedAlarmIds"]?.arrayValue ?? []).filter { $0.stringValue != id }
            root["deletedAlarmIds"] = .array(del)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
        scheduleAlarmNotifications(id: id, hour: h, minute: m, label: label, days: cleanDays)
    }

    func toggleAlarm(id: String) {
        let nowMs = VaultMerge.currentEpochMs()
        var nextEnabled = true
        var hour = 7
        var minute = 0
        var label = ""
        var days: [Int] = []

        mutateDoc { current in
            var root = current.objectValue ?? [:]
            let mapped = (root["alarms"]?.arrayValue ?? []).map { val -> JsonValue in
                guard var obj = val.objectValue, (obj["id"]?.stringValue ?? "") == id else { return val }
                let currentlyEnabled = obj["enabled"]?.boolValue != false
                nextEnabled = !currentlyEnabled
                hour = obj["hour"]?.intValue ?? 7
                minute = obj["minute"]?.intValue ?? 0
                label = obj["label"]?.stringValue ?? ""
                days = (obj["days"]?.arrayValue ?? []).compactMap { $0.intValue }
                obj["enabled"] = .bool(nextEnabled)
                if !nextEnabled {
                    obj["snoozeUntil"] = .null
                }
                obj["updatedAt"] = .int64(nowMs)
                return .object(obj)
            }
            root["alarms"] = .array(mapped)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }

        if nextEnabled {
            scheduleAlarmNotifications(id: id, hour: hour, minute: minute, label: label, days: days)
        } else {
            removeAlarmNotifications(id: id)
        }
    }

    func deleteAlarm(id: String) {
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            root["alarms"] = .array((root["alarms"]?.arrayValue ?? []).filter { ($0["id"]?.stringValue ?? "") != id })
            var del = root["deletedAlarmIds"]?.arrayValue ?? []
            if !del.contains(where: { $0.stringValue == id }) {
                del.append(.string(id))
            }
            root["deletedAlarmIds"] = .array(del)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
        removeAlarmNotifications(id: id)
    }

    private func removeAlarmNotifications(id: String) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { requests in
            let ids = requests
                .map(\.identifier)
                .filter { $0 == "alarm-\(id)" || $0.hasPrefix("alarm-\(id)-") }
            if !ids.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: ids)
            }
        }
    }

    private func scheduleAlarmNotifications(id: String, hour: Int, minute: Int, label: String, days: [Int]) {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                guard granted else {
                    self.showBanner("Enable notifications in iOS Settings for alarms.")
                    return
                }
                let pending = await center.pendingNotificationRequests()
                let staleIds = pending
                    .map(\.identifier)
                    .filter { $0 == "alarm-\(id)" || $0.hasPrefix("alarm-\(id)-") }
                if !staleIds.isEmpty {
                    center.removePendingNotificationRequests(withIdentifiers: staleIds)
                }
                let cleanLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
                let bodyText = cleanLabel.isEmpty ? "Alarm \(TimeFormatters.alarmTime(hour: hour, minute: minute))" : cleanLabel
                if days.isEmpty {
                    let content = UNMutableNotificationContent()
                    content.title = "Alarm"
                    content.body = bodyText
                    content.sound = .default
                    var comps = DateComponents()
                    comps.hour = hour
                    comps.minute = minute
                    let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
                    let req = UNNotificationRequest(identifier: "alarm-\(id)", content: content, trigger: trigger)
                    try? await center.add(req)
                } else {
                    for day in days {
                        let content = UNMutableNotificationContent()
                        content.title = "Alarm"
                        content.body = bodyText
                        content.sound = .default
                        var comps = DateComponents()
                        comps.weekday = day == 7 ? 1 : (day + 1)
                        comps.hour = hour
                        comps.minute = minute
                        let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: true)
                        let req = UNNotificationRequest(
                            identifier: "alarm-\(id)-\(day)",
                            content: content,
                            trigger: trigger
                        )
                        try? await center.add(req)
                    }
                }
            }
        }
    }

    var worldClocks: [[String: JsonValue]] {
        (doc["zones"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    func addWorldClock(label: String, zoneId: String) {
        let cleanZone = zoneId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanZone.isEmpty, TimeZone(identifier: cleanZone) != nil else {
            showBanner("Unknown timezone identifier.")
            return
        }
        let cleanLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
        let displayLabel = cleanLabel.isEmpty
            ? (cleanZone.split(separator: "/").last.map { String($0).replacingOccurrences(of: "_", with: " ") } ?? cleanZone)
            : cleanLabel
        let exists = worldClocks.contains {
            ($0["zoneId"]?.stringValue ?? "").lowercased() == cleanZone.lowercased()
        }
        if exists {
            showBanner("\(displayLabel) is already added.")
            return
        }
        let nowMs = VaultMerge.currentEpochMs()
        let id = VaultMerge.newId(nowMs: nowMs)
        let row: JsonValue = .object([
            "id": .string(id),
            "label": .string(displayLabel),
            "zoneId": .string(cleanZone),
        ])
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            var list = root["zones"]?.arrayValue ?? []
            list.append(row)
            root["zones"] = .array(list)
            let del = (root["deletedZoneIds"]?.arrayValue ?? []).filter { $0.stringValue != id }
            root["deletedZoneIds"] = .array(del)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    func deleteWorldClock(id: String) {
        let nowMs = VaultMerge.currentEpochMs()
        mutateDoc { current in
            var root = current.objectValue ?? [:]
            root["zones"] = .array((root["zones"]?.arrayValue ?? []).filter { ($0["id"]?.stringValue ?? "") != id })
            var del = root["deletedZoneIds"]?.arrayValue ?? []
            if !del.contains(where: { $0.stringValue == id }) {
                del.append(.string(id))
            }
            root["deletedZoneIds"] = .array(del)
            return VaultMerge.touchExported(.object(root), nowMs: nowMs)
        }
    }

    // MARK: - Network Monitor

    private func startNetworkMonitor() {
        pathMonitor.pathUpdateHandler = { [weak self] path in
            let offline = path.status != .satisfied
            Task { @MainActor [weak self] in
                guard let self else { return }
                let wasOffline = self.isOffline
                self.isOffline = offline
                if wasOffline && !offline && self.isDirty {
                    await self.syncNow(quiet: true)
                }
            }
        }
        pathMonitor.start(queue: monitorQueue)
    }
}
