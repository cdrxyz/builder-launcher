import BuilderCore
import SwiftUI

struct WeatherView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var cityQuery = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 10) {
                    TextField("Search city…", text: $cityQuery)
                        .textFieldStyle(.plain)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)
                        .onSubmit {
                            Task { await store.searchWeatherCities(cityQuery) }
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

                    Button("Find") {
                        Task { await store.searchWeatherCities(cityQuery) }
                    }
                    .font(theme.font(14, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                }

                if !store.weatherSearchHits.isEmpty {
                    VStack(spacing: 6) {
                        ForEach(store.weatherSearchHits) { city in
                            Button {
                                cityQuery = ""
                                Task { await store.selectWeatherCity(city) }
                            } label: {
                                HStack {
                                    Text(city.label)
                                        .font(theme.font(14))
                                        .foregroundStyle(theme.fg)
                                    Spacer()
                                    Image(systemName: "mappin.and.ellipse")
                                        .foregroundStyle(theme.accent)
                                }
                                .builderCard(padding: 12)
                            }
                        }
                    }
                }

                if let snap = store.weatherSnapshot {
                    currentCard(snap)
                    hourlyCard(snap)
                    dailyCard(snap)
                } else if store.isLoadingWeather {
                    ProgressView("Loading forecast…")
                        .tint(theme.accent)
                } else {
                    Button("Load Weather") {
                        Task { await store.loadWeatherIfConfigured() }
                    }
                    .foregroundStyle(theme.accent)
                }
            }
            .padding(14)
            .padding(.bottom, 24)
        }
        .onAppear {
            if store.weatherSnapshot == nil {
                Task { await store.loadWeatherIfConfigured() }
            }
        }
    }

    private func currentCard(_ snap: WeatherSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(snap.cityName)
                        .font(theme.font(16, weight: .semibold))
                        .foregroundStyle(theme.fg)
                    Text(WeatherCodes.label(for: snap.code))
                        .font(theme.font(13))
                        .foregroundStyle(theme.muted)
                }
                Spacer()
                Button {
                    store.toggleWeatherUnits()
                } label: {
                    Text(store.useFahrenheit ? "°F" : "°C")
                        .font(theme.mono(13, weight: .semibold))
                        .foregroundStyle(theme.accent)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(theme.surfaceAlt, in: Capsule())
                }
            }

            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: WeatherCodes.symbol(for: snap.code))
                    .font(.system(size: 36))
                    .foregroundStyle(theme.accent)
                Text(formatTemp(snap.tempC))
                    .font(theme.mono(42, weight: .bold))
                    .foregroundStyle(theme.fg)
                Text("Feels \(formatTemp(snap.apparentC))")
                    .font(theme.font(13))
                    .foregroundStyle(theme.muted)
            }

            HStack(spacing: 16) {
                metric("Humidity", "\(snap.humidity)%")
                metric("Wind", formatWind(snap.windKmh))
                metric("UV", String(format: "%.1f", snap.uvIndex))
                if let aqi = snap.aqiUs {
                    metric("US AQI", "\(aqi)")
                }
            }
        }
        .builderCard()
    }

    private func metric(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(theme.font(11))
                .foregroundStyle(theme.muted)
            Text(value)
                .font(theme.mono(13, weight: .semibold))
                .foregroundStyle(theme.fg)
        }
    }

    private func hourlyCard(_ snap: WeatherSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Hourly")
                .font(theme.font(13, weight: .semibold))
                .foregroundStyle(theme.muted)
                .textCase(.uppercase)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(snap.hourly.prefix(16)) { h in
                        VStack(spacing: 6) {
                            Text(String(h.time.suffix(5)))
                                .font(theme.mono(11))
                                .foregroundStyle(theme.muted)
                            Image(systemName: WeatherCodes.symbol(for: h.code))
                                .foregroundStyle(theme.accent)
                            Text(formatTemp(h.tempC))
                                .font(theme.mono(13, weight: .semibold))
                                .foregroundStyle(theme.fg)
                            if h.precipProb > 0 {
                                Text("\(h.precipProb)%")
                                    .font(theme.mono(10))
                                    .foregroundStyle(theme.muted)
                            }
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 8)
                        .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
        }
        .builderCard()
    }

    private func dailyCard(_ snap: WeatherSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("7-Day Forecast")
                .font(theme.font(13, weight: .semibold))
                .foregroundStyle(theme.muted)
                .textCase(.uppercase)

            ForEach(snap.daily) { day in
                HStack {
                    Text(day.date)
                        .font(theme.mono(12))
                        .foregroundStyle(theme.fg)
                        .frame(width: 96, alignment: .leading)
                    Image(systemName: WeatherCodes.symbol(for: day.code))
                        .foregroundStyle(theme.accent)
                        .frame(width: 24)
                    Spacer()
                    Text("\(formatTemp(day.minC)) / \(formatTemp(day.maxC))")
                        .font(theme.mono(13, weight: .medium))
                        .foregroundStyle(theme.fg)
                }
                .padding(.vertical, 3)
            }
        }
        .builderCard()
    }

    private func formatTemp(_ c: Double) -> String {
        let v = store.useFahrenheit ? (c * 9.0 / 5.0 + 32.0) : c
        return String(format: "%.0f°", v)
    }

    private func formatWind(_ kmh: Double) -> String {
        if store.useFahrenheit {
            return String(format: "%.0f mph", kmh * 0.621371)
        }
        return String(format: "%.0f km/h", kmh)
    }
}

