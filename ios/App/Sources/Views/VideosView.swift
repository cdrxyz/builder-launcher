import BuilderCore
import SwiftUI

struct VideosIndexView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    @Environment(\.builderTheme) private var theme

    @State private var query = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                searchBar
                if !store.videoSearchHits.isEmpty {
                    searchResultsSection
                }
                channelsSection
                savedVideosSection
            }
            .padding(14)
            .padding(.bottom, 24)
        }
    }

    private var searchBar: some View {
        HStack(spacing: 10) {
            TextField("Search YouTube, paste URL, or @channel", text: $query)
                .textFieldStyle(.plain)
                .font(theme.font(14))
                .foregroundStyle(theme.fg)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .onSubmit(runSearch)
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous)
                        .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
                )

            Button(action: runSearch) {
                if store.isSearchingVideos {
                    ProgressView().tint(theme.onAccent)
                } else {
                    Text("Go")
                        .font(theme.font(14, weight: .semibold))
                        .foregroundStyle(theme.onAccent)
                }
            }
            .frame(minWidth: 46, minHeight: 38)
            .background(theme.accent, in: RoundedRectangle(cornerRadius: theme.fieldRadius, style: .continuous))
        }
    }

    private var searchResultsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Search Results")
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.muted)
                    .textCase(.uppercase)
                Spacer()
                Button("Clear") { store.videoSearchHits = [] }
                    .font(theme.font(12))
                    .foregroundStyle(theme.muted)
            }

            ForEach(store.videoSearchHits, id: \.id) { hit in
                Button {
                    Task {
                        await store.saveAndOpenVideo(
                            youtubeId: hit.id,
                            title: hit.title,
                            author: hit.author,
                            durationMs: hit.durationMs
                        )
                    }
                } label: {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(hit.title)
                                .font(theme.font(14, weight: .medium))
                                .foregroundStyle(theme.fg)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                            HStack(spacing: 6) {
                                Text(hit.author)
                                    .font(theme.font(12))
                                    .foregroundStyle(theme.muted)
                                if hit.durationMs > 0 {
                                    Text("·")
                                        .foregroundStyle(theme.muted)
                                    Text(VideoCore.formatDurationClock(hit.durationMs))
                                        .font(theme.mono(11))
                                        .foregroundStyle(theme.muted)
                                }
                            }
                        }
                        Spacer()
                        Image(systemName: "play.circle")
                            .foregroundStyle(theme.accent)
                    }
                    .builderCard(padding: 12)
                }
            }
        }
    }

    private var channelsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Channels & Feed")
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.muted)
                    .textCase(.uppercase)
                Spacer()
                if !store.subscribedChannels.isEmpty {
                    Button {
                        Task { await store.refreshChannelFeeds() }
                    } label: {
                        HStack(spacing: 4) {
                            if store.isRefreshingChannels {
                                ProgressView().tint(theme.accent).scaleEffect(0.75)
                            } else {
                                Image(systemName: "arrow.clockwise")
                            }
                            Text("Refresh")
                        }
                        .font(theme.font(12, weight: .medium))
                        .foregroundStyle(theme.accent)
                    }
                }
            }

            if store.subscribedChannels.isEmpty {
                Text("Paste a YouTube @handle or channel URL above, or subscribe from any video.")
                    .font(theme.font(13))
                    .foregroundStyle(theme.muted)
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(store.subscribedChannels, id: \.stableId) { ch in
                            let cid = ch["channelId"]?.stringValue ?? ""
                            let title = ch["title"]?.stringValue ?? cid
                            HStack(spacing: 6) {
                                Text(title)
                                    .font(theme.font(12, weight: .medium))
                                    .foregroundStyle(theme.fg)
                                Button {
                                    store.unsubscribeChannel(channelId: cid)
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(theme.muted)
                                }
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(theme.surface, in: Capsule())
                            .overlay(Capsule().strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1))
                        }
                    }
                }

                if !store.channelFeedVideos.isEmpty {
                    ForEach(Array(store.channelFeedVideos.prefix(15)), id: \.id) { item in
                        Button {
                            Task {
                                await store.saveAndOpenVideo(
                                    youtubeId: item.id,
                                    title: item.title,
                                    author: item.author,
                                    durationMs: 0
                                )
                            }
                        } label: {
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.title)
                                        .font(theme.font(14, weight: .medium))
                                        .foregroundStyle(theme.fg)
                                        .lineLimit(2)
                                        .multilineTextAlignment(.leading)
                                    Text("\(item.author) · \(TimeFormatters.shortDate(item.publishedAt))")
                                        .font(theme.font(12))
                                        .foregroundStyle(theme.muted)
                                }
                                Spacer()
                                Image(systemName: "play.fill")
                                    .font(.caption)
                                    .foregroundStyle(theme.accent)
                            }
                            .builderCard(padding: 11)
                        }
                    }
                }
            }
        }
    }

    private var savedVideosSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Saved Videos (\(store.savedVideos.count))")
                .font(theme.font(13, weight: .semibold))
                .foregroundStyle(theme.muted)
                .textCase(.uppercase)

            if store.savedVideos.isEmpty {
                Text("No saved videos yet.")
                    .font(theme.font(14))
                    .foregroundStyle(theme.muted)
            } else {
                ForEach(store.savedVideos, id: \.stableId) { row in
                    savedVideoRow(row)
                }
            }
        }
    }

    private func savedVideoRow(_ row: [String: JsonValue]) -> some View {
        let id = row["id"]?.stringValue ?? ""
        let title = row["title"]?.stringValue ?? "Video"
        let author = row["author"]?.stringValue ?? ""
        let rawUrl = row["url"]?.stringValue ?? ""
        let ytId = VideoCore.youtubeId(rawUrl.isEmpty ? String(id.dropFirst()) : rawUrl)
        let posMs = store.videoProgressMs(videoId: id)
        let durMs = row["durationMs"]?.int64Value ?? 0
        let _ = media.offlineDownloadRevision
        let isOffline = media.hasOfflineVideo(youtubeId: ytId)

        return HStack(spacing: 10) {
            Button {
                store.openSavedVideo(savedId: id)
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title)
                        .font(theme.font(14, weight: .semibold))
                        .foregroundStyle(theme.fg)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    HStack(spacing: 8) {
                        if !author.isEmpty {
                            Text(author)
                                .font(theme.font(12))
                                .foregroundStyle(theme.muted)
                                .lineLimit(1)
                        }
                        if posMs > 0 {
                            Text("Resume \(TimeFormatters.clock(posMs))")
                                .font(theme.mono(11))
                                .foregroundStyle(theme.accent)
                        } else if durMs > 0 {
                            Text(TimeFormatters.clock(durMs))
                                .font(theme.mono(11))
                                .foregroundStyle(theme.muted)
                        }
                        if isOffline {
                            Text("OFFLINE")
                                .font(theme.mono(10, weight: .semibold))
                                .foregroundStyle(theme.up)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 2)
                                .background(theme.up.opacity(0.15), in: RoundedRectangle(cornerRadius: 4))
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            Button {
                store.deleteVideo(savedId: id)
            } label: {
                Image(systemName: "trash")
                    .font(.caption)
                    .foregroundStyle(theme.danger)
                    .padding(6)
            }
        }
        .builderCard(padding: 12)
    }

    private func runSearch() {
        let text = query
        Task { await store.handleVideoInput(text) }
    }
}

