import SwiftUI
import FlipwiseCore

/// A deck: stats, Study action, child decks and its cards (solid list, native swipe actions).
struct DeckDetailView: View {
    let deckId: String
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var filter = ""
    @State private var editingCard: IdentifiedCard?
    @State private var isEditingDeck = false
    @State private var selection = Set<String>()
    @State private var isConfirmingDelete = false

    var body: some View {
        if let deck = model.deck(id: deckId) {
            content(deck)
        } else {
            EmptyStateView(symbol: "questionmark.folder", title: "Deck not found", message: "It may have been deleted on another device.")
                .fwCanvas()
        }
    }

    @ViewBuilder
    private func content(_ deck: Deck) -> some View {
        let tree = model.deckTree(deck.id)
        let due = model.dueCount(deckIds: tree)
        let allCards = model.cards(inDeck: deck.id)
        let query = SearchQuery(filter)
        let cards = query.isEmpty ? allCards : allCards.filter {
            query.matches($0, deck: deck, isDue: model.isDue($0), now: model.now)
        }
        let children = model.childDecks(of: deck.id)

        List(selection: $selection) {
            Section {
                VStack(alignment: .leading, spacing: FWSpace.s4) {
                    HStack(spacing: 6) {
                        SubjectTile(id: deck.subjectId, name: model.subjectName(for: deck), size: 22)
                        Text(model.subjectName(for: deck))
                            .font(.fwMeta.weight(.semibold))
                            .foregroundStyle(FW.labelSecondary)
                    }
                    Text(deck.name)
                        .font(.fwPageTitle)
                        .tracking(-0.6)
                        .foregroundStyle(FW.label)
                    if let description = deck.description, !description.isEmpty {
                        Text(description)
                            .font(.fwSupporting)
                            .foregroundStyle(FW.labelSecondary)
                    }
                    HStack(spacing: FWSpace.s3) {
                        StatTile(value: "\(due)", label: "Due")
                        StatTile(value: "\(allCards.filter { $0.state == .new }.count)", label: "New")
                        StatTile(value: "\(allCards.count)", label: "Cards")
                    }
                    HStack(spacing: FWSpace.s3) {
                        Button {
                            router.startStudy(StudyLaunch(title: deck.name, deckIds: tree, options: .default))
                        } label: {
                            Label(due > 0 ? "Study \(due)" : "Nothing due", systemImage: "play.fill")
                        }
                        .buttonStyle(.fwPrimary)
                        .disabled(due == 0)

                        Button {
                            router.presentNewCard(deckId: deck.id)
                        } label: {
                            Label("Add card", systemImage: "plus")
                                .frame(minHeight: 50)
                        }
                        .buttonStyle(.fwTinted)
                    }
                }
                .padding(.vertical, FWSpace.s2)
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
            }

            if !children.isEmpty {
                Section("Decks") {
                    ForEach(children, id: \.id) { child in
                        Button {
                            router.push(.deck(child.id))
                        } label: {
                            HStack {
                                Label(child.name, systemImage: "rectangle.stack")
                                    .foregroundStyle(FW.label)
                                Spacer()
                                Text(plural(model.cards(inDeck: child.id).count, "card"))
                                    .font(.fwMeta)
                                    .foregroundStyle(FW.labelSecondary)
                            }
                            .frame(minHeight: FWSpace.minTap)
                        }
                        .listRowBackground(FW.surface)
                    }
                }
            }

            Section {
                if cards.isEmpty {
                    Text(allCards.isEmpty ? "No cards yet. Add your first card." : "No cards match “\(filter)”.")
                        .font(.fwSupporting)
                        .foregroundStyle(FW.labelSecondary)
                        .frame(maxWidth: .infinity, minHeight: 80)
                        .listRowBackground(FW.surface)
                } else {
                    ForEach(cards, id: \.id) { card in
                        CardRow(card: card, isDue: model.isDue(card))
                            .tag(card.id)
                            .listRowBackground(FW.surface)
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) {
                                    var next = card
                                    next.deletedAt = .now
                                    Task { await model.save(next) }
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                                Button {
                                    var next = card
                                    next.suspended.toggle()
                                    Task { await model.save(next) }
                                } label: {
                                    Label(card.suspended ? "Unsuspend" : "Suspend", systemImage: card.suspended ? "play.circle" : "pause.circle")
                                }
                                .tint(FW.Rate.hardDot)
                            }
                            .swipeActions(edge: .leading) {
                                Button {
                                    var next = card
                                    next.flag = card.flag == .red ? .none : .red
                                    Task { await model.save(next) }
                                } label: {
                                    Label("Flag", systemImage: "flag")
                                }
                                .tint(CardFlag.red.color)
                            }
                    }
                }
            } header: {
                Text("Cards")
            }
        }
        .contextMenu(forSelectionType: String.self) { ids in
            CardSelectionMenu(cardIds: ids) { selection.removeAll() }
        } primaryAction: { ids in
            if ids.count == 1, let id = ids.first, let card = model.card(id: id) {
                editingCard = IdentifiedCard(card: card)
            }
        }
        .modifier(DeckListStyle())
        .scrollContentBackground(.hidden)
        .fwCanvas()
        .searchable(text: $filter, prompt: "Filter, e.g. tag:exam is:due")
        .navigationTitle(deck.name)
        .fwInlineTitle()
        .toolbar {
            #if os(iOS)
            ToolbarItem(placement: .topBarTrailing) {
                EditButton()
            }
            #endif
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button {
                        isEditingDeck = true
                    } label: {
                        Label("Edit Deck…", systemImage: "pencil")
                    }
                    Button {
                        let note = model.newNote(title: deck.name, subject: deck.subjectId, linkedDeckId: deck.id)
                        Task { await model.save(note) }
                        router.push(.note(note.id))
                    } label: {
                        Label("New Linked Note", systemImage: "doc.badge.plus")
                    }
                    Divider()
                    Button(role: .destructive) {
                        isConfirmingDelete = true
                    } label: {
                        Label("Delete Deck", systemImage: "trash")
                    }
                } label: {
                    Label("More", systemImage: "ellipsis.circle")
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if !selection.isEmpty {
                BulkActionBar(cardIds: selection) { selection.removeAll() }
                    .padding(.bottom, 8)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(FWMotion.settle, value: selection.isEmpty)
        .sheet(item: $editingCard) { item in
            CardEditorSheet(mode: .edit(item.card))
        }
        .sheet(isPresented: $isEditingDeck) {
            DeckFormSheet(mode: .edit(deck))
        }
        .confirmationDialog("Delete \(deck.name)?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
            Button("Delete Deck and Cards", role: .destructive) {
                Task { await deleteDeck(deck, model: model) }
                router.paths[router.selectedTab] = NavigationPath()
            }
        }
    }
}

private struct DeckListStyle: ViewModifier {
    func body(content: Content) -> some View {
        #if os(iOS)
        content.listStyle(.insetGrouped)
        #else
        content.listStyle(.inset)
        #endif
    }
}

/// A card row: front preview, back hint and status glyphs.
struct CardRow: View {
    let card: Card
    let isDue: Bool