struct StocksView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var query = ""
    private let ranges: [(id: String, label: String)] = [
        ("1d", "1D"), ("5d", "5D"), ("1mo", "1M"), ("3mo", "3M"), ("1y", "1Y"), ("5y", "5Y"),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    TextField("Search ticker or company…", text: $query)
                        .textFieldStyle(.plain)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.characters)
                        .onSubmit {
                            Task { await store.searchStocks(query) }
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

                    Button("Search") {
                        Task { await store.searchStocks(query) }
                    }
                    .font(theme.font(14, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                }

                if !store.stockSearchHits.isEmpty {
                    VStack(spacing: 8) {
                        ForEach(store.stockSearchHits) { hit in
                            Button {
                                store.addStockSymbol(hit.symbol, name: hit.name)
                                store.stockSearchHits = []
                                query = ""
                            } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(hit.symbol)
                                            .font(theme.mono(14, weight: .bold))
                                            .foregroundStyle(theme.fg)
                                        Text(hit.name)
                                            .font(theme.font(12))
                                            .foregroundStyle(theme.muted)
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    Image(systemName: "plus.circle")
                                        .foregroundStyle(theme.accent)
                                }
                                .builderCard(padding: 11)
                            }
                        }
                    }
                }

                HStack(spacing: 6) {
                    ForEach(ranges, id: \.id) { r in
                        Button(r.label) {
                            store.selectedStockRange = r.id
                            Task { await store.refreshAllStocks() }
                        }
                        .font(theme.mono(12, weight: .semibold))
                        .foregroundStyle(store.selectedStockRange == r.id ? theme.onAccent : theme.muted)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(
                            store.selectedStockRange == r.id ? theme.accent : theme.surface,
                            in: Capsule()
                        )
                    }
                    Spacer()
                }

                if store.watchlistSymbols.isEmpty {
                    Text("No tickers in your watchlist yet. Search above to add AAPL, NVDA, BTC-USD, etc.")
                        .font(theme.font(14))
                        .foregroundStyle(theme.muted)
                        .padding(.top, 12)
                } else {
                    ForEach(store.watchlistSymbols, id: \.self) { sym in
                        stockCard(symbol: sym, data: store.stockCharts[sym])
                    }
                }
            }
            .padding(14)
            .padding(.bottom, 24)
        }
        .onAppear {
            Task { await store.refreshAllStocks() }
        }
    }

    private func stockCard(symbol: String, data: StockChartData?) -> some View {
        let isUp = (data?.change ?? 0) >= 0
        let lineColor = isUp ? theme.up : theme.danger

        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(symbol)
                        .font(theme.mono(16, weight: .bold))
                        .foregroundStyle(theme.fg)
                    if let name = data?.name {
                        Text(name)
                            .font(theme.font(12))
                            .foregroundStyle(theme.muted)
                            .lineLimit(1)
                    }
                }
                Spacer()
                if let data {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(String(format: "%.2f", data.price))
                            .font(theme.mono(16, weight: .semibold))
                            .foregroundStyle(theme.fg)
                        Text(String(format: "%+.2f (%+.2f%%)", data.change, data.changePercent))
                            .font(theme.mono(11, weight: .medium))
                            .foregroundStyle(lineColor)
                    }
                }
                Button {
                    store.removeStockSymbol(symbol)
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption)
                        .foregroundStyle(theme.muted)
                        .padding(.leading, 8)
                }
            }

            if let points = data?.points, points.count >= 2 {
                SparklineView(points: points, color: lineColor)
                    .frame(height: 54)
            }
        }
        .builderCard()
    }
}

private struct SparklineView: View {
    let points: [Double]
    let color: Color

