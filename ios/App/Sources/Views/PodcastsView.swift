import BuilderCore
import SwiftUI

struct PodcastsIndexView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    @Environment(\.builderTheme) private var theme

    @State private var query = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 10) {
                    TextField("Search podcasts or paste RSS URL", text: $query)
                        .textFieldStyle(.plain)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .onSubmit(runSearch)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

                    Button(action: runSearch) {
                        if store.isSearchingPodcasts {
                            ProgressView().tint(theme.bg)
                        } else {
                            Text("Go")
                                .font(theme.font(14, weight: .semibold))
                                .foregroundStyle(theme.bg)
                        }
                    }
                    .frame(minWidth: 46, minHeight: 38)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                }

                if !store.podcastSearchHits.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text("Search Results")
                                .font(theme.font(13, weight: .semibold))
                                .foregroundStyle(theme.muted)
                                .textCase(.uppercase)
                            Spacer()
                            Button("Clear") { store.podcastSearchHits = [] }
                                .font(theme.font(12))
                                .foregroundStyle(theme.muted)
                        }
                        ForEach(store.podcastSearchHits) { hit in
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(hit.title)
                                        .font(theme.font(14, weight: .semibold))
                                        .foregroundStyle(theme.fg)
                                        .lineLimit(2)
                                    Text(hit.author)
                                        .font(theme.font(12))
                                        .foregroundStyle(theme.muted)
                                        .lineLimit(1)
                                }
                                Spacer()
                                Button("Subscribe") {
                                    Task {
                                        await store.subscribePodcastFeed(
                                            url: hit.feedUrl,
                                            title: hit.title,
                                            author: hit.author,
                                            artworkUrl: hit.artworkUrl
                                        )
                                    }
                                }
                                .font(theme.font(12, weight: .semibold))
                                .foregroundStyle(theme.bg)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(theme.accent, in: Capsule())
                            }
                            .builderCard(padding: 12)
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 10) {
                    Text("Subscribed Shows (\(store.subscribedShows.count))")
                        .font(theme.font(13, weight: .semibold))
                        .foregroundStyle(theme.muted)
                        .textCase(.uppercase)

                    if store.subscribedShows.isEmpty {
                        Text("Search for a show or paste any RSS/Atom podcast URL above.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                    } else {
                        ForEach(Array(store.subscribedShows.enumerated()), id: \.offset) { _, show in
                            let feedUrl = show["feedUrl"]?.stringValue ?? ""
                            let title = show["title"]?.stringValue ?? feedUrl
                            let author = show["author"]?.stringValue ?? ""

                            HStack(spacing: 10) {
                                Button {
                                    store.navigate(to: .podcastShow(feedUrl))
                                } label: {
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(title)
                                            .font(theme.font(15, weight: .semibold))
                                            .foregroundStyle(theme.fg)
                                            .lineLimit(2)
                                            .multilineTextAlignment(.leading)
                                        if !author.isEmpty {
                                            Text(author)
                                                .font(theme.font(12))
                                                .foregroundStyle(theme.muted)
                                        }
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }

                                Button {
                                    store.unsubscribePodcast(feedUrl: feedUrl)
                                } label: {
                                    Image(systemName: "trash")
                                        .font(.caption)
                                        .foregroundStyle(theme.danger)
                                        .padding(6)
                                }
                            }
                            .builderCard(padding: 12)
                        }
                    }
                }
            }
            .padding(14)
            .padding(.bottom, 24)
        }
    }

    private func runSearch() {
        let q = query
        Task { await store.searchOrSubscribePodcast(q) }
    }
}

