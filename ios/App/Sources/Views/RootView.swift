import BuilderCore
import SwiftUI

struct RootView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    @Environment(\.builderTheme) private var theme

    @State private var showCommandSheet = false
    @State private var miniOffset: CGSize = .zero
    @GestureState private var dragDelta: CGSize = .zero

    var body: some View {
        ZStack(alignment: .bottom) {
            theme.bg.ignoresSafeArea()

            VStack(spacing: 0) {
                topBar
                if store.isOffline {
                    offlineBanner
                }
                if !store.statusBanner.isEmpty {
                    toastBanner
                }
                routeContent
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                commandBar
            }

            if media.isVideoMiniPlayerVisible(currentRoute: store.route) {
                floatingVideoMiniPlayer
                    .offset(x: miniOffset.width + dragDelta.width, y: miniOffset.height + dragDelta.height)
                    .padding(.bottom, 76)
                    .padding(.horizontal, 14)
                    .gesture(
                        DragGesture()
                            .updating($dragDelta) { value, state, _ in
                                state = value.translation
                            }
                            .onEnded { value in
                                miniOffset.width = max(-120, min(120, miniOffset.width + value.translation.width))
                                miniOffset.height = max(-360, min(40, miniOffset.height + value.translation.height))
                            }
                    )
            }
        }
        .sheet(isPresented: $showCommandSheet) {
            CommandSheetView(store: store, isPresented: $showCommandSheet)
                .presentationDetents([.medium])
                .environment(\.builderTheme, theme)
        }
    }

    private var topBar: some View {
        VStack(alignment: .leading, spacing: theme.isIos ? 4 : 0) {
            HStack(spacing: 12) {
                if store.route != .home {
                    Button {
                        store.goBack()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: (theme.isIos || theme.isPlain) ? "chevron.left" : "arrow.left")
                                .font(.system(size: 14, weight: .semibold))
                            if theme.isIos || theme.isTui {
                                Text("Back")
                                    .font(theme.font(14, weight: .medium))
                            }
                        }
                        .foregroundStyle(theme.isPlain ? theme.fg : theme.accent)
                    }
                }

                if !theme.isIos {
                    Text(theme.isPlain ? store.route.title.lowercased() : store.route.title)
                        .font(theme.font(theme.isMaterial ? 21 : (theme.isPlain ? 20 : 18), weight: theme.isMaterial ? .regular : (theme.isPlain ? .medium : .semibold)))
                        .foregroundStyle(theme.fg)
                        .lineLimit(1)
                }

                Spacer()

                if store.isSyncing {
                    ProgressView()
                        .tint(theme.accent)
                        .scaleEffect(0.8)
                }

                if store.route != .settings {
                    Button {
                        store.navigate(to: .settings)
                    } label: {
                        Image(systemName: "gearshape")
                            .font(.system(size: 16))
                            .foregroundStyle(theme.isIos ? theme.accent : theme.muted)
                    }
                }
            }

            if theme.isIos {
                Text(store.route.title)
                    .font(theme.font(30, weight: .bold))
                    .foregroundStyle(theme.fg)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(theme.bg)
        .overlay(alignment: .bottom) {
            if theme.isTui {
                Rectangle().fill(theme.line).frame(height: 1)
            }
        }
    }

    private var offlineBanner: some View {
        HStack(spacing: 8) {
            Image(systemName: "wifi.slash")
                .font(.caption)
            Text("Offline — local vault active")
                .font(theme.font(12, weight: .medium))
            Spacer()
        }
        .foregroundStyle(theme.danger)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .background(theme.surfaceAlt)
    }

    private var toastBanner: some View {
        HStack {
            Text(store.statusBanner)
                .font(theme.font(13, weight: .medium))
                .foregroundStyle(theme.fg)
                .lineLimit(2)
            Spacer()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(theme.surface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.accent.opacity(0.45)).frame(height: 1)
        }
    }

    @ViewBuilder
    private var routeContent: some View {
        switch store.route {
        case .home:
            HomeView(store: store, media: media)
        case .tasks:
            TasksView(store: store)
        case .habits:
            HabitsView(store: store)
        case .notes:
            NotesListView(store: store)
        case .noteDetail(let id):
            NoteDetailView(store: store, noteId: id)
        case .videos:
            VideosIndexView(store: store, media: media)
        case .videoDetail(let id):
            VideoDetailView(store: store, media: media, videoId: id)
        case .reads:
            ReadsListView(store: store, media: media)
        case .articleDetail(let id):
            ArticleDetailView(store: store, media: media, articleId: id)
        case .podcasts:
            PodcastsIndexView(store: store, media: media)
        case .podcastShow(let feedUrl):
            PodcastShowView(store: store, media: media, feedUrl: feedUrl)
        case .chat:
            ChatView(store: store)
        case .weather:
            WeatherView(store: store)
        case .stocks:
            StocksView(store: store)
        case .timers:
            TimersView(store: store)
        case .settings:
            SettingsView(store: store)
        }
    }

    private var commandBar: some View {
        HStack(spacing: 8) {
            commandPrefixButton("/") {
                showCommandSheet = true
            }
            commandPrefixButton("?") {
                if !store.commandInput.hasPrefix("?") {
                    store.commandInput = "?" + store.commandInput
                }
            }
            commandPrefixButton("=") {
                if !store.commandInput.hasPrefix("=") {
                    store.commandInput = "=" + store.commandInput
                }
            }

            TextField("Task, /route, ?ask, =math", text: $store.commandInput)
                .textFieldStyle(.plain)
                .font(theme.font(14))
                .foregroundStyle(theme.fg)
                .submitLabel(.go)
                .onSubmit {
                    store.submitCommand()
                }
                .padding(.horizontal, theme.isPlain || theme.isMaterial ? 14 : 10)
                .padding(.vertical, 9)
                .background(theme.field, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous)
                        .strokeBorder(
                            (theme.isPlain || theme.isTui) ? theme.line : Color.clear,
                            lineWidth: 1
                        )
                )

            if !store.commandInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Button {
                    store.submitCommand()
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 24))
                        .foregroundStyle(theme.accent)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(theme.isTui ? theme.surfaceAlt : theme.bg)
        .overlay(alignment: .top) {
            if theme.isTui {
                Rectangle().fill(theme.line).frame(height: 1)
            }
        }
    }

    private func commandPrefixButton(_ label: String, action: @escaping () -> Void) -> some View {
        let radius: CGFloat = theme.isPlain || theme.isMaterial ? 16 : (theme.isIos ? 10 : 6)
        return Button(action: action) {
            Text(label)
                .font(theme.mono(14, weight: .semibold))
                .foregroundStyle(theme.accent)
                .frame(width: 30, height: 32)
                .background(theme.field, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: radius, style: .continuous)
                        .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
                )
        }
    }

    private var floatingVideoMiniPlayer: some View {
        HStack(spacing: 10) {
            ZStack {
                PiPVideoPlayerView(player: media.videoPlayer, pipBridge: media.pipBridge)
                    .frame(width: 96, height: 54)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                if media.audioOnlyVideo {
                    Color.black.opacity(0.7)
                        .frame(width: 96, height: 54)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    Image(systemName: "waveform")
                        .foregroundStyle(theme.accent)
                }
            }
            .onTapGesture {
                store.navigate(to: .videoDetail(media.activeVideoId))
            }

            VStack(alignment: .leading, spacing: 2) {
                Text(media.title)
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.fg)
                    .lineLimit(1)
                Text(media.subtitle.isEmpty ? TimeFormatters.clock(media.positionMs) : media.subtitle)
                    .font(theme.font(11))
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
            }
            .onTapGesture {
                store.navigate(to: .videoDetail(media.activeVideoId))
            }

            Spacer(minLength: 4)

            Button {
                media.togglePlayPause()
            } label: {
                Image(systemName: media.isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: 16))
                    .foregroundStyle(theme.fg)
                    .frame(width: 32, height: 32)
            }

            if media.pipBridge.isPiPPossible {
                Button {
                    media.pipBridge.togglePiP()
                } label: {
                    Image(systemName: "pip.enter")
                        .font(.system(size: 15))
                        .foregroundStyle(theme.accent)
                        .frame(width: 30, height: 32)
                }
            }

            Button {
                media.stopAll()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(theme.muted)
                    .frame(width: 28, height: 32)
            }
        }
        .padding(8)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                .strokeBorder(theme.showsCardBorder ? theme.accent.opacity(0.5) : Color.clear, lineWidth: 1)
        )
        .shadow(color: Color.black.opacity(0.45), radius: 12, x: 0, y: 6)
    }
}

