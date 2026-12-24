import SwiftUI
import FlipwiseCore

/// Library-wide card search with syntax chips, live results and bulk actions
/// (suspend, flag, move, delete). Opened from ⌘K, the search buttons, or a route.
struct SearchView: View {
    var initialQuery: String = ""
    var isQuickSearch: Bool = false

    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var selection = Set<String>()
    @State private var editingCard: IdentifiedCard?
    @State private var didLoad = false
    @FocusState private var fieldFocused: Bool

    var body: some View {
        let parsed = CardFilterQuery(query)
        let deckLookup = Dictionary(model.decks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let results: [Card] = parsed.isEmpty ? [] : model.cards.filter {
            parsed.matches($0, deck: deckLookup[$0.deckId], isDue: model.isDue($0), now: model.now)
        }

        List(selection: $selection) {
            Section {
                SyntaxChips(query: $query)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                    .listRowSeparator(.hidden)
            }

            if parsed.isEmpty {
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Search syntax")
                            .font(.fwSectionLabel)
                            .foregroundStyle(FW.label)
                        syntaxRow("photosynthesis", "words in front, back or tags")
                        syntaxRow("\"cell wall\"", "an exact phrase")
                        syntaxRow("tag:exam", "cards with a tag")
                        syntaxRow("deck:\"Physics 1\"", "cards in a deck")
                        syntaxRow("is:due · is:new", "due or unseen cards")
                        syntaxRow("is:suspended · is:buried", "hidden from study")
                        syntaxRow("flag:red", "flagged cards (or flag:1–7)")
                        syntaxRow("-tag:done", "exclude a match")
                    }
                    .padding(.vertical, 8)
                    .listRowBackground(FW.surface)
                }
            } else {
                Section {
                    if results.isEmpty {
                        Text("No cards match.")
                            .font(.fwSupporting)
                            .foregroundStyle(FW.labelSecondary)
                            .frame(maxWidth: .infinity, minHeight: 60)
                            .listRowBackground(FW.surface)
                    }
                    ForEach(results, id: \.id) { card in
                        VStack(alignment: .leading, spacing: 4) {
                            if let deck = deckLookup[card.deckId] {
                                Text(deck.name)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(FW.hue(for: deck.subjectId))
                            }
                            CardRow(card: card, isDue: model.isDue(card))
                        }
                        .tag(card.id)
                        .listRowBackground(FW.surface)
                    }
                } header: {
                    HStack {
                        Text(plural(results.count, "result"))
                        Spacer()
                        if !results.isEmpty {
                            Button(selection.count == results.count ? "Deselect all" : "Select all") {
                                if selection.count == results.count {
                                    selection.removeAll()
                                } else {
                                    selection = Set(results.map(\.id))
                                }
                            }
                            .font(.footnote.weight(.semibold))
                        }
                    }
                }
            }
        }
        .contextMenu(forSelectionType: String.self) { ids in
            CardSelectionMenu(cardIds: ids) { selection.removeAll() }
        } primaryAction: { ids in
            if ids.count == 1, let id = ids.first, let card = model.card(id: id) {
                editingCard = IdentifiedCard(card: card)
            }
        }
        .modifier(SearchListStyle())
        .scrollContentBackground(.hidden)
        .fwCanvas()
        .searchable(text: $query, placement: searchPlacement, prompt: "Search cards")
        .searchFocused($fieldFocused)
        .autocorrectionDisabled()
        #if os(iOS)
        .textInputAutocapitalization(.never)
        #endif
        .navigationTitle("Search")
        .fwInlineTitle()
        .toolbar {
            #if os(iOS)
            ToolbarItem(placement: .topBarTrailing) { EditButton() }
            #endif
            ToolbarItem(placement: .cancellationAction) {
                if isQuickSearch {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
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
        .onChange(of: query) { _, _ in
            // Keep only selections that still match.
            let visible = Set(results.map(\.id))
            selection.formIntersection(visible)
        }
        .sheet(item: $editingCard) { item in
            CardEditorSheet(mode: .edit(item.card))
        }
        .onAppear {
            guard !didLoad else { return }
            didLoad = true
            query = initialQuery
            fieldFocused = true
        }
    }

    private var searchPlacement: SearchFieldPlacement {
        #if os(iOS)
        .navigationBarDrawer(displayMode: .always)
        #else
        .automatic
        #endif
    }

    private func syntaxRow(_ example: String, _ meaning: String) -> some View {
        Button {
            query = example.components(separatedBy: " · ").first ?? example
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(example)
                    .font(.system(.subheadline, design: .monospaced))
                    .foregroundStyle(FW.accent)
                Text(meaning)
                    .font(.subheadline)
                    .foregroundStyle(FW.labelSecondary)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct SearchListStyle: ViewModifier {
    func body(content: Content) -> some View {
        #if os(iOS)
        content.listStyle(.insetGrouped)
        #else
        content.listStyle(.inset)
        #endif
    }
}

/// Tappable syntax tokens that toggle into the query.
private struct SyntaxChips: View {
    @Binding var query: String
    @Environment(AppModel.self) private var model

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(CardFilterQuery.suggestions, id: \.token) { suggestion in
                    let active = CardFilterQuery.tokenize(query).contains(suggestion.token)
                    Button {
                        toggle(suggestion.token)
                    } label: {
                        Pill(text: suggestion.label, isSelected: active)
                    }
                    .buttonStyle(.fwPressable)
                    .accessibilityAddTraits(active ? .isSelected : [])
                }
                ForEach(topTags, id: \.self) { tag in
                    Button {
                        toggle("tag:\(tag)")
                    } label: {
                        Pill(text: "#\(tag)", tint: FW.labelSecondary, isSelected: CardFilterQuery.tokenize(query).contains("tag:\(tag)"))
                    }
                    .buttonStyle(.fwPressable)
                }
            }
            .padding(.horizontal, 4)
        }
    }

    /// The most-used tags, offered as one-tap filters.
    private var topTags: [String] {
        var counts: [String: Int] = [:]
        for card in model.cards { for tag in card.tags { counts[tag, default: 0] += 1 } }
        return counts.sorted { ($1.value, $0.key) < ($0.value, $1.key) }.prefix(8).map(\.key)
    }

    private func toggle(_ token: String) {
        var tokens = CardFilterQuery.tokenize(query)
        if token.hasSuffix(":") || token == "-" {
            // Open-ended tokens are appended for the user to complete.
            query = (tokens + [token]).joined(separator: " ")
            return
        }
        if let index = tokens.firstIndex(of: token) {
            tokens.remove(at: index)
        } else {
            tokens.append(token)
        }
        query = tokens.joined(separator: " ") + (tokens.isEmpty ? "" : " ")
    }
}

// MARK: - Bulk actions

/// Floating glass bar for acting on a multi-selection.
struct BulkActionBar: View {
    let cardIds: Set<String>
    var onDone: () -> Void

    @Environment(AppModel.self) private var model
    @State private var isConfirmingDelete = false

    var body: some View {
        FWGlassContainer(spacing: 8) {
            HStack(spacing: 4) {
                Text("\(cardIds.count) selected")
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
                    .padding(.leading, 14)
                    .padding(.trailing, 6)

                bulkButton("Suspend", symbol: "pause.circle") {
                    await BulkActions.toggleSuspend(cardIds, model: model)
                    onDone()
                }

                Menu {
                    ForEach(CardFlag.allCases, id: \.rawValue) { flag in
                        Button {
                            Task {
                                await BulkActions.setFlag(flag, on: cardIds, model: model)
                                onDone()
                            }
                        } label: {
                            Label(flag.label, systemImage: flag == .none ? "flag.slash" : "flag.fill")
                        }
                    }
                } label: {
                    barLabel("Flag", symbol: "flag")
                }
                .menuIndicator(.hidden)

                Menu {
                    ForEach(model.decks, id: \.id) { deck in
                        Button(deck.name) {
                            Task {
                                await BulkActions.move(cardIds, to: deck.id, model: model)
                                onDone()
                            }
                        }
                    }
                } label: {
                    barLabel("Move", symbol: "folder")
                }
                .menuIndicator(.hidden)

                Button {
                    isConfirmingDelete = true
                } label: {
                    barLabel("Delete", symbol: "trash", tint: FW.Rate.againInk)
                }
                .buttonStyle(.fwPressable)
            }
            .padding(4)
            .fwGlassCapsule()
        }
        .padding(.horizontal, FWSpace.gutterCompact)
        .confirmationDialog("Delete \(plural(cardIds.count, "card"))?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task {
                    await BulkActions.delete(cardIds, model: model)
                    onDone()
                }
            }
        } message: {
            Text("Deleted cards are removed on all your devices.")
        }
    }

