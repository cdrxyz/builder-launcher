import BuilderCore
import SwiftUI

struct NotesListView: View {
    @ObservedObject var store: AppStore
    @Environment(\.builderTheme) private var theme

    @State private var newTitle = ""

    var body: some View {
        VStack(spacing: 0) {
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
                    .foregroundStyle(theme.bg)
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
                    ForEach(store.notes, id: \.self) { note in
                        let id = note["id"]?.stringValue ?? ""
                        let raw = note["text"]?.stringValue ?? ""
                        let lines = raw.split(separator: "\n", omittingEmptySubsequences: true)
                        let title = (lines.first.map(String.init) ?? "Untitled")
                            .replacingOccurrences(of: "#", with: "")
                            .trimmingCharacters(in: .whitespacesAndNewlines)
                        let preview = lines.dropFirst().first.map(String.init) ?? ""
                        let stamp = note["updatedAt"]?.int64Value ?? note["createdAt"]?.int64Value ?? 0

                        Button {
                            store.navigate(to: .noteDetail(id))
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(title.isEmpty ? "Untitled" : title)
                                        .font(theme.font(15, weight: .semibold))
                                        .foregroundStyle(theme.fg)
                                        .lineLimit(1)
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
                            Button(role: .destructive) {
                                store.deleteItem(id: id)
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

    private func createNote() {
        let id = store.addNote(title: newTitle)
        newTitle = ""
        store.navigate(to: .noteDetail(id))
    }
}

struct NoteDetailView: View {
    @ObservedObject var store: AppStore
    let noteId: String
    @Environment(\.builderTheme) private var theme

    @State private var text: String = ""
    @State private var isPreview: Bool = false
    @State private var loaded: Bool = false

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
                    store.deleteItem(id: noteId)
                    store.goBack()
                } label: {
                    Image(systemName: "trash")
                        .foregroundStyle(theme.danger)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)

            if isPreview {
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(Array(text.components(separatedBy: "\n").enumerated()), id: \.offset) { _, line in
                            markdownLineView(line)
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
                        if loaded {
                            store.updateNote(id: noteId, text: next)
                        }
                    }
            }
        }
        .onAppear {
            if let found = store.notes.first(where: { ($0["id"]?.stringValue ?? "") == noteId }) {
                text = found["text"]?.stringValue ?? ""
            }
            loaded = true
        }
    }

    @ViewBuilder
    private func markdownLineView(_ line: String) -> some View {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.hasPrefix("### ") {
            Text(String(trimmed.dropFirst(4)))
                .font(theme.font(16, weight: .semibold))
                .foregroundStyle(theme.fg)
        } else if trimmed.hasPrefix("## ") {
            Text(String(trimmed.dropFirst(3)))
                .font(theme.font(19, weight: .semibold))
                .foregroundStyle(theme.fg)
        } else if trimmed.hasPrefix("# ") {
            Text(String(trimmed.dropFirst(2)))
                .font(theme.font(23, weight: .bold))
                .foregroundStyle(theme.fg)
        } else if trimmed.isEmpty {
            Spacer().frame(height: 6)
        } else if let attributed = try? AttributedString(
            markdown: line,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        ) {
            Text(attributed)
                .font(theme.font(15))
                .foregroundStyle(theme.fg)
        } else {
            Text(line)
                .font(theme.font(15))
                .foregroundStyle(theme.fg)
        }
    }
}
