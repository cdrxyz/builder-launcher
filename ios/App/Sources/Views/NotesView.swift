import BuilderCore
import SwiftUI

struct NotesListView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var newTitle = ""
    @State private var shareNoteId: String?

    var body: some View {
        VStack(spacing: 0) {
            if !store.noteInvites.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Pending note invites")
                        .font(theme.font(12, weight: .semibold))
                        .foregroundStyle(theme.accent)
                    ForEach(store.noteInvites) { inv in
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(inv.title.isEmpty ? "Shared note" : inv.title)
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

            HStack(spacing: 10) {
                TextField("New note title…", text: $newTitle)
                    .textFieldStyle(.plain)
                    .font(theme.font(15))
                    .foregroundStyle(theme.fg)
                    .onSubmit(createNote)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(theme.line, lineWidth: 1))

                Button("New", action: createNote)
                    .font(theme.font(14, weight: .semibold))
                    .foregroundStyle(theme.onAccent)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(theme.accent, in: RoundedRectangle(cornerRadius: 10))
            }
            .padding(14)

            List {
                if store.notes.isEmpty {
                    Text("No notes yet.")
                        .font(theme.font(14))
                        .foregroundStyle(theme.muted)
                        .listRowBackground(theme.bg)
                } else {
                    ForEach(store.notes, id: \.stableId) { note in
                        let id = note["id"]?.stringValue ?? ""
                        let raw = note["text"]?.stringValue ?? ""
                        let lines = raw.split(separator: "\n", omittingEmptySubsequences: true)
                        let title = (lines.first.map(String.init) ?? "Untitled")
                            .replacingOccurrences(of: "#", with: "")
                            .trimmingCharacters(in: .whitespacesAndNewlines)
                        let preview = lines.dropFirst().first.map(String.init) ?? ""
                        let stamp = note["updatedAt"]?.int64Value ?? note["createdAt"]?.int64Value ?? 0
                        let shareMeta = store.shareResource(id: id)
                        let isOwner = shareMeta?.isOwner != false

                        Button {
                            store.navigate(to: .noteDetail(id))
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(title.isEmpty ? "Untitled" : title)
                                        .font(theme.font(15, weight: .semibold))
                                        .foregroundStyle(theme.fg)
                                        .lineLimit(1)
                                    if let meta = shareMeta, (!meta.isOwner || !meta.members.isEmpty) {
                                        Image(systemName: "person.2.fill")
                                            .font(.system(size: 11))
                                            .foregroundStyle(theme.accent)
                                    }
                                    Spacer()
                                    Text(TimeFormatters.shortDate(stamp))
                                        .font(theme.mono(11))
                                        .foregroundStyle(theme.muted)
                                }
                                if !preview.isEmpty {
                                    Text(preview)
                                        .font(theme.font(13))
                                        .foregroundStyle(theme.muted)
                                        .lineLimit(2)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        .listRowBackground(theme.bg)
                        .swipeActions(edge: .trailing) {
                            if isOwner {
                                Button(role: .destructive) {
                                    store.deleteItem(id: id)
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                            }
                            Button {
                                store.shareStatusMessage = ""
                                shareNoteId = id
                            } label: {
                                Label("Share", systemImage: "person.badge.plus")
                            }
                            .tint(theme.accent)
                        }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
        .sheet(isPresented: Binding(
            get: { shareNoteId != nil },
            set: { if !$0 { shareNoteId = nil; store.shareStatusMessage = "" } }
        )) {
            if let nid = shareNoteId {
                NoteSettingsSheet(store: store, noteId: nid) {
                    shareNoteId = nil
                }
                .environment(\.builderTheme, theme)
            }
        }
    }

    private func createNote() {
        let id = store.addNote(title: newTitle)
        newTitle = ""
        store.navigate(to: .noteDetail(id))
    }
}

private enum MarkdownBlock: Identifiable {
    case heading(id: Int, level: Int, text: String)
    case codeBlock(id: Int, language: String, code: String)
    case checklist(id: Int, lineIndex: Int, checked: Bool, text: String)
    case bullet(id: Int, text: String)
    case numbered(id: Int, number: String, text: String)
    case blockquote(id: Int, text: String)
    case horizontalRule(id: Int)
    case paragraph(id: Int, text: String)
    case spacer(id: Int)

    var id: Int {
        switch self {
        case .heading(let id, _, _),
             .codeBlock(let id, _, _),
             .checklist(let id, _, _, _),
             .bullet(let id, _),
             .numbered(let id, _, _),
             .blockquote(let id, _),
             .horizontalRule(let id),
             .paragraph(let id, _),
             .spacer(let id):
            return id
        }
    }
}

struct NoteDetailView: View {
    @ObservedObject var store: AppStore
    let noteId: String
    @Environment(\.builderTheme) private var theme

    @State private var text: String = ""
    @State private var isPreview: Bool = false
    @State private var loaded: Bool = false
    @State private var showNoteSettings: Bool = false

    private var storeNoteText: String {
        store.notes.first(where: { ($0["id"]?.stringValue ?? "") == noteId })?["text"]?.stringValue ?? ""
    }

    private var isOwner: Bool {
        store.shareResource(id: noteId)?.isOwner != false
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Picker("Mode", selection: $isPreview) {
                    Text("Edit").tag(false)
                    Text("Preview").tag(true)
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 190)

                Spacer()

                Button {
                    store.shareStatusMessage = ""
                    showNoteSettings = true
                } label: {
                    Image(systemName: "person.2")
                        .foregroundStyle(theme.accent)
                }

                if isOwner {
                    Button {
                        store.deleteItem(id: noteId)
                        store.goBack()
                    } label: {
                        Image(systemName: "trash")
                            .foregroundStyle(theme.danger)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)

            if isPreview {
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(parseMarkdownBlocks(text)) { block in
                            markdownBlockView(block)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                }
            } else {
                TextEditor(text: $text)
                    .font(theme.mono(15))
                    .foregroundStyle(theme.fg)
                    .scrollContentBackground(.hidden)
                    .background(theme.bg)
                    .padding(.horizontal, 12)
                    .onChange(of: text) { _, next in
                        if loaded && next != storeNoteText {
                            store.updateNote(id: noteId, text: next)
                        }
                    }
            }
        }
        .onAppear {
            text = storeNoteText
            loaded = true
        }
        .onChange(of: storeNoteText) { _, remote in
            if loaded && remote != text {
                text = remote
            }
        }
        .onDisappear {
            store.flushPendingSave()
        }
        .sheet(isPresented: $showNoteSettings) {
            NoteSettingsSheet(store: store, noteId: noteId) {
                showNoteSettings = false
                if !store.notes.contains(where: { ($0["id"]?.stringValue ?? "") == noteId }) {
                    store.goBack()
                }
            }
            .environment(\.builderTheme, theme)
        }
    }

    private func parseMarkdownBlocks(_ source: String) -> [MarkdownBlock] {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var blocks: [MarkdownBlock] = []
        var idx = 0
        var blockId = 0

        while idx < lines.count {
            let line = lines[idx]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.hasPrefix("```") {
                let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                idx += 1
                var codeLines: [String] = []
                while idx < lines.count && !lines[idx].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                    codeLines.append(lines[idx])
                    idx += 1
                }
                if idx < lines.count {
                    idx += 1
                }
                blocks.append(.codeBlock(id: blockId, language: lang, code: codeLines.joined(separator: "\n")))
                blockId += 1
                continue
            }

            if trimmed.isEmpty {
                blocks.append(.spacer(id: blockId))
                blockId += 1
                idx += 1
                continue
            }

            if isHorizontalRule(trimmed) {
                blocks.append(.horizontalRule(id: blockId))
                blockId += 1
                idx += 1
                continue
            }

            if trimmed.hasPrefix("#### ") {
                blocks.append(.heading(id: blockId, level: 4, text: String(trimmed.dropFirst(5))))
            } else if trimmed.hasPrefix("### ") {
                blocks.append(.heading(id: blockId, level: 3, text: String(trimmed.dropFirst(4))))
            } else if trimmed.hasPrefix("## ") {
                blocks.append(.heading(id: blockId, level: 2, text: String(trimmed.dropFirst(3))))
            } else if trimmed.hasPrefix("# ") {
                blocks.append(.heading(id: blockId, level: 1, text: String(trimmed.dropFirst(2))))
            } else if trimmed.hasPrefix("- [ ] ") || trimmed.hasPrefix("* [ ] ") {
                blocks.append(.checklist(id: blockId, lineIndex: idx, checked: false, text: String(trimmed.dropFirst(6))))
            } else if trimmed.hasPrefix("- [x] ") || trimmed.hasPrefix("- [X] ")
                || trimmed.hasPrefix("* [x] ") || trimmed.hasPrefix("* [X] ")
            {
                blocks.append(.checklist(id: blockId, lineIndex: idx, checked: true, text: String(trimmed.dropFirst(6))))
            } else if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") || trimmed.hasPrefix("+ ") {
                blocks.append(.bullet(id: blockId, text: String(trimmed.dropFirst(2))))
            } else if let numbered = parseNumberedList(trimmed) {
                blocks.append(.numbered(id: blockId, number: numbered.number, text: numbered.body))
            } else if trimmed.hasPrefix(">") {
                var quoteLines: [String] = []
                while idx < lines.count {
                    let qTrim = lines[idx].trimmingCharacters(in: .whitespaces)
                    guard qTrim.hasPrefix(">") else { break }
                    var content = String(qTrim.dropFirst(1))
                    if content.hasPrefix(" ") { content.removeFirst() }
                    quoteLines.append(content)
                    idx += 1
                }
                blocks.append(.blockquote(id: blockId, text: quoteLines.joined(separator: "\n")))
                blockId += 1
                continue
            } else {
                blocks.append(.paragraph(id: blockId, text: line))
            }
            blockId += 1
            idx += 1
        }
        return blocks
    }

    private func isHorizontalRule(_ trimmed: String) -> Bool {
        let stripped = trimmed.replacingOccurrences(of: " ", with: "")
        guard stripped.count >= 3 else { return false }
        return stripped.allSatisfy({ $0 == "-" })
            || stripped.allSatisfy({ $0 == "*" })
            || stripped.allSatisfy({ $0 == "_" })
    }

    private func parseNumberedList(_ trimmed: String) -> (number: String, body: String)? {
        guard let dotIdx = trimmed.firstIndex(of: "."), dotIdx > trimmed.startIndex else { return nil }
        let prefix = trimmed[..<dotIdx]
        guard prefix.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        let afterDot = trimmed.index(after: dotIdx)
        guard afterDot < trimmed.endIndex, trimmed[afterDot] == " " else { return nil }
        let bodyStart = trimmed.index(after: afterDot)
        return (String(prefix) + ".", String(trimmed[bodyStart...]))
    }

    private func toggleChecklist(at lineIndex: Int) {
        var lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        guard lineIndex >= 0, lineIndex < lines.count else { return }
        let line = lines[lineIndex]
        if let range = line.range(of: "[ ] ") {
            lines[lineIndex] = line.replacingCharacters(in: range, with: "[x] ")
        } else if let range = line.range(of: "[x] ") {
            lines[lineIndex] = line.replacingCharacters(in: range, with: "[ ] ")
        } else if let range = line.range(of: "[X] ") {
            lines[lineIndex] = line.replacingCharacters(in: range, with: "[ ] ")
        }
        let updated = lines.joined(separator: "\n")
        text = updated
        store.updateNote(id: noteId, text: updated)
    }

    private func inlineMarkdownText(_ content: String) -> Text {
        if let attributed = try? AttributedString(
            markdown: content,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        ) {
            return Text(attributed)
        }
        return Text(content)
    }

    @ViewBuilder
    private func markdownBlockView(_ block: MarkdownBlock) -> some View {
        switch block {
        case .heading(_, let level, let content):
            let size: CGFloat = level == 1 ? 23 : (level == 2 ? 19 : (level == 3 ? 16 : 15))
            Text(content)
                .font(theme.font(size, weight: level == 1 ? .bold : .semibold))
                .foregroundStyle(theme.fg)
                .padding(.top, level <= 2 ? 4 : 2)

        case .codeBlock(_, let language, let code):
            VStack(alignment: .leading, spacing: 4) {
                if !language.isEmpty {
                    Text(language)
                        .font(theme.mono(10, weight: .semibold))
                        .foregroundStyle(theme.muted)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(code)
                        .font(theme.mono(13))
                        .foregroundStyle(theme.fg)
                        .textSelection(.enabled)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(theme.surfaceAlt, in: RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: theme.cardRadius, style: .continuous)
                    .strokeBorder(theme.showsCardBorder ? theme.line : Color.clear, lineWidth: 1)
            )

        case .checklist(_, let lineIndex, let checked, let content):
            Button {
                toggleChecklist(at: lineIndex)
            } label: {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: checked ? "checkmark.square.fill" : "square")
                        .font(.system(size: 16))
                        .foregroundStyle(checked ? theme.up : theme.accent)
                        .padding(.top, 2)
                    inlineMarkdownText(content)
                        .strikethrough(checked)
                        .font(theme.font(15))
                        .foregroundStyle(checked ? theme.muted : theme.fg)
                        .multilineTextAlignment(.leading)
                }
            }
            .buttonStyle(.plain)

        case .bullet(_, let content):
            HStack(alignment: .top, spacing: 8) {
                Text("•")
                    .font(theme.font(15, weight: .bold))
                    .foregroundStyle(theme.accent)
                inlineMarkdownText(content)
                    .font(theme.font(15))
                    .foregroundStyle(theme.fg)
                    .multilineTextAlignment(.leading)
            }
            .padding(.leading, 4)

        case .numbered(_, let number, let content):
            HStack(alignment: .top, spacing: 8) {
                Text(number)
                    .font(theme.mono(14, weight: .semibold))
                    .foregroundStyle(theme.accent)
                    .frame(minWidth: 22, alignment: .trailing)
                inlineMarkdownText(content)
                    .font(theme.font(15))
                    .foregroundStyle(theme.fg)
                    .multilineTextAlignment(.leading)
            }

        case .blockquote(_, let content):
            HStack(alignment: .top, spacing: 10) {
                Rectangle()
                    .fill(theme.accent)
                    .frame(width: 3)
                inlineMarkdownText(content)
                    .italic()
                    .font(theme.font(15))
                    .foregroundStyle(theme.muted)
                    .multilineTextAlignment(.leading)
            }
            .padding(.vertical, 4)
            .padding(.horizontal, 8)
            .background(theme.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 6, style: .continuous))

        case .horizontalRule:
            Rectangle()
                .fill(theme.line)
                .frame(height: 1)
                .padding(.vertical, 6)

        case .paragraph(_, let content):
            inlineMarkdownText(content)
                .font(theme.font(15))
                .foregroundStyle(theme.fg)
                .textSelection(.enabled)

        case .spacer:
            Spacer().frame(height: 6)
        }
    }
}

struct NoteSettingsSheet: View {
    @ObservedObject var store: AppStore
    let noteId: String
    let onDismiss: () -> Void
    @Environment(\.builderTheme) private var theme

    @State private var inviteEmail = ""

    private var shareMeta: SharedResourceItem? {
        store.shareResource(id: noteId)
    }

    private var isOwner: Bool {
        shareMeta?.isOwner != false
    }

    var body: some View {
        ZStack {
            theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack {
                        Text("Note settings")
                            .font(theme.font(18, weight: .semibold))
                            .foregroundStyle(theme.fg)
                        Spacer()
                        Button("Done", action: onDismiss)
                            .foregroundStyle(theme.accent)
                    }

                    if !isOwner, let owner = shareMeta?.ownerEmail, !owner.isEmpty {
                        Text("Shared by \(owner). You can edit.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                    }

                    Text("Sharing")
                        .font(theme.font(13, weight: .semibold))
                        .foregroundStyle(theme.muted)

                    if store.session?.isSignedIn != true {
                        Text("Sign in to share notes by email.")
                            .font(theme.font(14))
                            .foregroundStyle(theme.muted)
                    } else if isOwner {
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
                                Task { await store.inviteCollaborator(kind: "note", resourceId: noteId, email: email) }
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

                    ForEach(shareMeta?.members ?? []) { member in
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
                            if isOwner {
                                Button("Remove") {
                                    Task { await store.revokeCollaborator(resourceId: noteId, email: member.email) }
                                }
                                .font(theme.font(13))
                                .foregroundStyle(theme.danger)
                            }
                        }
                        .padding(.vertical, 4)
                    }

                    if isOwner {
                        Button(role: .destructive) {
                            store.deleteItem(id: noteId)
                            onDismiss()
                        } label: {
                            Text("Delete note")
                                .font(theme.font(15, weight: .semibold))
                                .foregroundStyle(theme.danger)
                        }
                        .padding(.top, 12)
                    } else if store.session?.isSignedIn == true {
                        Button(role: .destructive) {
                            Task {
                                await store.leaveShared(kind: "note", resourceId: noteId)
                                onDismiss()
                            }
                        } label: {
                            Text("Leave note")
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
