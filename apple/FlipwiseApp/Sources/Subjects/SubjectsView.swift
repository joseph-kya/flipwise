import SwiftUI
import FlipwiseCore

/// The library: subjects (courses) and their decks (lectures), on solid surfaces.
struct SubjectsView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var isCreatingDeck = false

    var body: some View {
        GeometryReader { proxy in
            let compact = proxy.size.width < 700
            ScrollView {
                VStack(alignment: .leading, spacing: FWSpace.section) {
                    PageTitle(title: "Subjects", subtitle: librarySummary)
                        .padding(.top, FWSpace.s2)

                    if model.subjectSummaries.isEmpty {
                        EmptyStateView(
                            symbol: "square.stack.3d.up",
                            title: "No subjects yet",
                            message: "Create a deck to start a subject, or import a backup or Anki package from Settings.",
                            actionTitle: "New deck"
                        ) {
                            isCreatingDeck = true
                        }
                        .fwSurface()
                    } else {
                        LazyVGrid(
                            columns: compact
                                ? [GridItem(.flexible())]
                                : [GridItem(.flexible(), spacing: FWSpace.s6), GridItem(.flexible())],
                            alignment: .leading,
                            spacing: FWSpace.section
                        ) {
                            ForEach(model.subjectSummaries, id: \.id) { subject in
                                SubjectSection(subject: subject)
                            }
                        }
                    }

                    NotesLinkRow()
                }
                .padding(.bottom, FWSpace.s8)
                .fwReadableContainer(compact: compact)
            }
        }
        .fwCanvas()
        .navigationTitle("Subjects")
        #if os(iOS)
        .toolbar(.hidden, for: .navigationBar)
        .overlay(alignment: .topTrailing) {
            LibraryActions(isCreatingDeck: $isCreatingDeck)
                .padding(.trailing, FWSpace.gutterCompact)
                .padding(.top, 10)
        }
        #else
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    isCreatingDeck = true
                } label: {
                    Label("New Deck", systemImage: "rectangle.stack.badge.plus")
                }
            }
        }
        #endif
        .sheet(isPresented: $isCreatingDeck) {
            DeckFormSheet(mode: .create(subjectId: nil))
        }
    }

    private var librarySummary: String {
        "\(plural(model.decks.count, "deck")) · \(plural(model.cards.count, "card"))"
    }
}

/// Floating glass action cluster (search, new) over the canvas on iPhone.
private struct LibraryActions: View {
    @Binding var isCreatingDeck: Bool
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var model

    var body: some View {
        FWGlassContainer(spacing: 8) {
            HStack(spacing: 8) {
                Button {
                    router.isQuickSearchPresented = true
                } label: {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(FW.label)
                        .frame(width: 44, height: 44)
                        .contentShape(Circle())
                }
                .buttonStyle(.fwPressable)
                .fwGlass(in: Circle(), interactive: true)
                .accessibilityLabel("Search cards")

                Menu {
                    Button {
                        isCreatingDeck = true
                    } label: {
                        Label("New Deck", systemImage: "rectangle.stack.badge.plus")
                    }
                    Button {
                        router.presentNewCard()
                    } label: {
                        Label("New Card", systemImage: "plus.rectangle")
                    }
                    .disabled(model.decks.isEmpty)
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(FW.label)
                        .frame(width: 44, height: 44)
                        .contentShape(Circle())
                }
                .menuIndicator(.hidden)
                .fwGlass(in: Circle(), interactive: true)
                .accessibilityLabel("Add")
            }
        }
    }
}

