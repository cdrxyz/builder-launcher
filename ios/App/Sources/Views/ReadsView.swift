import BuilderCore
import SwiftUI

struct ReadsListView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    @Environment(\.builderTheme) private var theme

    @State private var urlInput = ""
    @State private var isSaving = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                TextField("Paste article URL…", text: $urlInput)
                    .textFieldStyle(.plain)
                    .font(theme.font(14))
                    .foregroundStyle(theme.fg)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onSubmit(saveUrl)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

                Button(action: saveUrl) {
                    if isSaving {
                        ProgressView().tint(theme.bg)
                    } else {
                        Text("Save")
                            .font(theme.font(14, weight: .semibold))
                            .foregroundStyle(theme.bg)
                    }
                }
                .frame(minWidth: 58, minHeight: 38)
                .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                .disabled(isSaving)
            }
            .padding(14)

            List {
                if store.savedArticles.isEmpty {
                    Text("No saved articles yet. Paste any public web article URL above.")
                        .font(theme.font(14))
                        .foregroundStyle(theme.muted)
                        .listRowBackground(theme.bg)
                } else {
                    ForEach(store.savedArticles, id: \.self) { article in
                        let id = article["id"]?.stringValue ?? ""
                        let title = article["title"]?.stringValue ?? "Article"
                        let pub = article["publication"]?.stringValue ?? ""
                        let text = article["text"]?.stringValue ?? ""
                        let durMs = ArticleAudioCore.speechDurationMs(text)

                        Button {
                            store.navigate(to: .articleDetail(id))
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(title)
                                    .font(theme.font(15, weight: .semibold))
                                    .foregroundStyle(theme.fg)
                                    .lineLimit(2)
                                HStack(spacing: 8) {
                                    if !pub.isEmpty {
                                        Text(pub)
                                            .font(theme.font(12))
                                            .foregroundStyle(theme.muted)
                                    }
                                    if durMs > 0 {
                                        Text("\(max(1, durMs / 60_000)) min")
                                            .font(theme.mono(11))
                                            .foregroundStyle(theme.accent)
                                    }
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        .listRowBackground(theme.bg)
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                store.deleteArticle(id: id)
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                        }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
    }

    private func saveUrl() {
        let trimmed = urlInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        isSaving = true
        Task {
            await store.saveArticle(fromUrl: trimmed)
            urlInput = ""
            isSaving = false
        }
    }
}

struct ArticleDetailView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    let articleId: String
    @Environment(\.builderTheme) private var theme

    private var article: [String: JsonValue]? {
        store.savedArticles.first(where: { ($0["id"]?.stringValue ?? "") == articleId })
    }

    private var isActiveArticle: Bool {
        media.kind == .article && media.activeArticleId == articleId
    }

    var body: some View {
        VStack(spacing: 0) {
            if let article {
                ttsBar(article)
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Text(article["title"]?.stringValue ?? "Article")
                            .font(theme.font(22, weight: .bold))
                            .foregroundStyle(theme.fg)

                        if let pub = article["publication"]?.stringValue, !pub.isEmpty {
                            Text(pub)
                                .font(theme.font(13, weight: .medium))
                                .foregroundStyle(theme.accent)
                        }

                        Divider().overlay(theme.line)

                        Text(article["text"]?.stringValue ?? "")
                            .font(theme.font(16))
                            .foregroundStyle(theme.fg)
                            .lineSpacing(6)
                            .textSelection(.enabled)
                    }
                    .padding(18)
                    .padding(.bottom, 32)
                }
            } else {
                Text("Article not found.")
                    .font(theme.font(15))
                    .foregroundStyle(theme.muted)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private func ttsBar(_ article: [String: JsonValue]) -> some View {
        VStack(spacing: 6) {
            HStack(spacing: 10) {
                Button {
                    if isActiveArticle {
                        media.togglePlayPause()
                    } else {
                        store.listenArticle(article)
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: (isActiveArticle && media.isPlaying) ? "pause.fill" : "play.fill")
                        Text((isActiveArticle && media.isPlaying) ? "Pause" : "Listen")
                            .font(theme.font(13, weight: .semibold))
                    }
                    .foregroundStyle(theme.bg)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(theme.accent, in: Capsule())
                }

                if isActiveArticle {
                    Button {
                        media.retryArticleAudio()
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.subheadline)
                            .foregroundStyle(theme.fg)
                    }
                }

                Menu {
                    ForEach(ArticleAudioCore.articleVoiceIds, id: \.self) { voice in
                        Button(voice.capitalized) {
                            store.recordArticleProgress(
                                articleId: articleId,
                                positionMs: isActiveArticle ? media.positionMs : store.articleProgressMs(articleId: articleId),
                                durationMs: media.durationMs,
                                voice: voice
                            )
                            media.switchArticleVoice(voice)
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "waveform")
                        Text((isActiveArticle ? media.activeArticleVoice : store.preferredArticleVoice).capitalized)
                    }
                    .font(theme.font(12, weight: .medium))
                    .foregroundStyle(theme.fg)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(theme.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(theme.line, lineWidth: 1))
                }

                Spacer()

                if isActiveArticle {
                    Text("\(TimeFormatters.clock(media.positionMs)) / \(TimeFormatters.clock(media.durationMs))")
                        .font(theme.mono(11))
                        .foregroundStyle(theme.muted)
                }
            }

            if isActiveArticle && (!media.articleStatusText.isEmpty || !media.errorMessage.isEmpty) {
                HStack {
                    Text(!media.errorMessage.isEmpty ? media.errorMessage : media.articleStatusText)
                        .font(theme.font(11))
                        .foregroundStyle(!media.errorMessage.isEmpty ? theme.danger : theme.muted)
                    Spacer()
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(theme.surfaceAlt)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.line).frame(height: 1)
        }
    }
}
