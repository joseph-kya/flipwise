import Foundation
import Observation
import SwiftUI

/// Top-level destinations. iPhone shows the first four in the floating pill;
/// iPad and Mac list all of them in the sidebar.
enum AppTab: String, CaseIterable, Identifiable, Hashable, Sendable {
    case today, subjects, progress, notes, settings

    var id: String { rawValue }

    static let phoneTabs: [AppTab] = [.today, .subjects, .progress, .settings]

    var title: String {
        switch self {
        case .today: "Today"
        case .subjects: "Subjects"
        case .progress: "Progress"
        case .notes: "Notes"
        case .settings: "Settings"
        }
    }

    var symbol: String {
        switch self {
        case .today: "sun.max"
        case .subjects: "square.stack.3d.up"
        case .progress: "chart.bar.xaxis"
        case .notes: "doc.text"
        case .settings: "gearshape"
        }
    }

    var selectedSymbol: String {
        switch self {
        case .today: "sun.max.fill"
        case .subjects: "square.stack.3d.up.fill"
        case .progress: "chart.bar.xaxis"
        case .notes: "doc.text.fill"
        case .settings: "gearshape.fill"
        }
    }
}

/// Pushed destinations inside a tab's NavigationStack.
enum AppRoute: Hashable, Sendable {
    case subject(String)
    case deck(String)
    case note(String)
    case notes
    case search(String)
}

/// What a study session covers.
struct StudyLaunch: Identifiable, Hashable, Sendable {
    let id = UUID()
    var title: String
    var deckIds: Set<String>?
    var options: StudyOptions

    static func all(options: StudyOptions = .default) -> StudyLaunch {
        StudyLaunch(title: "All subjects", deckIds: nil, options: options)
    }
}

/// Owns navigation state and resolves `flipwise://` deep links.
///
/// - `flipwise://study` — start studying everything due (`?mode=catchup` for catch-up)
/// - `flipwise://deck/<id>` — open a deck; ids may contain `/` (`…/study` to start studying it)
/// - `flipwise://puppy` — open the puppy's style sheet on Today
@MainActor
@Observable
final class AppRouter {
    var selectedTab: AppTab = .today
    var paths: [AppTab: NavigationPath] = [:]

    var activeStudy: StudyLaunch?
    var isPuppySheetPresented = false
    var isQuickSearchPresented = false
    var newCardDeckId: String?
    var isNewCardPresented = false
    var isOnboardingPresented = false

    func path(for tab: AppTab) -> Binding<NavigationPath> {
        Binding(
            get: { self.paths[tab] ?? NavigationPath() },
            set: { self.paths[tab] = $0 }
        )
    }

    /// Set by the root view: iPhone-width layouts show only `phoneTabs`, so Notes lives under Subjects.
    var isCompact = false

    func select(_ tab: AppTab) {
        if isCompact, tab == .notes {
            selectedTab = .subjects
            paths[.subjects] = NavigationPath([AppRoute.notes])
            return
        }
        if selectedTab == tab {
            // Re-selecting a tab pops to its root, like UITabBarController.
            paths[tab] = NavigationPath()
        } else {
            selectedTab = tab
        }
    }

    func push(_ route: AppRoute, on tab: AppTab? = nil) {
        var target = tab ?? selectedTab
        var path = paths[target] ?? NavigationPath()
        if isCompact, target == .notes {
            target = .subjects
            path = paths[.subjects] ?? NavigationPath()
            if path.isEmpty { path.append(AppRoute.notes) }
        }
        selectedTab = target
        path.append(route)
        paths[target] = path
    }

    func startStudy(_ launch: StudyLaunch) {
        activeStudy = launch
    }

    func presentNewCard(deckId: String? = nil) {
        newCardDeckId = deckId
        isNewCardPresented = true
    }

    // MARK: - Deep links

    enum DeepLink: Equatable, Sendable {
        case study(StudyOptions.Mode)
        case deck(String, study: Bool)
        case puppy
    }

    static func parse(_ url: URL) -> DeepLink? {
        guard url.scheme?.lowercased() == "flipwise" else { return nil }
        let host = url.host()?.lowercased() ?? ""
        let parts = url.pathComponents.filter { $0 != "/" }
        switch host {
        case "study":
            let mode = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.first { $0.name == "mode" }?.value?.lowercased()
            return .study(mode == "catchup" ? .catchUp : .standard)
        case "deck":
            // Core deck ids are "subjectId/lectureId", so the whole path is the id
            // (`WidgetDeepLink.deck(_:)` writes it that way). A trailing "/study" is resolved in `handle`.
            let id = parts.joined(separator: "/")
            guard !id.isEmpty else { return nil }
            return .deck(id, study: false)
        case "puppy":
            return .puppy
        default:
            return nil
        }
    }

    func handle(_ url: URL, model: AppModel) {
        guard let link = Self.parse(url) else { return }
        // Dismiss transient UI so the destination is visible.
        isQuickSearchPresented = false
        isNewCardPresented = false
        switch link {
        case .study(let mode):
            var options = StudyOptions.default
            options.mode = mode
            activeStudy = .all(options: options)
        case .deck(let rawId, var study):
            var id = rawId
            if model.deck(id: id) == nil, id.hasSuffix("/study") {
                id = String(id.dropLast("/study".count))
                study = true
            }
            guard let deck = model.deck(id: id) else {
                model.errorMessage = "That deck isn't on this device yet."
                return
            }
            activeStudy = nil
            paths[.subjects] = NavigationPath()
            push(.deck(deck.id), on: .subjects)
            if study {
                activeStudy = StudyLaunch(title: deck.name, deckIds: model.deckTree(deck.id), options: .default)
            }
        case .puppy:
            activeStudy = nil
            selectedTab = .today
            isPuppySheetPresented = true
        }
    }
}
