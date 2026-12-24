import CoreGraphics
import Observation
#if os(iOS)
import CoreMotion
#endif

/// A gentle device tilt for the clay room, normalized to -1...1 on each axis.
///
/// On iPhone and iPad the gyroscope drives it. The neutral pose follows the way the device is
/// held, so the puppy settles back to centre instead of leaning while you read in bed.
/// On macOS, and with a pointer on iPad, `PuppyHomeStageView` uses hover instead.
@MainActor
@Observable
final class ParallaxMotion {
    private(set) var tilt: CGPoint = .zero

    #if os(iOS)
    @ObservationIgnored private let manager = CMMotionManager()
    @ObservationIgnored private var baseline: (roll: Double, pitch: Double)?
    #endif

    var isRunning: Bool {
        #if os(iOS)
        manager.isDeviceMotionActive
        #else
        false
        #endif
    }

    func start() {
        #if os(iOS)
        guard manager.isDeviceMotionAvailable, !manager.isDeviceMotionActive else { return }
        manager.deviceMotionUpdateInterval = 1.0 / 30.0
        manager.startDeviceMotionUpdates(to: .main) { [weak self] motion, _ in
            guard let motion, let self else { return }
            let roll = motion.attitude.roll
            let pitch = motion.attitude.pitch
            // Updates arrive on the main queue.
            MainActor.assumeIsolated { self.ingest(roll: roll, pitch: pitch) }
        }
        #endif
    }

    func stop() {
        #if os(iOS)
        if manager.isDeviceMotionActive { manager.stopDeviceMotionUpdates() }
        baseline = nil
        #endif
        if tilt != .zero { tilt = .zero }
    }

    #if os(iOS)
    private func ingest(roll: Double, pitch: Double) {
        let previous = baseline ?? (roll, pitch)
        let drift = 0.02
        let neutral = (
            roll: previous.roll + (roll - previous.roll) * drift,
            pitch: previous.pitch + (pitch - previous.pitch) * drift
        )
        baseline = neutral

        let range = 0.35 // about 20 degrees of tilt reaches the edge
        let target = CGPoint(
            x: Self.clamp((roll - neutral.roll) / range),
            y: Self.clamp((pitch - neutral.pitch) / range)
        )
        let smoothing = 0.18
        let next = CGPoint(
            x: tilt.x + (target.x - tilt.x) * smoothing,
            y: tilt.y + (target.y - tilt.y) * smoothing
        )
        // Skip imperceptible changes to avoid redrawing the stage 30 times a second at rest.
        if abs(next.x - tilt.x) > 0.002 || abs(next.y - tilt.y) > 0.002 { tilt = next }
    }
    #endif

    nonisolated static func clamp(_ value: Double) -> Double {
        min(1, max(-1, value))
    }
}
