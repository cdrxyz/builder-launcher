import BuilderCore
import SwiftUI

struct HomeView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var media: MediaManager
    @Environment(\.builderTheme) private var theme

    private let deskItems: [(title: String, subtitle: String, icon: String, route: Route)] = [
        ("Tasks", "Open & done", "checkmark.circle", .tasks),
        ("Habits", "Daily streaks", "repeat", .habits),
        ("Notes", "Markdown notes", "doc.text", .notes),
        ("Videos", "YouTube, PiP, CC", "play.rectangle", .videos),
        ("Read", "Articles & speech", "book", .reads),
        ("Podcasts", "RSS & audio", "mic", .podcasts),
        ("AI / Hermes", "Direct LAN or cloud", "sparkles", .chat),
        ("Weather", "Forecast & AQI", "cloud.sun", .weather),
        ("Stocks", "Watchlist & charts", "chart.xyaxis.line", .stocks),
        ("Timers", "Countdowns", "timer", .timers),
        ("Settings", "Sync, Hermes, S3", "gearshape", .settings),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                clockHeader
                summaryPills
                if media.kind != .none {
                    nowPlayingCard
                }
                openTasksPreview
                quickJumpSection
            }
            .padding(16)
            .padding(.bottom, 24)
        }
        .refreshable {
            await store.pullVault(quiet: false)
            await store.loadWeatherIfConfigured()
        }
    }

    private var clockHeader: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            if theme.isPlain {
                VStack(alignment: .leading, spacing: 10) {
                    Text(timeString(context.date))
                        .font(theme.font(14, weight: .medium))
                        .foregroundStyle(theme.muted)
                    Text(minimalPeekDateString(context.date))
                        .font(theme.font(28, weight: .regular))
                        .foregroundStyle(theme.fg)
                        .lineSpacing(2)
                    minimalActivityDots(for: context.date)
                }
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text(timeString(context.date))
                        .font(
                            theme.isTui
                                ? theme.mono(38, weight: .semibold)
                                : theme.font(40, weight: theme.isIos ? .bold : .regular)
                        )
                        .foregroundStyle(theme.fg)
                    HStack(spacing: 8) {
                        Text(dateString(context.date))
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                        if let email = store.session?.email, !email.isEmpty {
                            Text("·")
                                .foregroundStyle(theme.muted)
                            Text(email)
                                .font(theme.font(12))
                                .foregroundStyle(theme.muted)
                                .lineLimit(1)
                        }
                    }
                }
            }
        }
    }

    private func minimalActivityDots(for date: Date) -> some View {
        let currentHour = Calendar.current.component(.hour, from: date)
        return HStack(spacing: 0) {
            ForEach(0..<24, id: \.self) { hour in
                Circle()
                    .fill(hour < currentHour ? theme.fg : (hour == currentHour ? theme.accent : theme.line))
                    .frame(width: 6, height: 6)
                if hour < 23 {
                    Spacer(minLength: 2)
                }
            }
        }
        .padding(.top, 4)
    }

    private func minimalPeekDateString(_ date: Date) -> String {
        TimeFormatters.minimalPeekDate(date)
    }

    private var summaryPills: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                Button {
                    store.navigate(to: .weather)
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: WeatherCodes.symbol(for: store.weatherSnapshot?.code ?? 0))
                            .foregroundStyle(theme.accent)
                        if let snap = store.weatherSnapshot {
                            let val = store.useFahrenheit ? (snap.tempC * 9 / 5 + 32) : snap.tempC
                            Text("\(String(format: "%.0f", val))°\(store.useFahrenheit ? "F" : "C")")
                                .font(theme.mono(13, weight: .semibold))
                                .foregroundStyle(theme.fg)
                            Text(snap.cityName.split(separator: ",").first.map(String.init) ?? "")
                                .font(theme.font(12))
                                .foregroundStyle(theme.muted)
                        } else {
                            Text("Weather")
                                .font(theme.font(13))
                                .foregroundStyle(theme.muted)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(theme.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1))
                }

                if let firstSym = store.watchlistSymbols.first {
                    Button {
                        store.navigate(to: .stocks)
                    } label: {
                        HStack(spacing: 6) {
                            Text(firstSym)
                                .font(theme.mono(13, weight: .semibold))
                                .foregroundStyle(theme.fg)
                            if let chart = store.stockCharts[firstSym] {
                                Text(String(format: "%+.1f%%", chart.changePercent))
                                    .font(theme.mono(12, weight: .medium))
                                    .foregroundStyle(chart.change >= 0 ? theme.up : theme.danger)
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(theme.surface, in: Capsule())
                        .overlay(Capsule().strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1))
                    }
                }

                if store.timers.contains(where: { $0.isRunning }) {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        if let activeTimer = store.timers.first(where: { $0.isRunning }) {
                            let rem = activeTimer.currentRemaining(at: context.date)
                            Button {
                                store.navigate(to: .timers)
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: "timer")
                                        .foregroundStyle(theme.accent)
                                    Text("\(activeTimer.label) \(rem == 0 ? "Done" : TimeFormatters.seconds(rem))")
                                        .font(theme.mono(12, weight: .medium))
                                        .foregroundStyle(theme.fg)
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(theme.surface, in: Capsule())
                                .overlay(Capsule().strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1))
                            }
                        }
                    }
                }
            }
        }
    }

    private var nowPlayingCard: some View {
        HStack(spacing: 12) {
            Button {
                openActiveMediaRoute()
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: mediaIcon)
                        .font(.system(size: 18))
                        .foregroundStyle(theme.accent)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(media.title)
                            .font(theme.font(14, weight: .semibold))
                            .foregroundStyle(theme.fg)
                            .lineLimit(1)
                        Text("\(TimeFormatters.clock(media.positionMs)) / \(TimeFormatters.clock(media.durationMs))")
                            .font(theme.mono(11))
                            .foregroundStyle(theme.muted)
                    }
                }
            }
            Spacer()
            Button {
                media.skip(byMs: -15_000)
            } label: {
                Image(systemName: "gobackward.15")
                    .foregroundStyle(theme.muted)
            }
            Button {
                media.togglePlayPause()
            } label: {
                Image(systemName: media.isPlaying ? "pause.fill" : "play.fill")
                    .foregroundStyle(theme.accent)
                    .frame(width: 28, height: 28)
            }
            Button {
                media.stopAll()
            } label: {
                Image(systemName: "xmark")
                    .font(.caption)
                    .foregroundStyle(theme.muted)
            }
        }
        .builderCard(padding: 12)
    }

    private var openTasksPreview: some View {
        let open = store.prioritiesOpenTasks
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Priorities")
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.muted)
                    .textCase(.uppercase)
                Spacer()
                if theme.isPlain {
                    Button {
                        store.navigate(to: .tasks)
                    } label: {
                        Text("\(open.count)")
                            .font(theme.font(12, weight: .semibold))
                            .foregroundStyle(theme.onAccent)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 2)
                            .background(theme.accent, in: Capsule())
                    }
                } else {
                    Button("All (\(open.count))") {
                        store.navigate(to: .tasks)
                    }
                    .font(theme.font(13, weight: .medium))
                    .foregroundStyle(theme.accent)
                }
            }

            if open.isEmpty {
                Text("No open tasks. Type in the command bar below to add one.")
                    .font(theme.font(14))
                    .foregroundStyle(theme.muted)
                    .padding(.vertical, 6)
            } else {
                ForEach(Array(open.prefix(5)), id: \.stableId) { task in
                    let id = task["id"]?.stringValue ?? ""
                    let text = task["text"]?.stringValue ?? ""
                    Button {
                        store.toggleTask(id: id)
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "circle")
                                .font(.system(size: 17))
                                .foregroundStyle(theme.accent)
                            Text(text)
                                .font(theme.font(15))
                                .foregroundStyle(theme.fg)
                                .multilineTextAlignment(.leading)
                            Spacer()
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
        }
        .builderCard()
    }

    private var quickJumpSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Desk")
                .font(theme.font(13, weight: .semibold))
                .foregroundStyle(theme.muted)
                .textCase(.uppercase)

            VStack(spacing: 0) {
                ForEach(deskItems, id: \.route) { item in
                    Button {
                        store.navigate(to: item.route)
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: item.icon)
                                .font(.system(size: 16))
                                .foregroundStyle(theme.accent)
                                .frame(width: 24)
                            Text(item.title)
                                .font(theme.font(15, weight: .medium))
                                .foregroundStyle(theme.fg)
                            Spacer()
                            Text(item.subtitle)
                                .font(theme.font(12))
                                .foregroundStyle(theme.muted)
                            Image(systemName: "chevron.right")
                                .font(.caption2)
                                .foregroundStyle(theme.muted)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                    }
                    if item.route != deskItems.last?.route {
                        Rectangle()
                            .fill(theme.line)
                            .frame(height: 1)
                            .padding(.leading, 50)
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

    private var mediaIcon: String {
        switch media.kind {
        case .video: return "play.rectangle.fill"
        case .article: return "book.fill"
        case .podcast: return "mic.fill"
        case .none: return "play.fill"
        }
    }

    private func openActiveMediaRoute() {
        switch media.kind {
        case .video:
            if !media.activeVideoId.isEmpty { store.navigate(to: .videoDetail(media.activeVideoId)) }
        case .article:
            if !media.activeArticleId.isEmpty { store.navigate(to: .articleDetail(media.activeArticleId)) }
        case .podcast:
            if !media.activeShowFeedUrl.isEmpty { store.navigate(to: .podcastShow(media.activeShowFeedUrl)) }
        case .none:
            break
        }
    }

    private func timeString(_ date: Date) -> String {
        TimeFormatters.clockHHMM(date)
    }

    private func dateString(_ date: Date) -> String {
        TimeFormatters.dayMonth(date)
    }
}