    var body: some View {
        HStack(alignment: .top, spacing: FWSpace.s3) {
            VStack(alignment: .leading, spacing: 4) {
                Text(plainPreview(card.front))
                    .font(.fwBody)
                    .foregroundStyle(card.suspended ? FW.labelTertiary : FW.label)
                    .lineLimit(2)
                Text(plainPreview(card.back, limit: 90))
                    .font(.fwMeta)
                    .foregroundStyle(FW.labelSecondary)
                    .lineLimit(1)
                if !card.tags.isEmpty {
                    Text(card.tags.map { "#\($0)" }.joined(separator: " "))
                        .font(.caption)
                        .foregroundStyle(FW.accent)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 6) {
                stateBadge
                HStack(spacing: 4) {
                    if card.flag != .none {
                        Image(systemName: "flag.fill").foregroundStyle(card.flag.color)
                    }
                    if card.suspended {
                        Image(systemName: "pause.circle.fill").foregroundStyle(FW.Rate.hardDot)
                    }
                    if let buried = card.buriedUntil, buried > .now {
                        Image(systemName: "moon.zzz.fill").foregroundStyle(FW.labelTertiary)
                    }
                }
                .font(.caption)
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }

    private var stateBadge: some View {
        let (text, tint): (String, Color) = {
            if card.suspended { return ("Suspended", FW.labelTertiary) }
            switch card.state {
            case .new: return ("New", FW.accent)
            case .learning, .relearning: return ("Learning", FW.Rate.hardInk)
            case .review: return (isDue ? "Due" : card.due.formatted(.relative(presentation: .numeric, unitsStyle: .narrow)), isDue ? FW.Rate.goodInk : FW.labelSecondary)
            }
        }()
        return Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(tint.opacity(0.12), in: Capsule())
    }
}

/// Identifiable wrapper so sheets don't depend on the contract type's conformances.
struct IdentifiedCard: Identifiable, Hashable, Sendable {
    let card: Card
    var id: String { card.id }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.card.id == rhs.card.id }
    func hash(into hasher: inout Hasher) { hasher.combine(card.id) }
}