/// One subject: identity header with mastery, then its top-level decks.
private struct SubjectSection: View {
    let subject: SubjectSummary
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    var body: some View {
        let deckIds = model.deckIds(forSubject: subject.id)
        let due = model.dueCount(deckIds: deckIds)
        let topDecks = model.decks.filter { deckIds.contains($0.id) && ($0.parentDeckId == nil || !deckIds.contains($0.parentDeckId ?? "")) }

        VStack(alignment: .leading, spacing: FWSpace.s3) {
            Button {
                router.push(.subject(subject.id))
            } label: {
                HStack(spacing: FWSpace.s3) {
                    SubjectTile(id: subject.id, name: subject.name, size: 40)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(subject.name)
                            .font(.fwProminent)
                            .foregroundStyle(FW.label)
                            .lineLimit(2)
                        MasteryBar(ratio: subject.masteryRatio, tint: FW.hue(for: subject.id))
                            .frame(maxWidth: 180)
                    }
                    Spacer(minLength: 8)
                    if due > 0 {
                        Text("\(due) due")
                            .font(.footnote.weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(FW.accent)
                            .padding(.horizontal, 10)
                            .frame(minHeight: 28)
                            .background(FW.accentTint, in: Capsule())
                    }
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(FW.labelTertiary)
                }
                .contentShape(Rectangle())
                .frame(minHeight: FWSpace.minTap)
            }
            .buttonStyle(.fwPressable)
            .padding(.horizontal, 4)

            RowGroup {
                ForEach(Array(topDecks.enumerated()), id: \.element.id) { index, deck in
                    DeckRow(deck: deck, showsDivider: index < topDecks.count - 1)
                }
            }
        }
    }
}

/// A deck row: solid, calm, with due/total and a context menu.
struct DeckRow: View {
    let deck: Deck
    var showsDivider: Bool = true
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var isEditing = false
    @State private var isConfirmingDelete = false

    var body: some View {
        let tree = model.deckTree(deck.id)
        let due = model.dueCount(deckIds: tree)
        let total = model.cards.filter { tree.contains($0.deckId) }.count

        Button {
            router.push(.deck(deck.id))
        } label: {
            NavRow(
                title: deck.name,
                subtitle: due > 0 ? "\(due) due" : nil,
                value: plural(total, "card"),
                showsDivider: showsDivider
            ) {
                Image(systemName: tree.count > 1 ? "rectangle.stack.fill" : "rectangle.portrait.on.rectangle.portrait")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(FW.hue(for: deck.subjectId))
                    .frame(width: 36, height: 36)
                    .background(FW.hue(for: deck.subjectId).opacity(0.12), in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
            }
        }
        .buttonStyle(.fwPressable)
        .contextMenu {
            Button {
                router.startStudy(StudyLaunch(title: deck.name, deckIds: tree, options: .default))
            } label: {
                Label("Study", systemImage: "play.fill")
            }
            .disabled(due == 0)
            Button {
                router.presentNewCard(deckId: deck.id)
            } label: {
                Label("Add Card", systemImage: "plus")
            }
            Button {
                isEditing = true
            } label: {
                Label("Edit Deck…", systemImage: "pencil")
            }
            Divider()
            Button(role: .destructive) {
                isConfirmingDelete = true
            } label: {
                Label("Delete Deck", systemImage: "trash")
            }
        }
        .sheet(isPresented: $isEditing) {
            DeckFormSheet(mode: .edit(deck))
        }
        .confirmationDialog("Delete \(deck.name)?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
            Button("Delete Deck and Cards", role: .destructive) {
                Task { await deleteDeck(deck, model: model) }
            }
        } message: {
            Text("The deck and its \(plural(total, "card")) are removed on all your devices.")
        }
    }
}

/// Soft-deletes a deck tree and its cards (tombstones sync to other devices).
@MainActor
func deleteDeck(_ deck: Deck, model: AppModel) async {
    let tree = model.deckTree(deck.id)
    let stamp = Date.now
    for var card in model.cards where tree.contains(card.deckId) {
        card.deletedAt = stamp
        await model.save(card)
    }
    for id in tree {
        guard var item = model.deck(id: id) else { continue }
        item.deletedAt = stamp
        await model.save(item)
    }
    model.flash("Deck deleted")
}

struct MasteryBar: View {
    let ratio: Double
    var tint: Color = FW.accent