struct PodcastShowView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    let feedUrl: String
    @Environment(\.builderTheme) private var theme

    private let speeds: [Float] = [0.8, 1.0, 1.25, 1.5, 1.75, 2.0]

    private var showTitle: String {
        store.subscribedShows.first(where: { ($0["feedUrl"]?.stringValue ?? "") == feedUrl })?["title"]?.stringValue ?? "Podcast"
    }

    private var episodes: [PodcastEpisodeItem] {
        store.episodesByFeed[feedUrl] ?? []
    }

    var body: some View {
        VStack(spacing: 0) {
            if media.kind == .podcast {
                podcastControlBar
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text(showTitle)
                            .font(theme.font(18, weight: .bold))
                            .foregroundStyle(theme.fg)
                        Spacer()
                        Button {
                            Task { await store.loadEpisodes(for: feedUrl) }
                        } label: {
                            Image(systemName: "arrow.clockwise")
                                .foregroundStyle(theme.accent)
                        }
                    }

                    if store.loadingFeedUrl == feedUrl && episodes.isEmpty {
                        ProgressView("Loading feed…")
                            .tint(theme.accent)
                            .padding(.top, 20)
                    } else if episodes.isEmpty {
                        Text("No episodes found.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                    } else {
                        ForEach(episodes.prefix(50)) { ep in
                            episodeRow(ep)
                        }
                    }
                }
                .padding(14)
                .padding(.bottom, 24)
            }
        }
        .onAppear {
            if episodes.isEmpty {
                Task { await store.loadEpisodes(for: feedUrl) }
            }
        }
    }

    private var podcastControlBar: some View {
        VStack(spacing: 8) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(media.title)
                        .font(theme.font(13, weight: .semibold))
                        .foregroundStyle(theme.fg)
                        .lineLimit(1)
                    Text("\(TimeFormatters.clock(media.positionMs)) / \(TimeFormatters.clock(media.durationMs))")
                        .font(theme.mono(11))
                        .foregroundStyle(theme.muted)
                }
                Spacer()
                Button { media.skip(byMs: -15_000) } label: {
                    Image(systemName: "gobackward.15").foregroundStyle(theme.fg)
                }
                Button { media.togglePlayPause() } label: {
                    Image(systemName: media.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                        .font(.system(size: 30))
                        .foregroundStyle(theme.accent)
                }
                Button { media.skip(byMs: 15_000) } label: {
                    Image(systemName: "goforward.15").foregroundStyle(theme.fg)
                }
                Menu {
                    ForEach(speeds, id: \.self) { rate in
                        Button(String(format: "%.2g×", rate)) { media.setPlaybackRate(rate) }
                    }
                } label: {
                    Text(String(format: "%.2g×", media.playbackRate))
                        .font(theme.mono(11, weight: .semibold))
                        .foregroundStyle(theme.accent)
                }
            }
        }
        .padding(12)
        .background(theme.surfaceAlt)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.line).frame(height: 1)
        }
    }

    private func episodeRow(_ ep: PodcastEpisodeItem) -> some View {
        let isCurrent = media.kind == .podcast && media.activeEpisodeId == ep.id
        let savedPos = store.podcastProgressMs(episodeId: ep.id)

        return HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(ep.title)
                    .font(theme.font(14, weight: .semibold))
                    .foregroundStyle(isCurrent ? theme.accent : theme.fg)
                    .lineLimit(2)
                HStack(spacing: 8) {
                    if ep.publishedAt > 0 {
                        Text(TimeFormatters.shortDate(ep.publishedAt))
                            .font(theme.mono(11))
                            .foregroundStyle(theme.muted)
                    }
                    if ep.durationSec > 0 {
                        Text(TimeFormatters.seconds(ep.durationSec))
                            .font(theme.mono(11))
                            .foregroundStyle(theme.muted)
                    }
                    if savedPos > 0 {
                        Text("at \(TimeFormatters.clock(savedPos))")
                            .font(theme.mono(11))
                            .foregroundStyle(theme.accent)
                    }
                }
            }
            Spacer()
            Button {
                if isCurrent {
                    media.togglePlayPause()
                } else {
                    store.playEpisode(ep)
                }
            } label: {
                Image(systemName: (isCurrent && media.isPlaying) ? "pause.circle.fill" : "play.circle.fill")
                    .font(.system(size: 28))
                    .foregroundStyle(theme.accent)
            }
        }
        .builderCard(padding: 12)
    }
}
