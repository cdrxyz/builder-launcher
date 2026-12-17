import BuilderCore
import SwiftUI

struct TasksView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var newTaskText = ""
    @State private var showCompleted = false
    @State private var editingId: String?
    @State private var editingText = ""

    var body: some View {
        VStack(spacing: 0) {
            addTaskBar
            List {
                Section {
                    if store.openTasks.isEmpty {
                        Text("All caught up.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                            .listRowBackground(theme.bg)
                    } else {
                        ForEach(store.openTasks, id: \.stableId) { task in
                            taskRow(task, isDone: false)
                        }
                    }
                }

                if !store.doneTasks.isEmpty {
                    Section {
                        Button {
                            showCompleted.toggle()
                        } label: {
                            HStack {
                                Text("Completed (\(store.doneTasks.count))")
                                    .font(theme.font(13, weight: .semibold))
                                    .foregroundStyle(theme.muted)
                                Spacer()
                                Image(systemName: showCompleted ? "chevron.up" : "chevron.down")
                                    .font(.caption)
                                    .foregroundStyle(theme.muted)
                            }
                        }
                        .listRowBackground(theme.bg)

                        if showCompleted {
                            ForEach(store.doneTasks, id: \.stableId) { task in
                                taskRow(task, isDone: true)
                            }
                        }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
        .sheet(isPresented: Binding(
            get: { editingId != nil },
            set: { if !$0 { editingId = nil } }
        )) {
            editTaskSheet
                .presentationDetents([.height(220)])
                .environment(\.builderTheme, theme)
        }
    }

    private var addTaskBar: some View {
        HStack(spacing: 10) {
            TextField("New task…", text: $newTaskText)
                .textFieldStyle(.plain)
                .font(theme.font(15))
                .foregroundStyle(theme.fg)
                .onSubmit(submitNewTask)
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

            Button("Add", action: submitNewTask)
                .font(theme.font(14, weight: .semibold))
                .foregroundStyle(theme.onAccent)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
        }
        .padding(14)
    }

    private func taskRow(_ task: [String: JsonValue], isDone: Bool) -> some View {
        let id = task["id"]?.stringValue ?? ""
        let text = task["text"]?.stringValue ?? ""
        return HStack(spacing: 12) {
            Button {
                store.toggleTask(id: id)
            } label: {
                Image(systemName: isDone ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 20))
                    .foregroundStyle(isDone ? theme.up : theme.accent)
            }
            .buttonStyle(.plain)

            Button {
                editingId = id
                editingText = text
            } label: {
                Text(text)
                    .font(theme.font(15))
                    .foregroundStyle(isDone ? theme.muted : theme.fg)
                    .strikethrough(isDone)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 4)
        .listRowBackground(theme.bg)
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) {
                store.deleteItem(id: id)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    private var editTaskSheet: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 14) {
                Text("Edit task")
                    .font(theme.font(17, weight: .semibold))
                    .foregroundStyle(theme.fg)
                TextField("Task text", text: $editingText)
                    .textFieldStyle(.plain)
                    .font(theme.font(15))
                    .foregroundStyle(theme.fg)
                    .padding(12)
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))
                HStack {
                    Button("Cancel") { editingId = nil }
                        .foregroundStyle(theme.muted)
                    Spacer()
                    Button("Save") {
                        if let id = editingId {
                            store.editTask(id: id, text: editingText)
                        }
                        editingId = nil
                    }
                    .font(theme.font(14, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))
                }
            }
            .padding(20)
        }
    }

    private func submitNewTask() {
        let trimmed = newTaskText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        store.addTask(trimmed)
        newTaskText = ""
    }
}