struct VideoDetailView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    let videoId: String
    @Environment(\.builderTheme) private var theme

    @State private var isDraggingSlider = false
    @State private var sliderValue: Double = 0
    @State private var showDescription = false

    private let speeds: [Float] = [0.8, 1.0, 1.25, 1.5, 1.75, 2.0]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                playerSurface
                if !media.errorMessage.isEmpty {
                    Text(media.errorMessage)
                        .font(theme.font(13))
                        .foregroundStyle(theme.danger)
                }
                titleAndScrubber
                transportRow
                powerFeatureRow
                if let resolved = media.resolvedVideo, !resolved.chapters.isEmpty {
                    chaptersSection(resolved.chapters)
                }
                if let desc = media.resolvedVideo?.description, !desc.isEmpty {
                    descriptionSection(desc)
                }
            }
            .padding(14)
            .padding(.bottom, 24)
        }
    }

    private var playerSurface: some View {
        ZStack {
            PiPVideoPlayerView(player: media.videoPlayer, pipBridge: media.pipBridge)
                .aspectRatio(16.0 / 9.0, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))

            if media.audioOnlyVideo {
                RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                    .fill(Color.black.opacity(0.85))
                VStack(spacing: 8) {
                    Image(systemName: "waveform")
                        .font(.system(size: 32))
                        .foregroundStyle(theme.accent)
                    Text("Audio Only")
                        .font(theme.font(14, weight: .medium))
                        .foregroundStyle(theme.fg)
                }
            }

            if media.isLoading {
                ProgressView()
                    .tint(theme.accent)
                    .scaleEffect(1.2)
            }

            if !media.skipNotice.isEmpty {
                VStack {
                    HStack {
                        Spacer()
                        Text(media.skipNotice)
                            .font(theme.mono(11, weight: .semibold))
                            .foregroundStyle(Color.white)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(Color.black.opacity(0.75), in: Capsule())
                    }
                    Spacer()
                }
                .padding(10)
            }

            if media.captionsEnabled && !media.activeCaptionText.isEmpty {
                VStack {
                    Spacer()
                    Text(media.activeCaptionText)
                        .font(theme.font(13, weight: .medium))
                        .foregroundStyle(Color.white)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(Color.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 6))
                        .padding(.bottom, 8)
                        .padding(.horizontal, 12)
                }
            }
        }
        .aspectRatio(16.0 / 9.0, contentMode: .fit)
    }

    private var titleAndScrubber: some View {
        let dur = max(1.0, Double(media.durationMs))
        let displayPos = isDraggingSlider ? sliderValue : Double(media.positionMs)

        return VStack(alignment: .leading, spacing: 6) {
            Text(media.title)
                .font(theme.font(17, weight: .semibold))
                .foregroundStyle(theme.fg)
            if !media.subtitle.isEmpty {
                Text(media.subtitle)
                    .font(theme.font(13))
                    .foregroundStyle(theme.muted)
            }

            Slider(
                value: Binding(
                    get: { min(dur, max(0, displayPos)) },
                    set: { sliderValue = $0 }
                ),
                in: 0...dur,
                onEditingChanged: { editing in
                    isDraggingSlider = editing
                    if !editing {
                        media.seek(toMs: Int64(sliderValue))
                    }
                }
            )
            .tint(theme.accent)

            HStack {
                Text(TimeFormatters.clock(Int64(displayPos)))
                    .font(theme.mono(11))
                    .foregroundStyle(theme.muted)
                Spacer()
                Text(TimeFormatters.clock(media.durationMs))
                    .font(theme.mono(11))
                    .foregroundStyle(theme.muted)
            }
        }
    }

    private var transportRow: some View {
        HStack(spacing: 18) {
            Spacer()
            Button {
                media.skip(byMs: -15_000)
            } label: {
                Image(systemName: "gobackward.15")
                    .font(.system(size: 22))
                    .foregroundStyle(theme.fg)
            }

            Button {
                media.togglePlayPause()
            } label: {
                Image(systemName: media.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                    .font(.system(size: 46))
                    .foregroundStyle(theme.accent)
            }

            Button {
                media.skip(byMs: 15_000)
            } label: {
                Image(systemName: "goforward.15")
                    .font(.system(size: 22))
                    .foregroundStyle(theme.fg)
            }

            Button {
                media.pipBridge.togglePiP()
            } label: {
                Image(systemName: media.pipBridge.isPiPActive ? "pip.exit" : "pip.enter")
                    .font(.system(size: 20))
                    .foregroundStyle(media.pipBridge.isPiPPossible ? theme.accent : theme.muted)
            }
            .disabled(!media.pipBridge.isPiPPossible)
            Spacer()
        }
        .padding(.vertical, 4)
    }

    private var powerFeatureRow: some View {
        let resolved = media.resolvedVideo
        let channelId = resolved?.channelId ?? ""
        let isSubbed = !channelId.isEmpty && store.isChannelSubscribed(channelId: channelId)
        let _ = media.offlineDownloadRevision
        let isOffline = media.hasOfflineVideo(youtubeId: media.activeYouTubeId)

        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                // CC toggle & track menu
                Menu {
                    Button(media.captionsEnabled ? "Disable Captions" : "Enable Captions") {
                        media.toggleCaptions(resolver: store.pipedResolverUrl)
                    }
                    if let tracks = resolved?.captionTracks, !tracks.isEmpty {
                        Divider()
                        ForEach(Array(tracks.enumerated()), id: \.element.url) { idx, track in
                            Button("\(track.name)\(track.isAuto ? " (auto)" : "")") {
                                media.selectCaptionTrack(index: idx, resolver: store.pipedResolverUrl)
                            }
                        }
                    }
                } label: {
                    pillLabel(
                        title: media.captionsEnabled ? "CC On" : "CC Off",
                        icon: "captions.bubble",
                        active: media.captionsEnabled
                    )
                }

                // Quality menu
                Menu {
                    Button("Auto") { media.selectVideoQuality("Auto") }
                    ForEach(resolved?.qualities ?? [], id: \.label) { q in
                        Button("\(q.label)\(q.muxed ? "" : " (HD)")") {
                            media.selectVideoQuality(q.label)
                        }
                    }
                    Divider()
                    Button("Audio only") { media.selectVideoQuality("Audio only") }
                } label: {
                    pillLabel(title: media.selectedQualityLabel, icon: "slider.horizontal.3", active: false)
                }

                // Speed menu
                Menu {
                    ForEach(speeds, id: \.self) { rate in
                        Button(String(format: "%.2g×", rate)) {
                            media.setPlaybackRate(rate)
                        }
                    }
                } label: {
                    pillLabel(title: String(format: "%.2g×", media.playbackRate), icon: "speedometer", active: media.playbackRate != 1.0)
                }

                // Audio only toggle
                Button {
                    media.toggleAudioOnlyVideo()
                } label: {
                    pillLabel(title: "Audio", icon: "waveform", active: media.audioOnlyVideo)
                }

                // Subscribe toggle
                if !channelId.isEmpty {
                    Button {
                        if isSubbed {
                            store.unsubscribeChannel(channelId: channelId)
                        } else {
                            store.subscribeChannel(channelId: channelId, title: resolved?.author ?? "")
                        }
                    } label: {
                        pillLabel(
                            title: isSubbed ? "Subscribed" : "Subscribe",
                            icon: isSubbed ? "checkmark" : "plus",
                            active: isSubbed
                        )
                    }
                }

                // Offline Download / Remove
                Button {
                    if isOffline {
                        media.removeOfflineVideo(youtubeId: media.activeYouTubeId)
                        store.showBanner("Removed offline copy")
                    } else {
                        Task {
                            let ok = await media.downloadOfflineVideo()
                            if ok { store.showBanner("Saved for offline playback") }
                        }
                    }
                } label: {
                    pillLabel(
                        title: media.isDownloadingVideo ? "Saving…" : (isOffline ? "Offline" : "Download"),
                        icon: isOffline ? "arrow.down.circle.fill" : "arrow.down.circle",
                        active: isOffline
                    )
                }
                .disabled(media.isDownloadingVideo)
            }
        }
    }

    private func pillLabel(title: String, icon: String, active: Bool) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon)
                .font(.caption)
            Text(title)
                .font(theme.font(12, weight: .medium))
        }
        .foregroundStyle(active ? theme.onAccent : theme.fg)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(active ? theme.accent : theme.surface, in: Capsule())
        .overlay(Capsule().strokeBorder((!active && theme.showsCardBorder) ? theme.line : Color.clear, lineWidth: 1))
    }

    private func chaptersSection(_ chapters: [VideoChapter]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Chapters")
                .font(theme.font(13, weight: .semibold))
                .foregroundStyle(theme.muted)
                .textCase(.uppercase)

            VStack(spacing: 0) {
                ForEach(chapters, id: \.startMs) { ch in
                    Button {
                        media.seek(toMs: ch.startMs)
                    } label: {
                        HStack(spacing: 10) {
                            Text(TimeFormatters.clock(ch.startMs))
                                .font(theme.mono(12))
                                .foregroundStyle(theme.accent)
                                .frame(width: 54, alignment: .leading)
                            Text(ch.title)
                                .font(theme.font(13))
                                .foregroundStyle(theme.fg)
                                .lineLimit(1)
                            Spacer()
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                    }
                    if ch.startMs != chapters.last?.startMs {
                        Rectangle().fill(theme.line).frame(height: 1)
                    }
                }
            }
            .background(theme.surface, in: RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                    .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
            )
        }
    }

    private func descriptionSection(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                showDescription.toggle()
            } label: {
                HStack {
                    Text("Description")
                        .font(theme.font(13, weight: .semibold))
                        .foregroundStyle(theme.muted)
                        .textCase(.uppercase)
                    Spacer()
                    Image(systemName: showDescription ? "chevron.up" : "chevron.down")
                        .font(.caption)
                        .foregroundStyle(theme.muted)
                }
            }
            if showDescription {
                Text(text)
                    .font(theme.font(13))
                    .foregroundStyle(theme.muted)
                    .textSelection(.enabled)
            }
        }
        .builderCard()
    }
}