    var body: some View {
        HStack(spacing: 8) {
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(FW.fill)
                    Capsule().fill(tint).frame(width: max(4, proxy.size.width * min(1, max(0, ratio))))
                }
            }
            .frame(height: 5)
            Text(ratio.formatted(.percent.precision(.fractionLength(0))))
                .font(.caption.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(FW.labelSecondary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Mastery \(ratio.formatted(.percent.precision(.fractionLength(0))))")
    }
}

/// Notes live one level down from Subjects on iPhone (sidebar item on iPad/Mac).
private struct NotesLinkRow: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    var body: some View {
        VStack(alignment: .leading, spacing: FWSpace.s3) {
            SectionHeader("Reading")
            RowGroup {
                Button {
                    router.push(.notes)
                } label: {
                    NavRow(title: "Notes", subtitle: "Lecture notes and sources", value: "\(model.notes.count)", showsDivider: false) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(FW.accent)
                            .frame(width: 36, height: 36)
                            .background(FW.accentTint, in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
                    }
                }
                .buttonStyle(.fwPressable)
            }
        }
    }
}

// MARK: - Subject detail

struct SubjectDetailView: View {
    let subjectId: String
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var isCreatingDeck = false

    var body: some View {
        let subject = model.subjectSummaries.first { $0.id == subjectId }
        let deckIds = model.deckIds(forSubject: subjectId)
        let decks = model.decks.filter { deckIds.contains($0.id) }
        let due = model.dueCount(deckIds: deckIds)
        let name = subject?.name ?? AppModel.humanize(subjectId)

        ScrollView {
            VStack(alignment: .leading, spacing: FWSpace.section) {
                HStack(spacing: FWSpace.s4) {
                    SubjectTile(id: subjectId, name: name, size: 56)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(name)
                            .font(.fwPageTitle)
                            .tracking(-0.6)
                            .foregroundStyle(FW.label)
                            .lineLimit(2)
                        MasteryBar(ratio: subject?.masteryRatio ?? 0, tint: FW.hue(for: subjectId))
                            .frame(maxWidth: 220)
                    }
                }

                HStack(spacing: FWSpace.s3) {
                    StatTile(value: "\(due)", label: "Due")
                    StatTile(value: "\(subject?.newCount ?? 0)", label: "New")
                    StatTile(value: "\(subject?.totalCount ?? model.cards.filter { deckIds.contains($0.deckId) }.count)", label: "Cards")
                }

                Button {
                    router.startStudy(StudyLaunch(title: name, deckIds: deckIds, options: .default))
                } label: {
                    Label(due > 0 ? "Study \(plural(due, "card"))" : "Nothing due", systemImage: "play.fill")
                }
                .buttonStyle(.fwPrimary)
                .disabled(due == 0)

                VStack(alignment: .leading, spacing: FWSpace.s3) {
                    SectionHeader("Decks") {
                        Button("New deck") { isCreatingDeck = true }
                            .buttonStyle(.fwPressable)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(FW.accent)
                            .frame(minHeight: FWSpace.minTap)
                    }
                    RowGroup {
                        ForEach(Array(decks.enumerated()), id: \.element.id) { index, deck in
                            DeckRow(deck: deck, showsDivider: index < decks.count - 1)
                        }
                    }
                }

                let linked = model.notes.filter { $0.subject == subjectId || $0.subject == name }
                if !linked.isEmpty {
                    VStack(alignment: .leading, spacing: FWSpace.s3) {
                        SectionHeader("Notes")
                        RowGroup {
                            ForEach(Array(linked.enumerated()), id: \.element.id) { index, note in
                                Button {
                                    router.push(.note(note.id))
                                } label: {
                                    NavRow(title: note.title, subtitle: note.updatedAt.formatted(.relative(presentation: .named)), showsDivider: index < linked.count - 1) {
                                        Image(systemName: "doc.text")
                                            .foregroundStyle(FW.hue(for: subjectId))
                                            .frame(width: 36, height: 36)
                                    }
                                }
                                .buttonStyle(.fwPressable)
                            }
                        }
                    }
                }
            }
            .padding(.vertical, FWSpace.s4)
            .fwReadableContainer(compact: true)
        }
        .fwCanvas()
        .navigationTitle(name)
        .fwInlineTitle()
        .sheet(isPresented: $isCreatingDeck) {
            DeckFormSheet(mode: .create(subjectId: subjectId))
        }
    }
}

