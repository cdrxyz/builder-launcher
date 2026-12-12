import BuilderCore
import SwiftUI

struct TasksView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var newTaskText = ""
    @State private var showCompleted = false
    @State private var editingId: String?
    @State private var editingText = ""
    @State private var movingTaskId: String?
    @State private var showCreateList = false
    @State private var newListName = ""
    @State private var settingsListId: String?

    private var activeTab: TaskListTabItem {
        store.allTaskListTabs.first(where: { $0.id == store.activeTaskListId }) ?? store.allTaskListTabs[0]
    }

    var body: some View {
        VStack(spacing: 0) {
            if !store.listInvites.isEmpty {
                invitesBanner
            }
            listSwitcherBar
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
                .presentationDetents([.height(280)])
                .environment(\.builderTheme, theme)
        }
        .sheet(isPresented: Binding(
            get: { movingTaskId != nil },
            set: { if !$0 { movingTaskId = nil } }
        )) {
            moveTaskSheet
                .presentationDetents([.medium])
                .environment(\.builderTheme, theme)
        }
        .sheet(isPresented: $showCreateList) {
            createListSheet
                .presentationDetents([.height(220)])
                .environment(\.builderTheme, theme)
        }
        .sheet(isPresented: Binding(
            get: { settingsListId != nil },
            set: { if !$0 { settingsListId = nil; store.shareStatusMessage = "" } }
        )) {
            if let lid = settingsListId,
               let tab = store.allTaskListTabs.first(where: { $0.id == lid })
            {
                TaskListSettingsSheet(store: store, tab: tab) {
                    settingsListId = nil
                }
                .environment(\.builderTheme, theme)
            }
        }
    }

    private var invitesBanner: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Pending invites")
                .font(theme.font(12, weight: .semibold))
                .foregroundStyle(theme.accent)
            ForEach(store.listInvites) { inv in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(inv.title.isEmpty ? "Shared list" : inv.title)
                            .font(theme.font(14, weight: .semibold))
                            .foregroundStyle(theme.fg)
                        Text(inv.ownerEmail)
                            .font(theme.font(12))
                            .foregroundStyle(theme.muted)
                    }
                    Spacer()
                    Button("Accept") {
                        Task { await store.acceptInvite(inv) }
                    }
                    .font(theme.font(12, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(theme.accent, in: Capsule())
                    Button("Decline") {
                        Task { await store.declineInvite(inv) }
                    }
                    .font(theme.font(12))
                    .foregroundStyle(theme.muted)
                }
            }
        }
        .padding(12)
        .background(theme.surface)
        .overlay(Rectangle().frame(height: 1).foregroundStyle(theme.line), alignment: .bottom)
    }

    private var listSwitcherBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(store.allTaskListTabs) { tab in
                    let selected = tab.id == store.activeTaskListId
                    Button {
                        store.activeTaskListId = tab.id
                    } label: {
                        HStack(spacing: 4) {
                            Text(tab.name)
                            if tab.shared {
                                Image(systemName: "person.2.fill")
                                    .font(.system(size: 10))
                            }
                        }
                        .font(theme.font(13, weight: selected ? .semibold : .regular))
                        .foregroundStyle(selected ? theme.onAccent : theme.fg)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(selected ? theme.accent : theme.surface, in: Capsule())
                        .overlay(Capsule().strokeBorder(selected ? Color.clear : theme.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }

                Button {
                    newListName = ""
                    showCreateList = true
                } label: {
                    Text("+ List")
                        .font(theme.font(13))
                        .foregroundStyle(theme.muted)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .overlay(Capsule().strokeBorder(theme.line, lineWidth: 1))
                }
                .buttonStyle(.plain)

                if !activeTab.id.isEmpty {
                    Button {
                        store.shareStatusMessage = ""
                        settingsListId = activeTab.id
                    } label: {
                        Image(systemName: "gearshape")
                            .font(.system(size: 14))
                            .foregroundStyle(theme.accent)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 10)
            .padding(.bottom, 2)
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
            if store.allTaskListTabs.count > 1 {
                Button {
                    movingTaskId = id
                } label: {
                    Label("Move", systemImage: "arrow.right.arrow.left")
                }
                .tint(theme.accent)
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
                if store.allTaskListTabs.count > 1, let id = editingId {
                    Button {
                        editingId = nil
                        movingTaskId = id
                    } label: {
                        Label("Move to another list", systemImage: "arrow.right.arrow.left")
                            .font(theme.font(14))
                            .foregroundStyle(theme.accent)
                    }
                }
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

    private var moveTaskSheet: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 12) {
                Text("Move to list")
                    .font(theme.font(17, weight: .semibold))
                    .foregroundStyle(theme.fg)
                ForEach(store.allTaskListTabs.filter { $0.id != store.activeTaskListId }) { dest in
                    Button {
                        if let id = movingTaskId {
                            store.moveTask(id: id, toListId: dest.id)
                        }
                        movingTaskId = nil
                    } label: {
                        HStack {
                            Text(dest.name)
                                .font(theme.font(15))
                                .foregroundStyle(theme.fg)
                            if dest.shared {
                                Text("shared")
                                    .font(theme.mono(11))
                                    .foregroundStyle(theme.muted)
                            }
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption)
                                .foregroundStyle(theme.muted)
                        }
                        .padding(12)
                        .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                }
                Spacer()
            }
            .padding(20)
        }
    }

    private var createListSheet: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 14) {
                Text("New task list")
                    .font(theme.font(17, weight: .semibold))
                    .foregroundStyle(theme.fg)
                TextField("List name", text: $newListName)
                    .textFieldStyle(.plain)
                    .font(theme.font(15))
                    .foregroundStyle(theme.fg)
                    .padding(12)
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))
                HStack {
                    Button("Cancel") { showCreateList = false }
                        .foregroundStyle(theme.muted)
                    Spacer()
                    Button("Create") {
                        store.createTaskList(name: newListName)
                        showCreateList = false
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
        store.addTask(trimmed, listId: store.activeTaskListId)
        newTaskText = ""
    }
}

