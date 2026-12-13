import BuilderCore
import SwiftUI

struct ChatView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme
    @Environment(\.openURL) private var openURL

    @State private var draft = ""
    @State private var showThreads = false
    @State private var clarifyReply = ""

    private struct IndexedChatMessage: Identifiable {
        let id: String
        let message: [String: JsonValue]
    }

    private var messages: [[String: JsonValue]] {
        (store.currentChatThread?["messages"]?.arrayValue ?? []).compactMap { $0.objectValue }
    }

    private var indexedMessages: [IndexedChatMessage] {
        let threadId = store.currentChatThread?["id"]?.stringValue ?? store.activeChatId
        return messages.enumerated().map { idx, msg in
            let role = msg["role"]?.stringValue ?? ""
            return IndexedChatMessage(id: "\(threadId)-\(idx)-\(role)", message: msg)
        }
    }

    private var hermesWebUrl: String {
        let resolved = HermesCore.hermesResolvedUrls(
            webUrl: store.settingsDict["hermesWebUrl"]?.stringValue ?? "",
            baseUrl: store.settingsDict["hermesBaseUrl"]?.stringValue ?? ""
        )
        return resolved.webUrl
    }

    var body: some View {
        VStack(spacing: 0) {
            chatHeader
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if messages.isEmpty {
                        Text("Ask anything. Configure Hermes (direct LAN/Tailscale) or a cloud AI provider in Settings.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                            .padding(.top, 20)
                    } else {
                        ForEach(indexedMessages) { entry in
                            messageBubble(entry.message)
                        }
                    }

                    if store.isAskingAI {
                        VStack(alignment: .leading, spacing: 10) {
                            if !store.hermesActivity.isEmpty || store.hermesPendingApproval != nil || store.hermesPendingClarify != nil {
                                hermesLiveActivityView
                            }
                            if !store.hermesStreamDraft.isEmpty {
                                Text(store.hermesStreamDraft)
                                    .font(theme.font(14))
                                    .foregroundStyle(theme.fg)
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))
                            } else if store.hermesActivity.isEmpty && store.hermesPendingApproval == nil && store.hermesPendingClarify == nil {
                                HStack(spacing: 8) {
                                    ProgressView().tint(theme.accent)
                                    Text("Thinking…")
                                        .font(theme.font(13))
                                        .foregroundStyle(theme.muted)
                                }
                                .padding(.top, 4)
                            }
                        }
                    }
                }
                .padding(14)
            }

            HStack(spacing: 10) {
                TextField("Ask AI / Hermes…", text: $draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(theme.font(14))
                    .foregroundStyle(theme.fg)
                    .lineLimit(1...4)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous)
                            .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
                    )

                Button(action: sendPrompt) {
                    Image(systemName: "paperplane.fill")
                        .foregroundStyle(theme.onAccent)
                        .frame(width: 38, height: 38)
                        .background(theme.accent, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
                }
                .disabled(store.isAskingAI || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(12)
            .background(theme.surfaceAlt)
            .overlay(alignment: .top) {
                Rectangle().fill(theme.line).frame(height: 1)
            }
        }
        .sheet(isPresented: $showThreads) {
            threadsSheet
                .presentationDetents([.medium])
                .environment(\.builderTheme, theme)
        }
    }

    private var hermesLiveActivityView: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !store.hermesActivity.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(store.hermesActivity) { item in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(item.kind == "tool" ? (item.running ? "●" : (item.isError ? "!" : "✓")) : (item.kind == "reasoning" ? "…" : (item.isError ? "×" : "✓")))
                                    .font(theme.font(12, weight: .bold))
                                    .foregroundStyle(item.isError ? theme.danger : theme.accent)
                                Text(item.kind == "reasoning" ? "Reasoning" : (item.kind == "interim" ? "Note" : item.title))
                                    .font(theme.font(12, weight: .semibold))
                                    .foregroundStyle(theme.fg)
                                if !item.summary.isEmpty {
                                    Text(item.summary)
                                        .font(theme.mono(11))
                                        .foregroundStyle(theme.muted)
                                        .lineLimit(1)
                                }
                                Spacer()
                                if let dur = item.durationSec, dur >= 0 {
                                    Text(dur < 10 ? String(format: "%.1fs", dur) : "\(Int(dur))s")
                                        .font(theme.mono(11))
                                        .foregroundStyle(theme.muted)
                                }
                            }
                            if !item.detail.isEmpty {
                                Text(String(item.detail.prefix(200)))
                                    .font(theme.font(11))
                                    .foregroundStyle(theme.muted)
                                    .padding(.leading, 16)
                            }
                        }
                    }
                }
                .padding(10)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous)
                        .strokeBorder(theme.line, lineWidth: 1)
                )
            }

            if let approval = store.hermesPendingApproval {
                VStack(alignment: .leading, spacing: 8) {
                    Text("APPROVAL REQUIRED")
                        .font(theme.font(11, weight: .bold))
                        .foregroundStyle(theme.accent)
                    if !approval.command.isEmpty {
                        Text(approval.command)
                            .font(theme.mono(12))
                            .foregroundStyle(theme.fg)
                            .padding(8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(theme.bg, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    }
                    if !approval.description.isEmpty {
                        Text(approval.description)
                            .font(theme.font(13))
                            .foregroundStyle(theme.muted)
                    }
                    HStack(spacing: 8) {
                        ForEach([("once", "Allow once"), ("session", "Session"), ("always", "Always"), ("deny", "Deny")], id: \.0) { choice, label in
                            Button(label) {
                                Task { await store.respondHermesApproval(choice) }
                            }
                            .font(theme.font(12, weight: .semibold))
                            .foregroundStyle(choice == "once" ? theme.onAccent : (choice == "deny" ? theme.danger : theme.fg))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(choice == "once" ? theme.accent : theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                            .disabled(store.isRespondingHermesAction)
                        }
                    }
                }
                .padding(10)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous)
                        .strokeBorder(theme.accent, lineWidth: 1)
                )
            }

            if let clarify = store.hermesPendingClarify {
                VStack(alignment: .leading, spacing: 8) {
                    Text("HERMES ASKS")
                        .font(theme.font(11, weight: .bold))
                        .foregroundStyle(theme.accent)
                    Text(clarify.question)
                        .font(theme.font(13))
                        .foregroundStyle(theme.fg)
                    if !clarify.choices.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(clarify.choices, id: \.self) { choice in
                                    Button(choice) {
                                        Task { await store.respondHermesClarify(choice) }
                                    }
                                    .font(theme.font(12, weight: .medium))
                                    .foregroundStyle(theme.accent)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 6)
                                    .background(theme.surfaceAlt, in: Capsule())
                                    .disabled(store.isRespondingHermesAction)
                                }
                            }
                        }
                    }
                    HStack(spacing: 8) {
                        TextField("Reply to Hermes…", text: $clarifyReply)
                            .textFieldStyle(.plain)
                            .font(theme.font(13))
                            .foregroundStyle(theme.fg)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(theme.bg, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        Button("Reply") {
                            let answer = clarifyReply.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !answer.isEmpty else { return }
                            clarifyReply = ""
                            Task { await store.respondHermesClarify(answer) }
                        }
                        .font(theme.font(12, weight: .semibold))
                        .foregroundStyle(theme.accent)
                        .disabled(store.isRespondingHermesAction || clarifyReply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .padding(10)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous)
                        .strokeBorder(theme.accent, lineWidth: 1)
                )
            }
        }
    }

    private var chatHeader: some View {
        HStack(spacing: 10) {
            Button {
                showThreads = true
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "bubble.left.and.bubble.right")
                    Text("Threads (\(store.chatThreads.count))")
                }
                .font(theme.font(12, weight: .medium))
                .foregroundStyle(theme.fg)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(theme.surface, in: Capsule())
                .overlay(Capsule().strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1))
            }

            Button {
                store.createNewChat()
            } label: {
                Image(systemName: "square.and.pencil")
                    .font(.subheadline)
                    .foregroundStyle(theme.accent)
            }

            Spacer()

            if !hermesWebUrl.isEmpty {
                Button {
                    let latestPrompt = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        ? (messages.last(where: { $0["role"]?.stringValue == "user" })?["content"]?.stringValue ?? "")
                        : draft
                    let handoff = HermesCore.hermesWebUrlWithPrompt(hermesWebUrl, prompt: latestPrompt)
                    if let url = URL(string: handoff) {
                        openURL(url)
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "arrow.up.right.square")
                        Text("Open in Hermes")
                    }
                    .font(theme.font(12, weight: .semibold))
                    .foregroundStyle(theme.accent)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(theme.surfaceAlt)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.line).frame(height: 1)
        }
    }

    private func messageBubble(_ msg: [String: JsonValue]) -> some View {
        let isUser = (msg["role"]?.stringValue ?? "") == "user"
        let content = msg["content"]?.stringValue ?? ""

        return VStack(alignment: .leading, spacing: 6) {
            Text(isUser ? "You" : "Assistant")
                .font(theme.mono(11, weight: .semibold))
                .foregroundStyle(isUser ? theme.accent : theme.muted)

            if let attributed = try? AttributedString(
                markdown: content,
                options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
            ) {
                Text(attributed)
                    .font(theme.font(14))
                    .foregroundStyle(theme.fg)
                    .textSelection(.enabled)
            } else {
                Text(content)
                    .font(theme.font(14))
                    .foregroundStyle(theme.fg)
                    .textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(
            isUser ? theme.surfaceAlt : theme.surface,
            in: RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                .strokeBorder(
                    isUser ? theme.accent.opacity(0.35) : (theme.showsCardBorder ? theme.line : Color.clear),
                    lineWidth: 1
                )
        )
    }

    private var threadsSheet: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Conversations")
                        .font(theme.font(18, weight: .semibold))
                        .foregroundStyle(theme.fg)
                    Spacer()
                    Button("New") {
                        store.createNewChat()
                        showThreads = false
                    }
                    .foregroundStyle(theme.accent)
                }
                .padding(.horizontal, 16)
                .padding(.top, 16)

                List {
                    ForEach(store.chatThreads, id: \.stableId) { thread in
                        let id = thread["id"]?.stringValue ?? ""
                        let title = thread["title"]?.stringValue ?? "Chat"
                        let updated = thread["updatedAt"]?.int64Value ?? 0
                        Button {
                            store.activeChatId = id
                            showThreads = false
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(title)
                                        .font(theme.font(14, weight: .medium))
                                        .foregroundStyle(theme.fg)
                                        .lineLimit(1)
                                    Text(TimeFormatters.shortDateTime(updated))
                                        .font(theme.mono(11))
                                        .foregroundStyle(theme.muted)
                                }
                                Spacer()
                            }
                        }
                        .listRowBackground(theme.bg)
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                store.deleteChat(id: id)
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                        }
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
        }
    }

    private func sendPrompt() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        Task { await store.sendChatMessage(text) }
    }
}
