import SwiftUI
import FlipwiseCore

/// Adaptive shell:
/// - iPhone (compact width): per-tab NavigationStacks under a floating Liquid Glass pill tab bar.
/// - iPad (regular width) and Mac: NavigationSplitView with a glass sidebar and native toolbar.
struct RootNavigationView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    var body: some View {
        @Bindable var router = router
        Group {
            if usesSplitView {
                SplitShell()
            } else {
                PhoneShell()
            }
        }
        .overlay(alignment: .top) { FeedbackOverlay() }
        .modifier(StudyPresentation(launch: $router.activeStudy))
        .sheet(isPresented: $router.isPuppySheetPresented) {
            GameBridge.styleSheet(model: model)
                .flipwisePuppyEnvironment(model)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .fwSheetBackground()
        }
        .sheet(isPresented: $router.isQuickSearchPresented) {
            NavigationStack {
                SearchView(isQuickSearch: true)
            }
            .presentationDetents([.large])
            #if os(macOS)
            .frame(minWidth: 640, minHeight: 560)
            #endif
        }
        .sheet(isPresented: $router.isNewCardPresented) {
            CardEditorSheet(mode: .create(deckId: router.newCardDeckId))
        }
        .modifier(OnboardingPresentation(isPresented: $router.isOnboardingPresented))
        .onAppear { router.isCompact = !usesSplitView }
        .onChange(of: usesSplitView) { _, split in router.isCompact = !split }
    }

    private var usesSplitView: Bool {
        #if os(macOS)
        true
        #else
        sizeClass == .regular
        #endif
    }
}

// MARK: - Tab roots & destinations (shared by both shells)

struct TabRoot: View {
    let tab: AppTab

    var body: some View {
        switch tab {
        case .today: TodayView()
        case .subjects: SubjectsView()
        case .progress: FlipwiseProgressView()
        case .notes: NotesView()
        case .settings: SettingsView()
        }
    }
}

struct RouteDestination: View {
    let route: AppRoute

    var body: some View {
        switch route {
        case .subject(let id): SubjectDetailView(subjectId: id)
        case .deck(let id): DeckDetailView(deckId: id)
        case .note(let id): NoteEditorView(noteId: id)
        case .notes: NotesView()
        case .search(let query): SearchView(initialQuery: query)
        }
    }
}

// MARK: - iPhone shell

private struct PhoneShell: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        ZStack {
            // Every stack stays alive so each tab keeps its scroll position and path.
            ForEach(AppTab.phoneTabs) { tab in
                NavigationStack(path: router.path(for: tab)) {
                    TabRoot(tab: tab)
                        .navigationDestination(for: AppRoute.self) { RouteDestination(route: $0) }
                }
                .opacity(router.selectedTab == tab ? 1 : 0)
                .allowsHitTesting(router.selectedTab == tab)
                .accessibilityHidden(router.selectedTab != tab)
            }
        }
        // Content scrolls beneath the floating pill (safeAreaInset adjusts scroll insets).
        .safeAreaInset(edge: .bottom, spacing: 0) {
            FloatingTabBar()
                .padding(.bottom, 4)
        }
    }
}

/// The floating Liquid Glass pill: Today | Subjects | Progress | Settings.
struct FloatingTabBar: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var indicator

    var body: some View {
        HStack(spacing: 2) {
            ForEach(AppTab.phoneTabs) { tab in
                let selected = router.selectedTab == tab
                Button {
                    withAnimation(FWMotion.adaptive(FWMotion.settle, reduceMotion: reduceMotion || model.reduceMotionOverride)) {
                        router.select(tab)
                    }
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: selected ? tab.selectedSymbol : tab.symbol)
                            .font(.system(size: 18, weight: .semibold))
                            .symbolEffect(.bounce, options: .nonRepeating, value: selected)
                        Text(tab.title)
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(selected ? FW.accent : FW.labelSecondary)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background {
                        if selected {
                            Capsule(style: .continuous)
                                .fill(FW.accentTint)
                                .matchedGeometryEffect(id: "tab-indicator", in: indicator)
                        }
                    }
                    .contentShape(Capsule())
                }
                .buttonStyle(.fwPressable)
                .accessibilityLabel(tab.title)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .overlay(alignment: .topTrailing) {
                    if tab == .today, model.dueTodayCount > 0, !selected {
                        Circle()
                            .fill(FW.Rate.againDot)
                            .frame(width: 7, height: 7)
                            .offset(x: -22, y: 9)
                            .accessibilityHidden(true)
                    }
                }
            }
        }
        .padding(5)
        .fwGlassCapsule(interactive: true)
        .frame(maxWidth: 420)
        .padding(.horizontal, FWSpace.gutterCompact)
        .fwHaptic(.selection, trigger: router.selectedTab, enabled: model.hapticsEnabled)
    }
}