struct TaskListSettingsSheet: View {
    @ObservedObject var store: AppStore
    let tab: TaskListTabItem
    let onDismiss: () -> Void
    @Environment(\.builderTheme) private var theme

    @State private var nameDraft: String
    @State private var inviteEmail = ""

    init(store: AppStore, tab: TaskListTabItem, onDismiss: @escaping () -> Void) {
        self.store = store
        self.tab = tab
        self.onDismiss = onDismiss
        _nameDraft = State(initialValue: tab.name)
    }

    private var liveTab: TaskListTabItem {
        store.allTaskListTabs.first(where: { $0.id == tab.id }) ?? tab
    }

    var body: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack {
                        Text("List settings")
                            .font(theme.font(18, weight: .semibold))
                            .foregroundStyle(theme.fg)
                        Spacer()
                        Button("Done", action: onDismiss)
                            .foregroundStyle(theme.accent)
                    }

                    if liveTab.isOwner {
                        HStack(spacing: 8) {
                            TextField("List name", text: $nameDraft)
                                .textFieldStyle(.plain)
                                .font(theme.font(15))
                                .foregroundStyle(theme.fg)
                                .padding(10)
                                .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))
                            Button("Save") {
                                store.renameTaskList(id: liveTab.id, name: nameDraft)
                            }
                            .font(theme.font(14, weight: .semibold))
                            .foregroundStyle(theme.onAccent)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                        }
                    } else {
                        Text(liveTab.name)
                            .font(theme.font(16, weight: .semibold))
                            .foregroundStyle(theme.fg)
                        if !liveTab.ownerEmail.isEmpty {
                            Text("Shared by \(liveTab.ownerEmail)")
                                .font(theme.font(13))
                                .foregroundStyle(theme.muted)
                        }
                    }

                    Divider().background(theme.line)
                    Text("Sharing")
                        .font(theme.font(13, weight: .semibold))
                        .foregroundStyle(theme.muted)

                    if store.session?.isSignedIn != true {
                        Text("Sign in to share lists by email.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                    } else if liveTab.isOwner {
                        HStack(spacing: 8) {
                            TextField("collaborator@email.com", text: $inviteEmail)
                                .textInputAutocapitalization(.never)
                                .keyboardType(.emailAddress)
                                .textFieldStyle(.plain)
                                .font(theme.font(14))
                                .foregroundStyle(theme.fg)
                                .padding(10)
                                .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))
                            Button(store.isSharingBusy ? "Sending…" : "Invite") {
                                let email = inviteEmail.trimmingCharacters(in: .whitespacesAndNewlines)
                                guard !email.isEmpty else { return }
                                inviteEmail = ""
                                Task { await store.inviteCollaborator(kind: "list", resourceId: liveTab.id, email: email) }
                            }
                            .disabled(store.isSharingBusy || inviteEmail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            .font(theme.font(14, weight: .semibold))
                            .foregroundStyle(theme.onAccent)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
                        }
                    }

                    if !store.shareStatusMessage.isEmpty {
                        Text(store.shareStatusMessage)
                            .font(theme.font(13))
                            .foregroundStyle(theme.accent)
                    }

                    ForEach(liveTab.members) { member in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(member.email)
                                    .font(theme.font(14))
                                    .foregroundStyle(theme.fg)
                                Text(member.status)
                                    .font(theme.mono(11))
                                    .foregroundStyle(theme.muted)
                            }
                            Spacer()
                            if liveTab.isOwner {
                                Button("Remove") {
                                    Task { await store.revokeCollaborator(resourceId: liveTab.id, email: member.email) }
                                }
                                .font(theme.font(13))
                                .foregroundStyle(theme.danger)
                            }
                        }
                        .padding(.vertical, 4)
                    }

                    if liveTab.isOwner {
                        Button(role: .destructive) {
                            store.deleteTaskList(id: liveTab.id)
                            onDismiss()
                        } label: {
                            Text("Delete list")
                                .font(theme.font(15, weight: .semibold))
                                .foregroundStyle(theme.danger)
                        }
                        .padding(.top, 12)
                    } else if store.session?.isSignedIn == true {
                        Button(role: .destructive) {
                            Task {
                                await store.leaveShared(kind: "list", resourceId: liveTab.id)
                                onDismiss()
                            }
                        } label: {
                            Text("Leave list")
                                .font(theme.font(15, weight: .semibold))
                                .foregroundStyle(theme.danger)
                        }
                        .padding(.top, 12)
                    }
                }
                .padding(20)
            }
        }
    }
}

struct HabitsView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var phrase = ""

    var body: some View {
        VStack(spacing: 0) {
            addHabitBar
            ScrollView {
                VStack(spacing: 12) {
                    if store.habits.isEmpty {
                        Text("Add a habit like \"Walk daily at 7am\" or \"Water every 2 hours\".")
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
    }

    private var addHabitBar: some View {
        HStack(spacing: 10) {
            TextField("e.g. Meditate daily at 8am", text: $phrase)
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
        let draft = HabitDraft(name: name, kind: kind, everyMinutes: every, times: times.isEmpty ? [CommandCore.defaultHabitMinute] : times)
        let schedule = CommandCore.formatHabitSchedule(draft)
        let doneToday = store.isHabitDoneToday(habit)
        let progress = store.habitTodayProgress(habit)

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Button {
                    store.toggleHabitToday(habitId: id)
                } label: {
                    Image(systemName: doneToday ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 22))
                        .foregroundStyle(doneToday ? theme.up : theme.accent)
                }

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

                Spacer()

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

    private func submitHabit() {
        if store.addHabit(phrase: phrase) {
            phrase = ""
        }
    }
}
