import SwiftUI
import FlipwiseCore

@main
struct FlipwiseApp: App {
    @State private var model = AppModel.makeLive()
    @State private var router = AppRouter()
    @AppStorage("flipwise.onboarded") private var onboarded = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootNavigationView()
                .appEnvironment(model: model, router: router)
                .onOpenURL { url in router.handle(url, model: model) }
                .task {
                    model.startClock()
                    HapticsManager.shared.isEnabled = model.hapticsEnabled
                    model.publishWidgetSnapshot()
                    if !onboarded { router.isOnboardingPresented = true }
                }
                .onChange(of: model.hapticsEnabled) { _, enabled in
                    HapticsManager.shared.isEnabled = enabled
                }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                model.now = .now
                // A widget / App Intent may have stored a route before the URL arrived (cold launch).
                if let url = model.consumePendingWidgetRoute() {
                    router.handle(url, model: model)
                }
                model.publishWidgetSnapshot()
                Task { await model.syncNow() }
            case .background:
                model.publishWidgetSnapshot()
            default:
                break
            }
        }
        #if os(macOS)
        .defaultSize(width: 1180, height: 780)
        .windowToolbarStyle(.unified(showsTitle: false))
        #endif
        .commands {
            FlipwiseCommands(router: router, model: model)
        }

        #if os(macOS)
        Settings {
            SettingsView(isSettingsScene: true)
                .appEnvironment(model: model, router: router)
                .frame(minWidth: 560, idealWidth: 640, minHeight: 520)
        }
        #endif
    }
}

private extension View {
    /// Everything a Flipwise window needs: model, router, store, puppy, theme and motion.
    func appEnvironment(model: AppModel, router: AppRouter) -> some View {
        self
            .environment(model)
            .environment(router)
            .flipwisePuppyEnvironment(model)
            .environment(\.fwReduceMotion, model.reduceMotionOverride)
            .preferredColorScheme(model.preferredColorScheme)
            .tint(FW.accent)
    }
}