private struct CommandSheetView: View {
    @ObservedObject var store: AppStore
    @Binding var isPresented: Bool
    @Environment(\.builderTheme) private var theme

    private let items: [(cmd: String, label: String, icon: String, route: Route?)] = [
        ("/home", "Home", "house", .home),
        ("/tasks", "Tasks", "checkmark.circle", .tasks),
        ("/habits", "Habits", "repeat", .habits),
        ("/notes", "Notes", "doc.text", .notes),
        ("/videos", "Videos", "play.rectangle", .videos),
        ("/reads", "Read Articles", "book", .reads),
        ("/podcasts", "Podcasts", "mic", .podcasts),
        ("/chat", "AI / Hermes", "sparkles", .chat),
        ("/weather", "Weather", "cloud.sun", .weather),
        ("/stocks", "Stocks", "chart.xyaxis.line", .stocks),
        ("/timers", "Timers", "timer", .timers),
        ("/settings", "Settings", "gearshape", .settings),
    ]

    var body: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 12) {
                Text("Commands")
                    .font(theme.font(18, weight: .semibold))
                    .foregroundStyle(theme.fg)
                    .padding(.horizontal, 16)
                    .padding(.top, 16)

                ScrollView {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                        ForEach(items, id: \.cmd) { item in
                            Button {
                                isPresented = false
                                if let r = item.route {
                                    store.navigate(to: r)
                                }
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: item.icon)
                                        .foregroundStyle(theme.accent)
                                        .frame(width: 20)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(item.label)
                                            .font(theme.font(14, weight: .medium))
                                            .foregroundStyle(theme.fg)
                                        Text(item.cmd)
                                            .font(theme.mono(11))
                                            .foregroundStyle(theme.muted)
                                    }
                                    Spacer()
                                }
                                .padding(12)
                                .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                                        .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
                                )
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 20)
                }
            }
        }
    }
}