    private func bulkButton(_ title: String, symbol: String, action: @escaping @MainActor () async -> Void) -> some View {
        Button {
            Task { await action() }
        } label: {
            barLabel(title, symbol: symbol)
        }
        .buttonStyle(.fwPressable)
    }

    private func barLabel(_ title: String, symbol: String, tint: Color = FW.label) -> some View {
        VStack(spacing: 2) {
            Image(systemName: symbol).font(.system(size: 15, weight: .semibold))
            Text(title).font(.caption2.weight(.semibold))
        }
        .foregroundStyle(tint)
        .frame(width: 58, height: 46)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// The same actions as a context menu for the current selection.
struct CardSelectionMenu: View {
    let cardIds: Set<String>
    var onDone: () -> Void
    @Environment(AppModel.self) private var model

    var body: some View {
        if !cardIds.isEmpty {
            Button {
                Task { await BulkActions.toggleSuspend(cardIds, model: model); onDone() }
            } label: {
                Label("Suspend / Unsuspend", systemImage: "pause.circle")
            }
            Menu {
                ForEach(CardFlag.allCases, id: \.rawValue) { flag in
                    Button(flag.label) {
                        Task { await BulkActions.setFlag(flag, on: cardIds, model: model); onDone() }
                    }
                }
            } label: {
                Label("Flag", systemImage: "flag")
            }
            Menu {
                ForEach(model.decks, id: \.id) { deck in
                    Button(deck.name) {
                        Task { await BulkActions.move(cardIds, to: deck.id, model: model); onDone() }
                    }
                }
            } label: {
                Label("Move to Deck", systemImage: "folder")
            }
            Divider()
            Button(role: .destructive) {
                Task { await BulkActions.delete(cardIds, model: model); onDone() }
            } label: {
                Label(cardIds.count == 1 ? "Delete Card" : "Delete \(cardIds.count) Cards", systemImage: "trash")
            }
        }
    }
}

/// Bulk card mutations, each an LWW upsert so they sync like single edits.
@MainActor
enum BulkActions {
    static func cards(_ ids: Set<String>, model: AppModel) -> [Card] {
        model.cards.filter { ids.contains($0.id) }
    }

    static func toggleSuspend(_ ids: Set<String>, model: AppModel) async {
        let list = cards(ids, model: model)
        // If any are active, suspend all; otherwise unsuspend all.
        let suspend = list.contains { !$0.suspended }
        await model.save(cards: list.map { var c = $0; c.suspended = suspend; return c })
        model.flash(suspend ? "Suspended \(plural(list.count, "card"))" : "Unsuspended \(plural(list.count, "card"))")
    }

    static func setFlag(_ flag: CardFlag, on ids: Set<String>, model: AppModel) async {
        let list = cards(ids, model: model)
        await model.save(cards: list.map { var c = $0; c.flag = flag; return c })
    }

    static func move(_ ids: Set<String>, to deckId: String, model: AppModel) async {
        let list = cards(ids, model: model)
        await model.save(cards: list.map { var c = $0; c.deckId = deckId; return c })
        model.flash("Moved \(plural(list.count, "card"))")
    }

    static func delete(_ ids: Set<String>, model: AppModel) async {
        let stamp = Date.now
        let list = cards(ids, model: model)
        await model.save(cards: list.map { var c = $0; c.deletedAt = stamp; return c })
        model.flash("Deleted \(plural(list.count, "card"))")
    }
}
