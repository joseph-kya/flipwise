import SwiftUI
import FlipwiseCore

/// Lecture notes and sources, grouped by subject. Calm, solid reading surfaces.
struct NotesView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var filter = ""

    var body: some View {
        let notes = filtered
        let groups = Dictionary(grouping: notes) { $0.subject ?? "" }
        let keys = groups.keys.sorted { lhs, rhs in
            if lhs.isEmpty { return false }
            if rhs.isEmpty { return true }
            return lhs.localizedCaseInsensitiveCompare(rhs) == .orderedAscending
        }

        List {
            if model.notes.isEmpty {
                EmptyStateView(
                    symbol: "doc.text",
                    title: "No notes yet",
                    message: "Write lecture notes in Markdown with LaTeX and code, and link them to a deck.",
                    actionTitle: "New note"
                ) {
                    createNote()
                }
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            } else if notes.isEmpty {
                Text("No notes match “\(filter)”.")
                    .font(.fwSupporting)
                    .foregroundStyle(FW.labelSecondary)
                    .listRowBackground(FW.surface)
            }

            ForEach(keys, id: \.self) { key in
                Section {
                    ForEach(groups[key] ?? [], id: \.id) { note in
                        NavigationLink(value: AppRoute.note(note.id)) {
                            NoteRow(note: note)
                        }
                        .listRowBackground(FW.surface)
                        .swipeActions {
                            Button(role: .destructive) {
                                var next = note
                                next.deletedAt = .now
                                Task { await model.save(next) }
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                        }
                    }
                } header: {
                    HStack(spacing: 8) {
                        if !key.isEmpty {
                            SubjectTile(id: key, name: subjectTitle(key), size: 20)
                        }
                        Text(key.isEmpty ? "Unsorted" : subjectTitle(key))
                    }
                }
            }
        }
        .modifier(NotesListStyle())
        .scrollContentBackground(.hidden)
        .fwCanvas()
        .searchable(text: $filter, prompt: "Search notes")
        .navigationTitle("Notes")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    createNote()
                } label: {
                    Label("New Note", systemImage: "square.and.pencil")
                }
                .keyboardShortcut("n", modifiers: [.command, .shift])
            }
        }
    }

    private var filtered: [NoteDocument] {
        let query = filter.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return model.notes }
        return model.notes.filter {
            $0.title.localizedCaseInsensitiveContains(query) || $0.markdown.localizedCaseInsensitiveContains(query)
        }
    }

    private func subjectTitle(_ key: String) -> String {
        model.subjectSummaries.first { $0.id == key }?.name ?? AppModel.humanize(key)
    }

    private func createNote() {
        let note = model.newNote(title: "Untitled", subject: nil)
        Task { await model.save(note) }
        router.push(.note(note.id))
    }
}

private struct NotesListStyle: ViewModifier {
    func body(content: Content) -> some View {
        #if os(iOS)
        content.listStyle(.insetGrouped)
        #else
        content.listStyle(.inset)
        #endif
    }
}

private struct NoteRow: View {
    let note: NoteDocument
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(note.title.isEmpty ? "Untitled" : note.title)
                .font(.fwBody.weight(.semibold))
                .foregroundStyle(FW.label)
                .lineLimit(1)
            Text(plainPreview(note.markdown, limit: 120).isEmpty ? "Empty note" : plainPreview(note.markdown, limit: 120))
                .font(.fwMeta)
                .foregroundStyle(FW.labelSecondary)
                .lineLimit(2)
            HStack(spacing: 8) {
                Text(note.updatedAt, format: .relative(presentation: .named))
                if let deckId = note.linkedDeckId, let deck = model.deck(id: deckId) {
                    Label(deck.name, systemImage: "link")
                        .lineLimit(1)
                }
                if let source = note.sourceName {
                    Label(source, systemImage: "doc")
                        .lineLimit(1)
                }
            }
            .font(.caption)
            .foregroundStyle(FW.labelTertiary)
        }
        .padding(.vertical, 4)
    }
}
