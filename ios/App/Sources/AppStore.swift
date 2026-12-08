import BuilderCore
import Foundation
import Network
import SwiftUI
import UserNotifications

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

    let api: ApiClient = ApiClient()
    let media: MediaManager = MediaManager()

    private let pathMonitor = NWPathMonitor()
    private let monitorQueue = DispatchQueue(label: "xyz.cdr.builderlauncher.network")
    private var syncDebounceTask: Task<Void, Never>?
    private var bannerTask: Task<Void, Never>?
    private let timersDefaultsKey = "builder_countdown_timers_v1"
    private let autoSyncDefaultsKey = "builder_auto_sync_v1"

    init() {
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

    var useFahrenheit: Bool {
        let unit = (settingsDict["tempUnit"]?.stringValue ?? settingsDict["weatherUnit"]?.stringValue ?? "C").uppercased()
        return unit == "F"
    }

    var sponsorBlockEnabled: Bool {
        settingsDict["sponsorBlock"]?.boolValue ?? true
    }

    var captionsDefaultEnabled: Bool {
        settingsDict["captions"]?.boolValue ?? true
    }

    var pipedResolverUrl: String {
        settingsDict["videoResolver"]?.stringValue ?? ""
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
        guard FileManager.default.fileExists(atPath: url.path),
              let data = try? Data(contentsOf: url),
              let parsed = try? JsonValue.parse(data),
              case .object = parsed
        else {
            doc = VaultMerge.emptyDoc()
            return
        }
        doc = parsed
    }

    private func saveLocalVault() {
        let url = vaultFileUrl
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try doc.encodeData(sortedKeys: true)
            try data.write(to: url, options: .atomic)
        } catch {
            // Keep running even if disk write fails transiently.
        }
    }

    func mutateDoc(_ transform: (JsonValue) -> JsonValue) {
        doc = transform(doc)
        isDirty = true
        saveLocalVault()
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

    func pullVault(quiet: Bool = false) async {
        guard session?.isSignedIn == true, !isOffline else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let res = try await api.getVault()
            if let remote = res.document {
                let merged = VaultMerge.joinDocs(local: doc, remote: remote)
                if !jsonEqual(merged, doc) {
                    doc = merged
                    saveLocalVault()
                }
            }
            lastSyncedAt = Date()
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
        isSyncing = true
        defer { isSyncing = false }
        do {
            let includeAi = session?.includeAi ?? false
            var payload = VaultMerge.slimDoc(doc)
            if !includeAi {
                payload = VaultMerge.stripAiCredentials(payload)
            }
            let res = try await api.putVault(payload)
            let merged = VaultMerge.joinDocs(local: doc, remote: res.document)
            doc = merged
            isDirty = false
            saveLocalVault()
            lastSyncedAt = Date()
            if !quiet {
                showBanner("Vault synced (rev \(res.revision))")
            }
        } catch {
            if !quiet {
                showBanner("Sync failed: \(error.localizedDescription)")
            }
        }
    }

    func signIn(email: String, password: String, base: String) async throws {
        let next = try await api.login(email: email, password: password, base: base)
        session = next
        api.session = next
        KeychainStore.saveSession(next)
        await syncNow(quiet: false)
    }

    func signUp(email: String, password: String, code: String, base: String) async throws {
        let next = try await api.signup(email: email, password: password, code: code, base: base)
        session = next
        api.session = next
        KeychainStore.saveSession(next)
        await syncNow(quiet: false)
    }

    func signOut() async {
        await api.logout()
        session = nil
        api.session = nil
        KeychainStore.clearSession()
        showBanner("Signed out")
    }

    func setIncludeAiCredentials(_ include: Bool) {
        guard var current = session else { return }
        current.includeAi = include
        session = current
        api.session = current
        KeychainStore.saveSession(current)
    }

    func saveS3Credentials(_ creds: S3Credentials) {
        s3 = creds
        KeychainStore.saveS3(creds)
        showBanner("S3 credentials saved in Keychain")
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
            let plain = try slim.encodeData(sortedKeys: true)
            let blob = try BackupCrypto.encryptBackup(plain, passphrase: s3.encryptionKey)
            try await api.s3Put(creds: s3, encryptedBlob: blob)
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
            let blob = try await api.s3Get(creds: s3)
            let plain = try BackupCrypto.decryptBackup(blob, passphrase: s3.encryptionKey)
            let remote = try JsonValue.parse(plain)
            doc = VaultMerge.joinDocs(local: doc, remote: remote)
            saveLocalVault()
            showBanner("Encrypted S3 backup merged")
        } catch {
            showBanner("S3 pull failed: \(error.localizedDescription)")
        }
    }

    // MARK: - Tasks & Notes

    var openTasks: [[String: JsonValue]] { VaultMerge.openTodos(doc) }
    var doneTasks: [[String: JsonValue]] { VaultMerge.doneTodos(doc) }
    var notes: [[String: JsonValue]] { VaultMerge.notesOf(doc) }

    func addTask(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        mutateDoc { VaultMerge.addTask($0, text: trimmed) }
    }

    func toggleTask(id: String) {
        mutateDoc { VaultMerge.toggleTask($0, id: id) }
    }

    func editTask(id: String, text: String) {
        mutateDoc { VaultMerge.editTask($0, id: id, text: text) }
    }

    func deleteItem(id: String) {
        mutateDoc { VaultMerge.deleteItem($0, id: id) }
    }

    func addNote(title: String) -> String {
        let nowMs = VaultMerge.currentEpochMs()
        let newNoteId = VaultMerge.newId(nowMs: nowMs)
        mutateDoc { VaultMerge.addNote($0, title: title, nowMs: nowMs) }
        return newNoteId
    }

    func updateNote(id: String, text: String) {
        mutateDoc { VaultMerge.updateNote($0, id: id, text: text) }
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
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["habit-\(id)"])
    }

    func daySlotMs(daysAgo: Int = 0) -> Int64 {
        let cal = Calendar.current
        let todayStart = cal.startOfDay(for: Date())
        let target = cal.date(byAdding: .day, value: -daysAgo, to: todayStart) ?? todayStart
        return Int64((target.timeIntervalSince1970 * 1000.0).rounded())
    }

    func isHabitDone(habitId: String, daysAgo: Int = 0) -> Bool {
        let slot = daySlotMs(daysAgo: daysAgo)
        let cal = Calendar.current
        for mark in habitMarks {
            guard (mark["habitId"]?.stringValue ?? "") == habitId,
                  mark["done"]?.boolValue == true,
                  let markSlot = mark["slotAt"]?.int64Value
            else { continue }
            if markSlot == slot { return true }
            let d1 = Date(timeIntervalSince1970: Double(markSlot) / 1000.0)
            let d2 = Date(timeIntervalSince1970: Double(slot) / 1000.0)
            if cal.isDate(d1, inSameDayAs: d2) { return true }
        }
        return false
    }

    func toggleHabitToday(habitId: String) {
        let slot = daySlotMs(daysAgo: 0)
        mutateDoc { VaultMerge.toggleHabitCompletion($0, habitId: habitId, slotAt: slot) }
    }

    func scheduleHabitReminder(habit: [String: JsonValue]) {
        let id = habit["id"]?.stringValue ?? ""
        let name = habit["name"]?.stringValue ?? "Habit"
        let minute = habit["times"]?[0]?.intValue ?? CommandCore.defaultHabitMinute
        guard !id.isEmpty else { return }

        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = "Builder Habit"
            content.body = name
            content.sound = .default
            var comps = DateComponents()
            comps.hour = minute / 60
            comps.minute = minute % 60
            let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: true)
            let req = UNNotificationRequest(identifier: "habit-\(id)", content: content, trigger: trigger)
            UNUserNotificationCenter.current().add(req)
        }
        showBanner("Daily reminder set for \(CommandCore.formatHabitMinute(minute))")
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
        mutateDoc { VaultMerge.deleteChannel($0, channelId: channelId) }
        channelFeedVideos.removeAll { v in
            subscribedChannels.allSatisfy { ($0["title"]?.stringValue ?? "") != v.author }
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
                "lastPlayedAt": .int64(nowMs),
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
        let city = settingsDict["weatherCity"]?.stringValue ?? "San Francisco"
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
        updateSetting("weatherCity", value: .string(city.label))
        updateSetting("weatherLat", value: .number(city.lat))
        updateSetting("weatherLon", value: .number(city.lon))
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
