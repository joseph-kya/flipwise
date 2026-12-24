import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// The moments Flipwise acknowledges with touch. Reserved for commits, snaps and outcomes
/// (causality, harmony, utility) — never decoration.
enum FWHaptic: Sendable, Equatable {
    case flip
    case rate(Int) // 1 Again … 4 Easy
    case selection
    case success
    case warning
    case undo

    var feedback: SensoryFeedback {
        #if os(iOS)
        switch self {
        case .flip: .impact(weight: .light, intensity: 0.7)
        case .rate(let value):
            switch value {
            case 1: .impact(weight: .medium, intensity: 0.9)
            case 2: .impact(weight: .light, intensity: 0.8)
            case 4: .impact(weight: .light, intensity: 1.0)
            default: .impact(weight: .light, intensity: 0.85)
            }
        case .selection: .selection
        case .success: .success
        case .warning: .warning
        case .undo: .decrease
        }
        #else
        switch self {
        case .selection, .flip: .alignment
        default: .levelChange
        }
        #endif
    }
}

extension View {
    /// `.sensoryFeedback` that respects the in-app Haptics toggle.
    func fwHaptic<T: Equatable>(_ haptic: FWHaptic, trigger: T, enabled: Bool) -> some View {
        sensoryFeedback(haptic.feedback, trigger: trigger) { _, _ in enabled }
    }

    /// Variant whose feedback is chosen from the new trigger value (e.g. the rating just given).
    func fwHaptic<T: Equatable & Sendable>(trigger: T, enabled: Bool, _ map: @escaping @Sendable (T) -> FWHaptic?) -> some View {
        sensoryFeedback(trigger: trigger) { _, newValue in
            guard enabled else { return nil }
            return map(newValue)?.feedback
        }
    }
}

/// Imperative haptics for places without a natural SwiftUI trigger (menus, commands).
@MainActor
final class HapticsManager {
    static let shared = HapticsManager()
    var isEnabled = true

    private init() {}

    func play(_ haptic: FWHaptic) {
        guard isEnabled else { return }
        #if os(iOS)
        switch haptic {
        case .success:
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .warning:
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case .selection:
            UISelectionFeedbackGenerator().selectionChanged()
        case .rate(1):
            UIImpactFeedbackGenerator(style: .medium).impactOccurred(intensity: 0.9)
        default:
            UIImpactFeedbackGenerator(style: .light).impactOccurred(intensity: 0.8)
        }
        #elseif os(macOS)
        let pattern: NSHapticFeedbackManager.FeedbackPattern
        switch haptic {
        case .selection, .flip: pattern = .alignment
        default: pattern = .levelChange
        }
        NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
        #endif
    }
}
