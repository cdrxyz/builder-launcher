import BuilderCore
import SwiftUI

struct ChatView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme
    @Environment(\.openURL) private var openURL

    @State private var draft = ""
    @State private var showThreads = false

    private var messages: [[String: JsonValue]] {
        (store.currentChatThread?["messages"]?.arrayValue ?? []).compactMap { $0.objectValue }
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
                        ForEach(Array(messages.enumerated()), id: \.offset) { _, msg in
                            messageBubble(msg)
                        }
                    }

                    if store.isAskingAI {
                        HStack(spacing: 8) {
                            ProgressView().tint(theme.accent)
                            Text("Thinking…")
                                .font(theme.font(13))
                                .foregroundStyle(theme.muted)
                        }
                        .padding(.top, 4)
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
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

                Button(action: sendPrompt) {
                    Image(systemName: "paperplane.fill")
                        .foregroundStyle(theme.bg)
                        .frame(width: 38, height: 38)
                        .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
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
                .overlay(Capsule().strokeBorder(theme.line, lineWidth: 1))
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
        .background(isUser ? theme.surfaceAlt : theme.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(isUser ? theme.accent.opacity(0.35) : theme.line, lineWidth: 1)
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
                    ForEach(store.chatThreads, id: \.self) { thread in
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
