import SwiftUI
import FlipwiseCore

/// Markdown note editor with a read mode rendered by `RichCardContentView`.
/// Edits autosave (debounced) as LWW upserts.
struct NoteEditorView: View {
    let noteId: String

    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var markdown = ""
    @State private var subject = ""
    @State private var linkedDeckId: String?
    @State private var isReading = false
    @State private var loaded = false
    @State private var saveTask: Task<Void, Never>?
    @State private var isConfirmingDelete = false
    @FocusState private var bodyFocused: Bool

    var body: some View {
        Group {
            if model.note(id: noteId) == nil && loaded {
                EmptyStateView(symbol: "doc.questionmark", title: "Note not found", message: "It may have been deleted on another device.")
            } else if isReading {
                reader
            } else {
                editor
            }
        }
        .fwCanvas()
        .navigationTitle(title.isEmpty ? "Untitled" : title)
        .fwInlineTitle()
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Picker("Mode", selection: $isReading) {
                    Label("Edit", systemImage: "pencil").tag(false)
                    Label("Read", systemImage: "book").tag(true)
                }
                .pickerStyle(.segmented)
                .fixedSize()
            }
            ToolbarItem(placement: .secondaryAction) {
                Menu {
                    Picker("Linked deck", selection: $linkedDeckId) {
                        Text("None").tag(String?.none)
                        ForEach(model.decks, id: \.id) { deck in
                            Text(deck.name).tag(String?.some(deck.id))
                        }
                    }
                    if let deckId = linkedDeckId {
                        Button {
                            router.push(.deck(deckId))
                        } label: {
                            Label("Open Linked Deck", systemImage: "rectangle.stack")
                        }
                        Button {
                            router.presentNewCard(deckId: deckId)
                        } label: {
                            Label("Add Card to Linked Deck", systemImage: "plus.rectangle")
                        }
                    }
                    Divider()
                    Button(role: .destructive) {
                        isConfirmingDelete = true
                    } label: {
                        Label("Delete Note", systemImage: "trash")
                    }
                } label: {
                    Label("More", systemImage: "ellipsis.circle")
                }
            }
        }
        .onAppear(perform: load)
        .onChange(of: title) { _, _ in scheduleSave() }
        .onChange(of: markdown) { _, _ in scheduleSave() }
        .onChange(of: subject) { _, _ in scheduleSave() }
        .onChange(of: linkedDeckId) { _, _ in scheduleSave() }
        .onDisappear { flush() }
        .confirmationDialog("Delete this note?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
            Button("Delete Note", role: .destructive) {
                guard var note = model.note(id: noteId) else { return }
                note.deletedAt = .now
                saveTask?.cancel()
                Task { await model.save(note) }
                dismiss()
            }
        }
    }

    // MARK: Editor

    private var editor: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: FWSpace.s4) {
                TextField("Title", text: $title, axis: .vertical)
                    .font(.system(size: 30, weight: .bold))
                    .tracking(-0.5)
                    .foregroundStyle(FW.label)
                    .textFieldStyle(.plain)

                HStack(spacing: 8) {
                    Image(systemName: "folder")
                        .foregroundStyle(FW.labelTertiary)
                    TextField("Subject", text: $subject)
                        .font(.fwSupporting)
                        .textFieldStyle(.plain)
                }

                TextEditor(text: $markdown)
                    .font(.system(.body, design: .default))
                    .foregroundStyle(FW.label)
                    .scrollContentBackground(.hidden)
                    .scrollDisabled(true)
                    .focused($bodyFocused)
                    .frame(minHeight: 420)
                    .padding(14)
                    .background(FW.surface, in: RoundedRectangle(cornerRadius: FWRadius.md, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: FWRadius.md, style: .continuous)
                            .strokeBorder(bodyFocused ? FW.accent.opacity(0.6) : FW.edge, lineWidth: 1)
                    )

                Text("Markdown, $inline$ and $$display$$ LaTeX, ``` code blocks and {{c1::cloze}} render in Read mode.")
                    .font(.caption)
                    .foregroundStyle(FW.labelTertiary)
            }
            .padding(FWSpace.gutterCompact)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    // MARK: Reader

    private var reader: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: FWSpace.s4) {
                Text(title.isEmpty ? "Untitled" : title)
                    .font(.system(size: 32, weight: .bold))
                    .tracking(-0.6)
                    .foregroundStyle(FW.label)
                if !subject.isEmpty {
                    Text(subject)
                        .font(.fwSupporting)
                        .foregroundStyle(FW.labelSecondary)
                }
                RichCardContentView(text: markdown.isEmpty ? "_Empty note_" : markdown, cloze: .answer, baseFont: .body)
                    .padding(FWSpace.s6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fwSurface(radius: FWRadius.lg)
            }
            .padding(FWSpace.gutterCompact)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
    }

    // MARK: Persistence

    private func load() {
        guard !loaded else { return }
        if let note = model.note(id: noteId) {
            title = note.title
            markdown = note.markdown
            subject = note.subject ?? ""
            linkedDeckId = note.linkedDeckId
            isReading = !note.markdown.isEmpty
        }
        loaded = true
    }

    private func scheduleSave() {
        guard loaded else { return }
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            await persist()
        }
    }

    private func flush() {
        guard loaded, saveTask != nil else { return }
        saveTask?.cancel()
        saveTask = nil
        Task { await persist() }
    }

    private func persist() async {
        guard var note = model.note(id: noteId) else { return }
        let nextSubject: String? = subject.trimmingCharacters(in: .whitespaces).isEmpty ? nil : subject
        guard note.title != title || note.markdown != markdown || note.subject != nextSubject || note.linkedDeckId != linkedDeckId else { return }
        note.title = title
        note.markdown = markdown
        note.subject = nextSubject
        note.linkedDeckId = linkedDeckId
        await model.save(note)
    }
}