struct HabitsView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var phrase = ""
    @State private var editingHabitId: String?
    @State private var editName = ""
    @State private var editKind = "daily"
    @State private var editEveryMinutes = 240
    @State private var editTimeDate = Date()
    @State private var editStartDate = Date()
    @State private var editStartDateTouched = false
    @State private var editOriginalStartDate = ""
    @State private var editRemind = true

    private static let repeatOptions: [(String, String)] = [
        ("daily", "Daily"),
        ("weekly", "Weekly"),
        ("monthly", "Monthly"),
        ("yearly", "Yearly"),
        ("interval", "Interval"),
    ]

    var body: some View {
        VStack(spacing: 0) {
            addHabitBar
            ScrollView {
                VStack(spacing: 12) {
                    if store.habits.isEmpty {
                        Text("Add a habit like \"Walk daily\", \"Trash weekly on Tuesday\", \"Rent monthly on the 1st\", or \"Taxes yearly every Feb 28\".")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                            .padding(.top, 24)
                    } else {
                        ForEach(store.habits, id: \.stableId) { habit in
                            habitCard(habit)
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 24)
            }
        }
        .sheet(isPresented: Binding(
            get: { editingHabitId != nil },
            set: { if !$0 { editingHabitId = nil } }
        )) {
            editHabitSheet
                .environment(\.builderTheme, theme)
        }
    }

    private var addHabitBar: some View {
        HStack(spacing: 10) {
            TextField("e.g. Trash weekly on Tuesday", text: $phrase)
                .textFieldStyle(.plain)
                .font(theme.font(14))
                .foregroundStyle(theme.fg)
                .onSubmit(submitHabit)
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

            Button("Add", action: submitHabit)
                .font(theme.font(14, weight: .semibold))
                .foregroundStyle(theme.onAccent)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
        }
        .padding(14)
    }

    private func habitCard(_ habit: [String: JsonValue]) -> some View {
        let id = habit["id"]?.stringValue ?? ""
        let name = habit["name"]?.stringValue ?? "Habit"
        let kind = habit["kind"]?.stringValue ?? "daily"
        let every = habit["everyMinutes"]?.intValue ?? 0
        let times = (habit["times"]?.arrayValue ?? []).compactMap { $0.intValue }
        let startDate = habit["startDate"]?.stringValue ?? store.habitAnchorParts(habit).isoString
        let draft = HabitDraft(
            name: name,
            kind: kind,
            everyMinutes: every,
            times: times.isEmpty ? [CommandCore.defaultHabitMinute] : times,
            startDate: startDate
        )
        let schedule = CommandCore.formatHabitSchedule(draft)
        let dueToday = store.isHabitDueToday(habit)
        let doneToday = store.isHabitDoneToday(habit)
        let progress = store.habitTodayProgress(habit)

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Button {
                    if dueToday {
                        store.toggleHabitToday(habitId: id)
                    }
                } label: {
                    Image(systemName: doneToday ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 22))
                        .foregroundStyle(doneToday ? theme.up : theme.accent)
                        .opacity(dueToday ? 1.0 : 0.35)
                }
                .disabled(!dueToday)

                Button {
                    beginEditHabit(habit)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name)
                            .font(theme.font(15, weight: .semibold))
                            .foregroundStyle(theme.fg)
                        HStack(spacing: 6) {
                            Text(schedule)
                                .font(theme.mono(11))
                                .foregroundStyle(theme.muted)
                            if progress.total > 1 {
                                Text("· \(progress.done)/\(progress.total) today")
                                    .font(theme.mono(11))
                                    .foregroundStyle(progress.done >= progress.total ? theme.up : theme.accent)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.plain)

                Button {
                    store.scheduleHabitReminder(habit: habit)
                } label: {
                    Image(systemName: "bell")
                        .font(.system(size: 14))
                        .foregroundStyle(theme.muted)
                }

                Button {
                    store.deleteHabit(id: id)
                } label: {
                    Image(systemName: "trash")
                        .font(.system(size: 14))
                        .foregroundStyle(theme.danger)
                }
            }

            // 14-day progress strip (oldest -> today)
            HStack(spacing: 5) {
                ForEach(Array((0..<14).reversed()), id: \.self) { daysAgo in
                    let done = store.isHabitDone(habitId: id, daysAgo: daysAgo)
                    RoundedRectangle(cornerRadius: 3)
                        .fill(done ? theme.up : theme.line)
                        .frame(height: 10)
                        .frame(maxWidth: .infinity)
                }
            }
        }
        .builderCard()
    }

    private func beginEditHabit(_ habit: [String: JsonValue]) {
        editingHabitId = habit["id"]?.stringValue
        editName = habit["name"]?.stringValue ?? ""
        editKind = (habit["kind"]?.stringValue ?? "daily").lowercased()
        if !Self.repeatOptions.contains(where: { $0.0 == editKind }) {
            editKind = "daily"
        }
        editEveryMinutes = max(30, habit["everyMinutes"]?.intValue ?? 240)
        editRemind = habit["remind"]?.boolValue ?? true
        editOriginalStartDate = habit["startDate"]?.stringValue ?? ""
        editStartDateTouched = false

        let minute = (habit["times"]?.arrayValue ?? []).first?.intValue ?? CommandCore.defaultHabitMinute
        var timeComps = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        timeComps.hour = minute / 60
        timeComps.minute = minute % 60
        editTimeDate = Calendar.current.date(from: timeComps) ?? Date()

        let anchor = store.habitAnchorParts(habit)
        editStartDate = Calendar.current.date(
            from: DateComponents(year: anchor.year, month: anchor.month, day: anchor.day)
        ) ?? Date()
    }

    private var startDateSummary: String {
        let comps = Calendar.current.dateComponents([.year, .month, .day], from: editStartDate)
        let y = comps.year ?? 2026
        let m = comps.month ?? 1
        let d = comps.day ?? 1
        switch editKind {
        case "weekly":
            return "Repeats every \(CommandCore.weekdayName(CommandCore.isoWeekday(year: y, month: m, day: d)))."
        case "monthly":
            return "Repeats on the \(CommandCore.ordinalDay(d)) of each month."
        case "yearly":
            return "Repeats every \(CommandCore.shortMonthName(m)) \(d)."
        default:
            return "Starts \(CommandCore.HabitDateParts(year: y, month: m, day: d).isoString)."
        }
    }

    private var editHabitSheet: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Edit habit")
                        .font(theme.font(17, weight: .semibold))
                        .foregroundStyle(theme.fg)

                    TextField("Habit name", text: $editName)
                        .textFieldStyle(.plain)
                        .font(theme.font(15))
                        .foregroundStyle(theme.fg)
                        .padding(12)
                        .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

                    VStack(alignment: .leading, spacing: 8) {
                        Text("Repeat")
                            .font(theme.font(12, weight: .semibold))
                            .foregroundStyle(theme.muted)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 84))], spacing: 8) {
                            ForEach(Self.repeatOptions, id: \.0) { opt, label in
                                Button(label) {
                                    editKind = opt
                                }
                                .font(theme.font(13, weight: .semibold))
                                .foregroundStyle(editKind == opt ? theme.onAccent : theme.fg)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 8)
                                .background(editKind == opt ? theme.accent : theme.surface, in: RoundedRectangle(cornerRadius: 8))
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        DatePicker(
                            "Start date",
                            selection: Binding(
                                get: { editStartDate },
                                set: {
                                    editStartDate = $0
                                    editStartDateTouched = true
                                }
                            ),
                            displayedComponents: .date
                        )
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)
                        Text(startDateSummary)
                            .font(theme.font(12))
                            .foregroundStyle(theme.muted)
                    }

                    if editKind == "interval" {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Every")
                                .font(theme.font(12, weight: .semibold))
                                .foregroundStyle(theme.muted)
                            Picker("Every", selection: $editEveryMinutes) {
                                ForEach([30, 60, 120, 180, 240, 360, 480, 720], id: \.self) { mins in
                                    Text(mins % 60 == 0 ? "\(mins / 60)h" : "\(mins)m").tag(mins)
                                }
                            }
                            .pickerStyle(.segmented)
                        }
                    }

                    DatePicker("Alarm time", selection: $editTimeDate, displayedComponents: .hourAndMinute)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)

                    Toggle("Alarm", isOn: $editRemind)
                        .font(theme.font(14))
                        .foregroundStyle(theme.fg)

                    HStack {
                        Button("Cancel") { editingHabitId = nil }
                            .foregroundStyle(theme.muted)
                        Spacer()
                        Button("Save") {
                            saveEditedHabit()
                        }
                        .font(theme.font(14, weight: .semibold))
                        .foregroundStyle(theme.onAccent)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(theme.accent, in: RoundedRectangle(cornerRadius: 8))
                    }
                }
                .padding(20)
            }
        }
    }

    private func saveEditedHabit() {
        guard let id = editingHabitId else { return }
        let timeComps = Calendar.current.dateComponents([.hour, .minute], from: editTimeDate)
        let minute = (timeComps.hour ?? 8) * 60 + (timeComps.minute ?? 0)
        let dateComps = Calendar.current.dateComponents([.year, .month, .day], from: editStartDate)
        let iso = CommandCore.HabitDateParts(
            year: dateComps.year ?? 2026,
            month: dateComps.month ?? 1,
            day: dateComps.day ?? 1
        ).isoString
        let needsStart = editKind == "weekly" || editKind == "monthly" || editKind == "yearly"
        let finalStart = (needsStart || editStartDateTouched || !editOriginalStartDate.isEmpty) ? iso : ""
        store.updateHabit(
            id: id,
            name: editName,
            kind: editKind,
            everyMinutes: editKind == "interval" ? editEveryMinutes : 0,
            times: [minute],
            remind: editRemind,
            startDate: finalStart
        )
        editingHabitId = nil
    }

    private func submitHabit() {
        if store.addHabit(phrase: phrase) {
            phrase = ""
        }
    }
}