struct StatTile: View {
    let value: String
    let label: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .font(.title2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(FW.label)
                .contentTransition(.numericText())
            Text(label)
                .font(.fwMeta)
                .foregroundStyle(FW.labelSecondary)
        }
        .padding(FWSpace.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fwSurface(radius: FWRadius.md)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Deck form

struct DeckFormSheet: View {
    enum Mode {
        case create(subjectId: String?)
        case edit(Deck)
    }

    let mode: Mode
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var subjectName = ""
    @State private var description = ""
    @State private var newPerDay: Int?
    @State private var reviewsPerDay: Int?
    @FocusState private var nameFocused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Deck name", text: $name)
                        .focused($nameFocused)
                    TextField("Subject", text: $subjectName, prompt: Text("e.g. Physics 1"))
                    TextField("Description", text: $description, axis: .vertical)
                        .lineLimit(1...4)
                }

                if !model.subjectSummaries.isEmpty {
                    Section("Existing subjects") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(model.subjectSummaries, id: \.id) { subject in
                                    Button {
                                        subjectName = subject.name
                                    } label: {
                                        Pill(text: subject.name, tint: FW.hue(for: subject.id), isSelected: subjectName == subject.name)
                                    }
                                    .buttonStyle(.fwPressable)
                                }
                            }
                        }
                    }
                }

                Section {
                    Toggle("Custom new-card limit", isOn: Binding(
                        get: { newPerDay != nil },
                        set: { newPerDay = $0 ? (newPerDay ?? 20) : nil }
                    ))
                    if let value = newPerDay {
                        Stepper("\(value) new per day", value: Binding(get: { value }, set: { newPerDay = $0 }), in: 0...200, step: 5)
                    }
                    Toggle("Custom review limit", isOn: Binding(
                        get: { reviewsPerDay != nil },
                        set: { reviewsPerDay = $0 ? (reviewsPerDay ?? 200) : nil }
                    ))
                    if let value = reviewsPerDay {
                        Stepper("\(value) reviews per day", value: Binding(get: { value }, set: { reviewsPerDay = $0 }), in: 10...1000, step: 10)
                    }
                } header: {
                    Text("Daily limits")
                } footer: {
                    Text("Overrides the library-wide limits in Settings for this deck.")
                }
            }
            .formStyle(.grouped)
            .navigationTitle(isCreate ? "New deck" : "Edit deck")
            .fwInlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isCreate ? "Create" : "Save") { save() }
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear(perform: load)
        }
        .fwSheetBackground()
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 480)
        #endif
    }

    private var isCreate: Bool {
        if case .create = mode { return true }
        return false
    }

    private func load() {
        switch mode {
        case .create(let subjectId):
            if let subjectId {
                subjectName = model.subjectSummaries.first { $0.id == subjectId }?.name ?? AppModel.humanize(subjectId)
            }
            nameFocused = true
        case .edit(let deck):
            name = deck.name
            subjectName = model.subjectName(for: deck)
            description = deck.description ?? ""
            newPerDay = deck.newCardsPerDay
            reviewsPerDay = deck.maxReviewsPerDay
        }
    }

    private func save() {
        let trimmedSubject = subjectName.trimmingCharacters(in: .whitespacesAndNewlines)
        let subjectId: String? = trimmedSubject.isEmpty
            ? nil
            : model.subjectSummaries.first { $0.name.caseInsensitiveCompare(trimmedSubject) == .orderedSame }?.id
                ?? AppModel.subjectId(forName: trimmedSubject)
        var deck: Deck
        switch mode {
        case .create:
            deck = model.newDeck(name: name.trimmingCharacters(in: .whitespaces), subjectId: subjectId)
        case .edit(let existing):
            deck = existing
            deck.name = name.trimmingCharacters(in: .whitespaces)
            deck.subjectId = subjectId
        }
        deck.description = description.isEmpty ? nil : description
        deck.newCardsPerDay = newPerDay
        deck.maxReviewsPerDay = reviewsPerDay
        let result = deck
        Task { await model.save(result) }
        dismiss()
    }
}