// MARK: - iPad & Mac shell

private struct SplitShell: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var model
    @State private var columnVisibility: NavigationSplitViewVisibility = .all

    var body: some View {
        NavigationSplitView(columnVisibility: $columnVisibility) {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 220, ideal: 250, max: 320)
        } detail: {
            NavigationStack(path: router.path(for: router.selectedTab)) {
                TabRoot(tab: router.selectedTab)
                    .navigationDestination(for: AppRoute.self) { RouteDestination(route: $0) }
            }
            .id(router.selectedTab)
        }
        .navigationSplitViewStyle(.balanced)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button {
                    router.isQuickSearchPresented = true
                } label: {
                    Label("Search", systemImage: "magnifyingglass")
                }
                .help("Search cards (⌘K)")

                Button {
                    router.presentNewCard()
                } label: {
                    Label("New Card", systemImage: "plus")
                }
                .help("New card (⌘N)")
                .disabled(model.decks.isEmpty)
            }
        }
    }
}

private struct Sidebar: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var model

    var body: some View {
        let selection = Binding<AppTab?>(
            get: { router.selectedTab },
            set: { if let tab = $0 { router.select(tab) } }
        )
        List(selection: selection) {
            Section {
                ForEach(AppTab.allCases) { tab in
                    Label(tab.title, systemImage: tab.symbol)
                        .badge(tab == .today ? model.dueTodayCount : 0)
                        .tag(tab)
                }
            }

            if !model.subjectSummaries.isEmpty {
                Section("Subjects") {
                    ForEach(model.subjectSummaries, id: \.id) { subject in
                        Button {
                            router.paths[.subjects] = NavigationPath()
                            router.push(.subject(subject.id), on: .subjects)
                        } label: {
                            HStack(spacing: 10) {
                                SubjectTile(id: subject.id, name: subject.name, size: 22)
                                Text(subject.name).lineLimit(1)
                                Spacer(minLength: 4)
                                let due = model.dueCount(deckIds: model.deckIds(forSubject: subject.id))
                                if due > 0 {
                                    Text("\(due)")
                                        .font(.caption.weight(.semibold))
                                        .monospacedDigit()
                                        .foregroundStyle(FW.labelSecondary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .navigationTitle("Flipwise")
        .safeAreaInset(edge: .bottom) {
            SidebarStudyButton()
                .padding(12)
        }
    }
}

/// Floating "Start study" control at the foot of the sidebar (glass, prominent).
private struct SidebarStudyButton: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var model

    var body: some View {
        let due = model.dueTodayCount
        Button {
            router.startStudy(.all())
        } label: {
            Label(due > 0 ? "Study \(due)" : "All caught up", systemImage: due > 0 ? "play.fill" : "checkmark")
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: 36)
        }
        .fwGlassButtonStyle(prominent: due > 0)
        .controlSize(.large)
        .disabled(due == 0)
        .keyboardShortcut(.return, modifiers: .command)
    }
}

// MARK: - Presentations

/// Study is immersive: full-screen cover on iPhone/iPad, a large sheet on Mac.
private struct StudyPresentation: ViewModifier {
    @Binding var launch: StudyLaunch?

    func body(content: Content) -> some View {
        #if os(iOS)
        content.fullScreenCover(item: $launch) { launch in
            StudySessionView(launch: launch)
        }
        #else
        content.sheet(item: $launch) { launch in
            StudySessionView(launch: launch)
                .frame(minWidth: 760, idealWidth: 960, minHeight: 640, idealHeight: 760)
        }
        #endif
    }
}

private struct OnboardingPresentation: ViewModifier {
    @Binding var isPresented: Bool

    func body(content: Content) -> some View {
        #if os(iOS)
        content.fullScreenCover(isPresented: $isPresented) {
            OnboardingView()
        }
        #else
        content.sheet(isPresented: $isPresented) {
            OnboardingView()
                .frame(width: 640, height: 600)
        }
        #endif
    }
}
