import BuilderCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

private struct BackupJsonDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    var data: Data

    init(data: Data = Data()) {
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

struct SettingsView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    // Account
    @State private var email = ""
    @State private var password = ""
    @State private var inviteCode = ""
    @State private var serverBase = AccountSession.defaultApiBase
    @State private var isSignUpMode = false
    @State private var authBusy = false
    @State private var authError = ""
    @State private var unlockPassword = ""
    @State private var pendingUpgrade: AppStore.PendingE2eeUpgrade? = nil
    @State private var upgradeBackupSaved = false
    @State private var upgradeRecoveryCopied = false
    @State private var upgradeBackupDoc = BackupJsonDocument()
    @State private var showingUpgradeBackupExporter = false
    @State private var showRecoveryForm = false
    @State private var recoveryKeyInput = ""
    @State private var recoveryNewPassword = ""

    // AI / Hermes
    @State private var provider = "HERMES"
    @State private var apiKey = ""
    @State private var model = ""
    @State private var hermesWebUrl = ""
    @State private var hermesBaseUrl = ""

    // Videos
    @State private var pipedResolver = ""

    // S3
    @State private var s3Endpoint = ""
    @State private var s3Bucket = ""
    @State private var s3AccessKey = ""
    @State private var s3SecretKey = ""
    @State private var s3EncryptionKey = ""

    // Appearance
    @State private var accentColorDraft: Color = Color(hex: 0x00FF41)

    private let accentPresets: [String] = [
        "#00FF41", "#F05232", "#007AFF", "#6750A4", "#FFB000", "#E84A5F", "#2BB3A3",
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                accountSection
                hermesAndAiSection
                videosSection
                s3BackupSection
                appearanceSection
            }
            .padding(14)
            .padding(.bottom, 32)
        }
        .onAppear(perform: loadFields)
        .fileExporter(
            isPresented: $showingUpgradeBackupExporter,
            document: upgradeBackupDoc,
            contentType: .json,
            defaultFilename: "builder-launcher-backup.json"
        ) { result in
            switch result {
            case .success:
                upgradeBackupSaved = true
                store.showBanner("Backup JSON saved")
            case .failure(let error):
                authError = error.localizedDescription
            }
        }
    }

    // MARK: - Account & Sync

    private var accountSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("Account & Vault Sync")

            if let session = store.session, session.isSignedIn {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("\(session.email)\(session.authVersion >= 2 ? (session.isVaultUnlocked ? " · E2EE" : " · locked") : "")")
                            .font(theme.font(15, weight: .semibold))
                            .foregroundStyle(theme.fg)
                        Text(session.apiBase)
                            .font(theme.mono(11))
                            .foregroundStyle(theme.muted)
                    }
                    Spacer()
                    Button("Sign Out") {
                        Task { await store.signOut() }
                    }
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.danger)
                }

                HStack(spacing: 10) {
                    Button("Sync Now") {
                        Task { await store.syncNow(quiet: false) }
                    }
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))

                    Button("Pull") {
                        Task { await store.pullVault(quiet: false) }
                    }
                    .font(theme.font(13, weight: .medium))
                    .foregroundStyle(theme.fg)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))

                    Spacer()
                }

                Toggle("Auto-sync edits", isOn: Binding(
                    get: { store.autoSyncEnabled },
                    set: { store.setAutoSync($0) }
                ))
                .tint(theme.accent)
                .font(theme.font(14))
                .foregroundStyle(theme.fg)

                Toggle("Sync AI credentials in vault", isOn: Binding(
                    get: { session.includeAi },
                    set: { store.setIncludeAiCredentials($0) }
                ))
                .tint(theme.accent)
                .font(theme.font(14))
                .foregroundStyle(theme.fg)

                if store.showRecoveryReminder && store.recoveryKeyBanner.isEmpty && !session.hasRecoveryKey {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Your private vault is now end-to-end encrypted. Save a recovery key — forgotten passwords cannot be reset without it.")
                            .font(theme.font(12, weight: .medium))
                            .foregroundStyle(theme.accent)
                        HStack(spacing: 12) {
                            Button("Generate Recovery Key") {
                                authBusy = true
                                authError = ""
                                Task {
                                    do {
                                        try await store.generateRecoveryKey()
                                    } catch {
                                        authError = error.localizedDescription
                                    }
                                    authBusy = false
                                }
                            }
                            .font(theme.font(12, weight: .semibold))
                            .foregroundStyle(theme.accent)
                            .disabled(authBusy)
                            Button("Later") {
                                store.showRecoveryReminder = false
                            }
                            .font(theme.font(12))
                            .foregroundStyle(theme.muted)
                        }
                    }
                    .padding(10)
                    .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))
                }

                if !store.recoveryKeyBanner.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Save this recovery key now (shown once):")
                            .font(theme.font(12, weight: .semibold))
                            .foregroundStyle(theme.accent)
                        Text(store.recoveryKeyBanner)
                            .font(theme.mono(12))
                            .foregroundStyle(theme.fg)
                            .textSelection(.enabled)
                        HStack(spacing: 12) {
                            Button("Copy Key") {
                                UIPasteboard.general.string = store.recoveryKeyBanner
                                store.showBanner("Recovery key copied")
                            }
                            .font(theme.font(12, weight: .semibold))
                            .foregroundStyle(theme.accent)
                            Button("Done") {
                                store.recoveryKeyBanner = ""
                            }
                            .font(theme.font(12))
                            .foregroundStyle(theme.muted)
                        }
                    }
                    .padding(10)
                    .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))
                }

                if session.authVersion >= 2 && session.isVaultUnlocked {
                    Button(session.hasRecoveryKey ? "Rotate Recovery Key" : "Generate Recovery Key") {
                        authBusy = true
                        authError = ""
                        Task {
                            do {
                                try await store.generateRecoveryKey()
                            } catch {
                                authError = error.localizedDescription
                            }
                            authBusy = false
                        }
                    }
                    .font(theme.font(13, weight: .medium))
                    .foregroundStyle(theme.accent)
                    .disabled(authBusy)
                } else if session.authVersion >= 2 {
                    Text("Private vault is end-to-end encrypted. Enter your password to unlock.")
                        .font(theme.font(12))
                        .foregroundStyle(theme.muted)
                    secureField("Password", text: $unlockPassword)
                    Button("Unlock Vault") {
                        authBusy = true
                        authError = ""
                        Task {
                            do {
                                try await store.unlockOrUpgradeVault(password: unlockPassword)
                                unlockPassword = ""
                            } catch {
                                authError = error.localizedDescription
                            }
                            authBusy = false
                        }
                    }
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.accent)
                    .disabled(authBusy)
                } else {
                    Text("Update your other devices first, then enable end-to-end private vault encryption.")
                        .font(theme.font(12))
                        .foregroundStyle(theme.muted)

                    if let upg = pendingUpgrade {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Complete both steps below before enabling end-to-end vault encryption:")
                                .font(theme.font(12, weight: .semibold))
                                .foregroundStyle(theme.accent)

                            Text("\(upgradeBackupSaved ? "[x]" : "[ ]") 1. Save a backup JSON copy of your vault")
                                .font(theme.font(12))
                                .foregroundStyle(theme.fg)
                            Button(upgradeBackupSaved ? "Save Backup JSON Again" : "Save Backup JSON") {
                                authError = ""
                                do {
                                    upgradeBackupDoc = BackupJsonDocument(data: try store.exportBackupJsonData())
                                    showingUpgradeBackupExporter = true
                                } catch {
                                    authError = error.localizedDescription
                                }
                            }
                            .font(theme.font(13, weight: .semibold))
                            .foregroundStyle(theme.accent)
                            .disabled(authBusy)

                            Text("\(upgradeRecoveryCopied ? "[x]" : "[ ]") 2. Copy and save your recovery key (passwords cannot be reset without it)")
                                .font(theme.font(12))
                                .foregroundStyle(theme.fg)
                            Text(upg.recoveryKey)
                                .font(theme.mono(12))
                                .foregroundStyle(theme.fg)
                                .textSelection(.enabled)
                            Button(upgradeRecoveryCopied ? "Copy Recovery Key Again" : "Copy Recovery Key") {
                                UIPasteboard.general.string = upg.recoveryKey
                                upgradeRecoveryCopied = true
                                store.showBanner("Recovery key copied")
                            }
                            .font(theme.font(13, weight: .semibold))
                            .foregroundStyle(theme.accent)
                            .disabled(authBusy)

                            secureField("Password", text: $unlockPassword)

                            HStack(spacing: 14) {
                                Button("Confirm & Enable E2EE") {
                                    authBusy = true
                                    authError = ""
                                    Task {
                                        do {
                                            try await store.completeE2eeUpgrade(password: unlockPassword, pending: upg)
                                            pendingUpgrade = nil
                                            upgradeBackupSaved = false
                                            upgradeRecoveryCopied = false
                                            unlockPassword = ""
                                        } catch {
                                            authError = error.localizedDescription
                                        }
                                        authBusy = false
                                    }
                                }
                                .font(theme.font(13, weight: .semibold))
                                .foregroundStyle(upgradeBackupSaved && upgradeRecoveryCopied ? theme.accent : theme.muted)
                                .disabled(authBusy || !upgradeBackupSaved || !upgradeRecoveryCopied)

                                Button("Cancel") {
                                    pendingUpgrade = nil
                                    upgradeBackupSaved = false
                                    upgradeRecoveryCopied = false
                                    unlockPassword = ""
                                }
                                .font(theme.font(13))
                                .foregroundStyle(theme.muted)
                                .disabled(authBusy)
                            }
                        }
                        .padding(10)
                        .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))
                    } else {
                        Button("Enable E2EE") {
                            authError = ""
                            do {
                                pendingUpgrade = try store.prepareE2eeUpgrade()
                                upgradeBackupSaved = false
                                upgradeRecoveryCopied = false
                            } catch {
                                authError = error.localizedDescription
                            }
                        }
                        .font(theme.font(13, weight: .semibold))
                        .foregroundStyle(theme.accent)
                        .disabled(authBusy)
                    }
                }
                if !authError.isEmpty {
                    Text(authError)
                        .font(theme.font(12))
                        .foregroundStyle(theme.danger)
                }
            } else {
                Picker("Auth", selection: $isSignUpMode) {
                    Text("Sign In").tag(false)
                    Text("Create Account").tag(true)
                }
                .pickerStyle(.segmented)

                field("Email", text: $email, keyboard: .emailAddress)
                secureField("Password", text: $password)
                if isSignUpMode {
                    field("Invite code", text: $inviteCode)
                }
                field("Server URL", text: $serverBase, keyboard: .URL)

                if !authError.isEmpty {
                    Text(authError)
                        .font(theme.font(12))
                        .foregroundStyle(theme.danger)
                }

                Button(action: submitAuth) {
                    HStack {
                        Spacer()
                        if authBusy {
                            ProgressView().tint(theme.onAccent)
                        } else {
                            Text(isSignUpMode ? "Create Account" : "Sign In")
                                .font(theme.font(14, weight: .semibold))
                                .foregroundStyle(theme.onAccent)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 10)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                }
                .disabled(authBusy)

                Button(showRecoveryForm ? "Hide Recovery" : "Recover with Recovery Key") {
                    showRecoveryForm.toggle()
                }
                .font(theme.font(12))
                .foregroundStyle(theme.muted)

                if showRecoveryForm {
                    field("Recovery key", text: $recoveryKeyInput)
                    secureField("New password", text: $recoveryNewPassword)
                    Button("Recover Account") {
                        authBusy = true
                        authError = ""
                        Task {
                            do {
                                try await store.recoverAccountWithKey(
                                    email: email,
                                    recoveryKey: recoveryKeyInput,
                                    newPassword: recoveryNewPassword,
                                    base: serverBase
                                )
                                recoveryKeyInput = ""
                                recoveryNewPassword = ""
                                showRecoveryForm = false
                            } catch {
                                authError = error.localizedDescription
                            }
                            authBusy = false
                        }
                    }
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.accent)
                    .disabled(authBusy)
                }
            }
        }
        .builderCard()
    }

    // MARK: - Hermes & AI

    private var hermesAndAiSection: some View {
        let resolved = HermesCore.hermesResolvedUrls(webUrl: hermesWebUrl, baseUrl: hermesBaseUrl)

        return VStack(alignment: .leading, spacing: 12) {
            sectionTitle("Hermes & AI")

            HStack {
                Text("Provider")
                    .font(theme.font(14))
                    .foregroundStyle(theme.fg)
                Spacer()
                Picker("Provider", selection: $provider) {
                    ForEach(ProviderOption.all) { opt in
                        Text(opt.label).tag(opt.id)
                    }
                }
                .tint(theme.accent)
                .onChange(of: provider) { _, next in
                    store.updateSetting("provider", value: .string(next))
                }
            }

            if provider == "HERMES" {
                field("Hermes Web UI URL (e.g. http://192.168.1.5:9119)", text: $hermesWebUrl, keyboard: .URL)
                    .onChange(of: hermesWebUrl) { _, next in
                        store.updateSetting("hermesWebUrl", value: .string(next))
                    }
                field("Hermes API Base URL (optional, auto :8642)", text: $hermesBaseUrl, keyboard: .URL)
                    .onChange(of: hermesBaseUrl) { _, next in
                        store.updateSetting("hermesBaseUrl", value: .string(next))
                    }

                if !resolved.apiBase.isEmpty || !resolved.webUrl.isEmpty {
                    VStack(alignment: .leading, spacing: 3) {
                        if !resolved.webUrl.isEmpty {
                            Text("Web UI: \(resolved.webUrl)")
                                .font(theme.mono(11))
                                .foregroundStyle(theme.muted)
                        }
                        if !resolved.apiBase.isEmpty {
                            Text("API Base: \(resolved.apiBase)")
                                .font(theme.mono(11))
                                .foregroundStyle(theme.muted)
                        }
                        if HermesCore.isLocalOrLanUrl(resolved.webUrl) || HermesCore.isLocalOrLanUrl(resolved.apiBase) {
                            Text("Direct LAN / Tailscale mode — connects straight from iPhone")
                                .font(theme.font(11, weight: .medium))
                                .foregroundStyle(theme.up)
                        }
                    }
                }

                HStack(spacing: 10) {
                    Button {
                        Task { await store.probeHermes() }
                    } label: {
                        HStack(spacing: 6) {
                            if store.isProbingHermes {
                                ProgressView().tint(theme.onAccent).scaleEffect(0.8)
                            }
                            Text("Test Hermes access")
                                .font(theme.font(13, weight: .semibold))
                        }
                        .foregroundStyle(theme.onAccent)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))
                    }
                    .disabled(store.isProbingHermes)

                    Spacer()
                }

                if let probe = store.hermesProbeResult {
                    Text(probe.message)
                        .font(theme.font(12, weight: .medium))
                        .foregroundStyle(probe.ok ? theme.up : theme.danger)
                }
            } else if ProviderOption.option(for: provider).needsBaseUrl {
                field("Base URL", text: $hermesBaseUrl, keyboard: .URL)
                    .onChange(of: hermesBaseUrl) { _, next in
                        store.updateSetting("hermesBaseUrl", value: .string(next))
                    }
            }

            secureField(provider == "HERMES" ? "Hermes Password / API Key (optional)" : "API Key", text: $apiKey)
                .onChange(of: apiKey) { _, next in
                    store.updateSetting("apiKey", value: .string(next))
                }

            field("Model override (optional)", text: $model)
                .onChange(of: model) { _, next in
                    store.updateSetting("model", value: .string(next))
                }
        }
        .builderCard()
    }

    // MARK: - Videos

    private var videosSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("Videos")

            Toggle("SponsorBlock auto-skip", isOn: Binding(
                get: { store.sponsorBlockEnabled },
                set: { store.updateSetting("sponsorBlockEnabled", value: .bool($0)) }
            ))
            .tint(theme.accent)
            .font(theme.font(14))
            .foregroundStyle(theme.fg)

            Toggle("Captions on by default", isOn: Binding(
                get: { store.captionsDefaultEnabled },
                set: { store.updateSetting("captionsEnabled", value: .bool($0)) }
            ))
            .tint(theme.accent)
            .font(theme.font(14))
            .foregroundStyle(theme.fg)

            field("Optional Piped resolver URL (https://…)", text: $pipedResolver, keyboard: .URL)
                .onChange(of: pipedResolver) { _, next in
                    store.updateSetting("videoResolverUrl", value: .string(next))
                }
        }
        .builderCard()
    }

    // MARK: - Encrypted S3 Backup

    private var s3BackupSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("Encrypted S3 Backup (Keychain Only)")
            Text("AES-256-GCM (BLB1). Signed directly with AWS SigV4 from iPhone — no Builder account required. Credentials stay in iOS Keychain.")
                .font(theme.font(12))
                .foregroundStyle(theme.muted)

            field("S3 Endpoint (https://…)", text: $s3Endpoint, keyboard: .URL)
            field("Bucket", text: $s3Bucket)
            field("Access Key", text: $s3AccessKey)
            secureField("Secret Key", text: $s3SecretKey)
            secureField("Encryption Passphrase", text: $s3EncryptionKey)

            HStack(spacing: 10) {
                Button("Save Keys") {
                    saveS3()
                }
                .font(theme.font(13, weight: .medium))
                .foregroundStyle(theme.fg)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))

                Button("S3 Push") {
                    saveS3()
                    Task { await store.s3Push() }
                }
                .font(theme.font(13, weight: .semibold))
                .foregroundStyle(theme.onAccent)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))

                Button("S3 Pull") {
                    saveS3()
                    Task { await store.s3Pull() }
                }
                .font(theme.font(13, weight: .medium))
                .foregroundStyle(theme.accent)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))

                Spacer()
            }
        }
        .builderCard()
    }

    // MARK: - Appearance

    private var appearanceSection: some View {
        let currentTheme = store.theme.uiTheme
        let currentTone = store.theme.uiTone

        return VStack(alignment: .leading, spacing: 12) {
            sectionTitle("Appearance")

            VStack(alignment: .leading, spacing: 6) {
                Text("Theme")
                    .font(theme.font(13, weight: .medium))
                    .foregroundStyle(theme.muted)
                Picker("Theme", selection: Binding(
                    get: { currentTheme },
                    set: { next in
                        store.selectUiTheme(next)
                        let defHex = next.defaultAccentHex(tone: next.defaultTone)
                        if let rgb = ThemeCore.parseHexRgb(defHex) {
                            accentColorDraft = Color(hex: rgb)
                        }
                    }
                )) {
                    ForEach(BuilderUiTheme.allCases, id: \.self) { item in
                        Text(item.displayName).tag(item)
                    }
                }
                .pickerStyle(.segmented)
                Text(currentTheme.blurb)
                    .font(theme.font(12))
                    .foregroundStyle(theme.muted)
            }

            HStack {
                Text("Tone")
                    .font(theme.font(14))
                    .foregroundStyle(theme.fg)
                Spacer()
                Picker("Tone", selection: Binding(
                    get: { currentTone },
                    set: { next in
                        store.selectUiTone(next)
                        let defHex = currentTheme.defaultAccentHex(tone: next)
                        if let rgb = ThemeCore.parseHexRgb(defHex) {
                            accentColorDraft = Color(hex: rgb)
                        }
                    }
                )) {
                    ForEach(BuilderUiTone.allCases, id: \.self) { tone in
                        Text(tone.displayName).tag(tone)
                    }
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 190)
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    ColorPicker("Accent Color", selection: $accentColorDraft, supportsOpacity: false)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)
                        .onChange(of: accentColorDraft) { _, next in
                            let hex = hexFromColor(next)
                            if !hex.isEmpty && hex != store.customAccentHex {
                                store.setCustomAccentHex(hex)
                            }
                        }

                    Button("Reset") {
                        store.resetAccentHex()
                        if let rgb = ThemeCore.parseHexRgb(currentTheme.defaultAccentHex(tone: currentTone)) {
                            accentColorDraft = Color(hex: rgb)
                        }
                    }
                    .font(theme.font(12, weight: .medium))
                    .foregroundStyle(theme.muted)
                }

                HStack(spacing: 10) {
                    ForEach(accentPresets, id: \.self) { hex in
                        if let rgb = ThemeCore.parseHexRgb(hex) {
                            let isSelected = store.customAccentHex == hex
                            Button {
                                accentColorDraft = Color(hex: rgb)
                                store.setCustomAccentHex(hex)
                            } label: {
                                Circle()
                                    .fill(Color(hex: rgb))
                                    .frame(width: 24, height: 24)
                                    .overlay(
                                        Circle()
                                            .strokeBorder(isSelected ? theme.fg : Color.clear, lineWidth: 2)
                                    )
                            }
                        }
                    }
                    Spacer()
                }
            }
        }
        .builderCard()
    }

    // MARK: - Helpers

    private func sectionTitle(_ title: String) -> some View {
        Text(theme.isMaterial ? title : title.uppercased())
            .font(theme.font(theme.isMaterial ? 14 : 12, weight: theme.isMaterial ? .medium : .semibold))
            .foregroundStyle(theme.isMaterial ? theme.accent : theme.muted)
    }

    private func field(_ placeholder: String, text: Binding<String>, keyboard: UIKeyboardType = .default) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .font(theme.font(14))
            .foregroundStyle(theme.fg)
            .keyboardType(keyboard)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(theme.line, lineWidth: 1))
    }

    private func secureField(_ placeholder: String, text: Binding<String>) -> some View {
        SecureField(placeholder, text: text)
            .textFieldStyle(.plain)
            .font(theme.font(14))
            .foregroundStyle(theme.fg)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(theme.line, lineWidth: 1))
    }

    private func loadFields() {
        let s = store.settingsDict
        provider = (s["provider"]?.stringValue ?? "HERMES").uppercased()
        apiKey = s["apiKey"]?.stringValue ?? ""
        model = s["model"]?.stringValue ?? ""
        hermesWebUrl = s["hermesWebUrl"]?.stringValue ?? ""
        hermesBaseUrl = s["hermesBaseUrl"]?.stringValue ?? ""
        pipedResolver = store.pipedResolverUrl
        serverBase = store.session?.apiBase ?? AccountSession.defaultApiBase

        let activeHex = store.customAccentHex.isEmpty
            ? store.theme.uiTheme.defaultAccentHex(tone: store.theme.uiTone)
            : store.customAccentHex
        if let rgb = ThemeCore.parseHexRgb(activeHex) {
            accentColorDraft = Color(hex: rgb)
        }

        s3Endpoint = store.s3.endpoint
        s3Bucket = store.s3.bucket
        s3AccessKey = store.s3.accessKey
        s3SecretKey = store.s3.secretKey
        s3EncryptionKey = store.s3.encryptionKey
    }

    private func saveS3() {
        let creds = S3Credentials(
            endpoint: s3Endpoint,
            bucket: s3Bucket,
            accessKey: s3AccessKey,
            secretKey: s3SecretKey,
            encryptionKey: s3EncryptionKey
        )
        store.saveS3Credentials(creds)
    }

    private func hexFromColor(_ color: Color) -> String {
        let uiColor = UIColor(color)
        var r: CGFloat = 0
        var g: CGFloat = 0
        var b: CGFloat = 0
        var a: CGFloat = 0
        guard uiColor.getRed(&r, green: &g, blue: &b, alpha: &a) else {
            return ""
        }
        let ri = Int((max(0, min(1, r)) * 255.0).rounded())
        let gi = Int((max(0, min(1, g)) * 255.0).rounded())
        let bi = Int((max(0, min(1, b)) * 255.0).rounded())
        return String(format: "#%02X%02X%02X", ri, gi, bi)
    }

    private func submitAuth() {
        authError = ""
        authBusy = true
        Task {
            do {
                if isSignUpMode {
                    try await store.signUp(email: email, password: password, code: inviteCode, base: serverBase)
                } else {
                    try await store.signIn(email: email, password: password, base: serverBase)
                }
                password = ""
            } catch {
                authError = error.localizedDescription
            }
            authBusy = false
        }
    }
}
