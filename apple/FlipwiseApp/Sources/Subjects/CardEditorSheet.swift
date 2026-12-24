import SwiftUI
import FlipwiseCore

/// Create or edit a card. Editor fields are solid surfaces; a live preview uses the same
/// renderer as Study so Markdown, LaTeX, code and cloze look exactly as they will.
struct CardEditorSheet: View {
    enum Mode {
        case create(deckId: String?)
        case edit(Card)
    }

    let mode: Mode
    var onSave: ((Card) -> Void)?

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var deckId: String = ""
    @State private var front = ""
    @State private var back = ""
    @State private var tagsText = ""
    @State private var showsPreview = false
    @State private var addedCount = 0
    @State private var isConfirmingDelete = false
    @FocusState private var focus: Field?

    private enum Field: Hashable { case front, back, tags }

    init(mode: Mode, onSave: ((Card) -> Void)? = nil) {
        self.mode = mode
        self.onSave = onSave
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: FWSpace.s5) {
                    deckPicker

                    editorField(title: "Front", text: $front, field: .front, placeholder: "Question, or a sentence with {{c1::cloze}}")
                    editorField(title: "Back", text: $back, field: .back, placeholder: isCloze ? "Optional extra context" : "Answer")

                    VStack(alignment: .leading, spacing: 8) {
                        Text("Tags")
                            .font(.fwMeta.weight(.semibold))
                            .foregroundStyle(FW.labelSecondary)
                        TextField("exam, chapter-3", text: $tagsText)
                            .focused($focus, equals: .tags)
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            #endif
                            .padding(12)
                            .background(FW.surface, in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous).strokeBorder(FW.edge))
                    }

                    formattingHelp

                    if showsPreview {
                        preview
                            .transition(.opacity.combined(with: .move(edge: .top)))
                    }
                }
                .padding(FWSpace.gutterCompact)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
            }
            .fwCanvas()
            .navigationTitle(isEdit ? "Edit card" : (addedCount > 0 ? "New card · \(addedCount) added" : "New card"))
            .fwInlineTitle()
            .toolbar { toolbar }
            .animation(FWMotion.disclosure, value: showsPreview)
            .onAppear(perform: load)
            .confirmationDialog("Delete this card?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
                Button("Delete Card", role: .destructive) { deleteCard() }
            }
        }
        #if os(macOS)
        .frame(minWidth: 560, idealWidth: 640, minHeight: 560, idealHeight: 680)
        #endif
    }

    // MARK: Pieces

    private var deckPicker: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Deck")
                .font(.fwMeta.weight(.semibold))
                .foregroundStyle(FW.labelSecondary)
            Picker("Deck", selection: $deckId) {
                ForEach(model.decks, id: \.id) { deck in
                    Text("\(model.subjectName(for: deck)) › \(deck.name)").tag(deck.id)
                }
            }
            .labelsHidden()
            .pickerStyle(.menu)
            .frame(maxWidth: .infinity, minHeight: FWSpace.minTap, alignment: .leading)
            .padding(.horizontal, 8)
            .background(FW.surface, in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous).strokeBorder(FW.edge))
        }
    }

    private func editorField(title: String, text: Binding<String>, field: Field, placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.fwMeta.weight(.semibold))
                .foregroundStyle(FW.labelSecondary)
            ZStack(alignment: .topLeading) {
                if text.wrappedValue.isEmpty {
                    Text(placeholder)
                        .font(.fwBody)
                        .foregroundStyle(FW.labelTertiary)
                        .padding(.horizontal, 17)
                        .padding(.vertical, 20)
                        .allowsHitTesting(false)
                }
                TextEditor(text: text)
                    .font(.fwBody)
                    .foregroundStyle(FW.label)
                    .scrollContentBackground(.hidden)
                    .focused($focus, equals: field)
                    .padding(12)
                    .frame(minHeight: field == .front ? 120 : 140)
            }
            .background(FW.surface, in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous)
                    .strokeBorder(focus == field ? FW.accent : FW.edge, lineWidth: focus == field ? 2 : 1)
            )
            .animation(FWMotion.press, value: focus)
        }
    }

    private var formattingHelp: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                insertChip("Cloze", snippet: "{{c1::}}")
                insertChip("Inline math", snippet: "$x^2$")
                insertChip("Display math", snippet: "\n$$\n\\frac{a}{b}\n$$\n")
                insertChip("Code", snippet: "\n```swift\n\n```\n")
                insertChip("Bold", snippet: "**bold**")
                Button {
                    showsPreview.toggle()
                } label: {
                    Pill(text: showsPreview ? "Hide preview" : "Preview", systemImage: "eye", isSelected: showsPreview)
                }
                .buttonStyle(.fwPressable)
            }
        }
    }

    private func insertChip(_ label: String, snippet: String) -> some View {
        Button {
            if focus == .back {
                back += snippet
            } else {
                front += snippet
                focus = .front
            }
        } label: {
            Pill(text: label, tint: FW.labelSecondary)
        }
        .buttonStyle(.fwPressable)
        .accessibilityLabel("Insert \(label)")
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Preview")
                .font(.fwMeta.weight(.semibold))
                .foregroundStyle(FW.labelSecondary)
            VStack(alignment: .leading, spacing: 16) {
                RichCardContentView(text: front.isEmpty ? " " : front, cloze: isCloze ? .question : .none, baseFont: .title3)
                Rectangle().fill(FW.separator).frame(height: 1)
                if isCloze {
                    RichCardContentView(text: front, cloze: .answer, baseFont: .title3)
                }
                if !back.isEmpty {
                    RichCardContentView(text: back, baseFont: .body)
                }
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fwSurface(radius: FWRadius.lg)
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button(addedCount > 0 ? "Done" : "Cancel") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
            Button(isEdit ? "Save" : "Add") { save(andContinue: !isEdit) }
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(!canSave)
        }
        ToolbarItem(placement: .destructiveAction) {
            if isEdit {
                Button(role: .destructive) {
                    isConfirmingDelete = true
                } label: {
                    Label("Delete", systemImage: "trash")
                }
            }
        }
    }

    // MARK: Logic

    private var isEdit: Bool {
        if case .edit = mode { return true }
        return false
    }

    private var isCloze: Bool { RichTextParser.containsCloze(front) }

    private var canSave: Bool {
        !deckId.isEmpty
            && !front.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && (isCloze || !back.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    private var tags: [String] {
        tagsText
            .split(whereSeparator: { $0 == "," || $0 == " " })
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
            .filter { !$0.isEmpty }
    }

    private func load() {
        switch mode {
        case .create(let preferred):
            deckId = preferred ?? model.decks.first?.id ?? ""
            focus = .front
        case .edit(let card):
            deckId = card.deckId
            front = card.front
            back = card.back
            tagsText = card.tags.joined(separator: ", ")
        }
    }

    private func save(andContinue: Bool) {
        guard canSave else { return }
        let card: Card
        switch mode {
        case .create:
            card = model.newCard(deckId: deckId, front: front, back: back, tags: tags)
        case .edit(let existing):
            var next = existing
            next.deckId = deckId
            next.front = front
            next.back = back
            next.tags = tags
            card = next
        }
        Task { await model.save(card) }
        onSave?(card)

        if andContinue {
            // Keep the deck and tags; clear the fields for the next card.
            addedCount += 1
            front = ""
            back = ""
            focus = .front
            model.flash("Card added")
        } else {
            dismiss()
        }
    }

    private func deleteCard() {
        guard case .edit(let existing) = mode else { return }
        var next = existing
        next.deletedAt = .now
        Task { await model.save(next) }
        dismiss()
    }
}