    var body: some View {
        GeometryReader { geo in
            let minVal = points.min() ?? 0
            let maxVal = points.max() ?? 1
            let span = max(0.0001, maxVal - minVal)

            Path { path in
                for (index, value) in points.enumerated() {
                    let x = geo.size.width * CGFloat(index) / CGFloat(max(1, points.count - 1))
                    let y = geo.size.height * (1.0 - CGFloat((value - minVal) / span))
                    if index == 0 {
                        path.move(to: CGPoint(x: x, y: y))
                    } else {
                        path.addLine(to: CGPoint(x: x, y: y))
                    }
                }
            }
            .stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        }
    }
}

struct TimersView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var label = ""
    @State private var minutesText = "5"

    // Alarms
    @State private var alarmTime: Date = Calendar.current.date(bySettingHour: 7, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var alarmLabel = ""
    @State private var alarmDays: Set<Int> = []

    // World Clocks
    @State private var customZoneInput = ""

    private let presets: [(label: String, seconds: Int)] = [
        ("1m", 60), ("5m", 300), ("10m", 600), ("25m Pomodoro", 1500),
    ]

    private let dayButtons: [(day: Int, short: String)] = [
        (1, "M"), (2, "T"), (3, "W"), (4, "T"), (5, "F"), (6, "S"), (7, "S"),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                timersSection
                alarmsSection
                worldClocksSection
            }
            .padding(14)
            .padding(.bottom, 24)
        }
    }

    private var timersSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                Text("New Timer")
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.muted)
                    .textCase(.uppercase)

                HStack(spacing: 10) {
                    TextField("Label (e.g. Tea)", text: $label)
                        .textFieldStyle(.plain)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 9)
                        .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))

                    TextField("Min", text: $minutesText)
                        .textFieldStyle(.plain)
                        .keyboardType(.numberPad)
                        .font(theme.mono(14))
                        .foregroundStyle(theme.fg)
                        .frame(width: 60)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 9)
                        .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))

                    Button("Start") {
                        let mins = max(1, Int(minutesText) ?? 5)
                        store.addTimer(label: label.isEmpty ? "\(mins)m timer" : label, seconds: mins * 60)
                        label = ""
                    }
                    .font(theme.font(14, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(presets, id: \.label) { preset in
                            Button(preset.label) {
                                store.addTimer(label: preset.label, seconds: preset.seconds)
                            }
                            .font(theme.mono(12, weight: .medium))
                            .foregroundStyle(theme.accent)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(theme.surfaceAlt, in: Capsule())
                        }
                    }
                }
            }
            .builderCard()

            TimelineView(.periodic(from: .now, by: 1)) { context in
                VStack(spacing: 10) {
                    if store.timers.isEmpty {
                        Text("No active timers. Notifications fire even if the app is backgrounded.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                            .padding(.top, 4)
                    } else {
                        ForEach(store.timers) { timer in
                            let rem = timer.currentRemaining(at: context.date)
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(timer.label)
                                        .font(theme.font(15, weight: .semibold))
                                        .foregroundStyle(theme.fg)
                                    Text(rem == 0 ? "Done" : TimeFormatters.seconds(rem))
                                        .font(theme.mono(24, weight: .bold))
                                        .foregroundStyle(rem == 0 ? theme.up : theme.accent)
                                }
                                Spacer()
                                Button {
                                    store.toggleTimer(id: timer.id)
                                } label: {
                                    Image(systemName: timer.isRunning ? "pause.fill" : "play.fill")
                                        .foregroundStyle(theme.fg)
                                        .padding(8)
                                }
                                Button {
                                    store.resetTimer(id: timer.id)
                                } label: {
                                    Image(systemName: "arrow.counterclockwise")
                                        .foregroundStyle(theme.muted)
                                        .padding(8)
                                }
                                Button {
                                    store.deleteTimer(id: timer.id)
                                } label: {
                                    Image(systemName: "trash")
                                        .foregroundStyle(theme.danger)
                                        .padding(8)
                                }
                            }
                            .builderCard()
                        }
                    }
                }
            }
        }
    }

    private var alarmsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Alarms")
                .font(theme.font(13, weight: .semibold))
                .foregroundStyle(theme.muted)
                .textCase(.uppercase)

            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    DatePicker("Time", selection: $alarmTime, displayedComponents: .hourAndMinute)
                        .labelsHidden()
                        .tint(theme.accent)

                    TextField("Alarm label (optional)", text: $alarmLabel)
                        .textFieldStyle(.plain)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: 8))

                    Button("Add") {
                        let comps = Calendar.current.dateComponents([.hour, .minute], from: alarmTime)
                        store.addAlarm(
                            hour: comps.hour ?? 7,
                            minute: comps.minute ?? 0,
                            label: alarmLabel,
                            days: Array(alarmDays).sorted()
                        )
                        alarmLabel = ""
                        alarmDays.removeAll()
                    }
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))
                }

                HStack(spacing: 6) {
                    ForEach(dayButtons, id: \.day) { item in
                        let selected = alarmDays.contains(item.day)
                        Button(item.short) {
                            if selected {
                                alarmDays.remove(item.day)
                            } else {
                                alarmDays.insert(item.day)
                            }
                        }
                        .font(theme.mono(11, weight: .semibold))
                        .foregroundStyle(selected ? theme.onAccent : theme.muted)
                        .frame(width: 28, height: 28)
                        .background(selected ? theme.accent : theme.surfaceAlt, in: Circle())
                    }
                    Spacer()
                }
            }
            .builderCard()

            if store.alarms.isEmpty {
                Text("No alarms yet. Alarms sync across your Builder devices.")
                    .font(theme.font(13))
                    .foregroundStyle(theme.muted)
            } else {
                ForEach(store.alarms, id: \.stableId) { alarm in
                    let id = alarm["id"]?.stringValue ?? ""
                    let hour = alarm["hour"]?.intValue ?? 0
                    let minute = alarm["minute"]?.intValue ?? 0
                    let enabled = alarm["enabled"]?.boolValue != false
                    let name = alarm["label"]?.stringValue ?? ""
                    let days = (alarm["days"]?.arrayValue ?? []).compactMap { $0.intValue }

                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(TimeFormatters.alarmTime(hour: hour, minute: minute))
                                .font(theme.mono(22, weight: .bold))
                                .foregroundStyle(enabled ? theme.fg : theme.muted)
                            HStack(spacing: 6) {
                                if !name.isEmpty {
                                    Text(name)
                                        .font(theme.font(12, weight: .medium))
                                        .foregroundStyle(theme.fg)
                                }
                                Text(TimeFormatters.alarmDaysSummary(days))
                                    .font(theme.mono(11))
                                    .foregroundStyle(theme.muted)
                            }
                        }
                        Spacer()
                        Toggle("", isOn: Binding(
                            get: { enabled },
                            set: { _ in store.toggleAlarm(id: id) }
                        ))
                        .labelsHidden()
                        .tint(theme.accent)

                        Button {
                            store.deleteAlarm(id: id)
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

    private var worldClocksSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("World Clocks")
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.muted)
                    .textCase(.uppercase)
                Spacer()
                Menu {
                    ForEach(WorldClockZonePreset.common) { preset in
                        Button("\(preset.label) (\(preset.zoneId))") {
                            store.addWorldClock(label: preset.label, zoneId: preset.zoneId)
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus.circle")
                        Text("Add City")
                    }
                    .font(theme.font(12, weight: .semibold))
                    .foregroundStyle(theme.accent)
                }
            }

            HStack(spacing: 8) {
                TextField("IANA zone (e.g. Asia/Tokyo)", text: $customZoneInput)
                    .textFieldStyle(.plain)
                    .font(theme.font(13))
                    .foregroundStyle(theme.fg)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onSubmit(addCustomZone)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
                    )

                Button("Add", action: addCustomZone)
                    .font(theme.font(13, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))
            }

            if store.worldClocks.isEmpty {
                Text("No world clocks added yet.")
                    .font(theme.font(13))
                    .foregroundStyle(theme.muted)
            } else {
                TimelineView(.periodic(from: .now, by: 30)) { context in
                    VStack(spacing: 8) {
                        ForEach(store.worldClocks, id: \.stableId) { zone in
                            let id = zone["id"]?.stringValue ?? ""
                            let zoneLabel = zone["label"]?.stringValue ?? "Zone"
                            let zoneId = zone["zoneId"]?.stringValue ?? "UTC"

                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(zoneLabel)
                                        .font(theme.font(15, weight: .semibold))
                                        .foregroundStyle(theme.fg)
                                    Text(zoneId)
                                        .font(theme.mono(11))
                                        .foregroundStyle(theme.muted)
                                }
                                Spacer()
                                Text(TimeFormatters.zoneClock(zoneId: zoneId, date: context.date))
                                    .font(theme.mono(20, weight: .bold))
                                    .foregroundStyle(theme.accent)
                                Button {
                                    store.deleteWorldClock(id: id)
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
        }
    }

    private func addCustomZone() {
        let trimmed = customZoneInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if let preset = WorldClockZonePreset.common.first(where: {
            $0.label.lowercased() == trimmed.lowercased() || $0.zoneId.lowercased() == trimmed.lowercased()
        }) {
            store.addWorldClock(label: preset.label, zoneId: preset.zoneId)
        } else {
            store.addWorldClock(label: "", zoneId: trimmed)
        }
        customZoneInput = ""
    }
}
