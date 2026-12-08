import BuilderCore
import SwiftUI
import UIKit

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
    }

    // MARK: - Account & Sync

    private var accountSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("Account & Vault Sync")

            if let session = store.session, session.isSignedIn {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(session.email)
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
                    .foregroundStyle(theme.bg)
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
                            ProgressView().tint(theme.bg)
                        } else {
                            Text(isSignUpMode ? "Create Account" : "Sign In")
                                .font(theme.font(14, weight: .semibold))
                                .foregroundStyle(theme.bg)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 10)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                }
                .disabled(authBusy)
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
                                ProgressView().tint(theme.bg).scaleEffect(0.8)
                            }
                            Text("Test Hermes access")
                                .font(theme.font(13, weight: .semibold))
                        }
                        .foregroundStyle(theme.bg)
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
                set: { store.updateSetting("sponsorBlock", value: .bool($0)) }
            ))
            .tint(theme.accent)
            .font(theme.font(14))
            .foregroundStyle(theme.fg)

            Toggle("Captions on by default", isOn: Binding(
                get: { store.captionsDefaultEnabled },
                set: { store.updateSetting("captions", value: .bool($0)) }
            ))
            .tint(theme.accent)
            .font(theme.font(14))
            .foregroundStyle(theme.fg)

            field("Optional Piped resolver URL (https://…)", text: $pipedResolver, keyboard: .URL)
                .onChange(of: pipedResolver) { _, next in
                    store.updateSetting("videoResolver", value: .string(next))
                }
        }
        .builderCard()
    }

    // MARK: - Encrypted S3 Backup

    private var s3BackupSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionTitle("Encrypted S3 Backup (Keychain Only)")
            Text("AES-256-GCM (BLB1). Credentials stay in iOS Keychain and are never synced in your vault.")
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
                .foregroundStyle(theme.bg)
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
                    set: { store.selectUiTheme($0) }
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
                    set: { store.selectUiTone($0) }
                )) {
                    ForEach(BuilderUiTone.allCases, id: \.self) { tone in
                        Text(tone.displayName).tag(tone)
                    }
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 190)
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
        pipedResolver = s["videoResolver"]?.stringValue ?? ""
        serverBase = store.session?.apiBase ?? AccountSession.defaultApiBase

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
