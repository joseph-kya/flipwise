import SwiftUI

/// Flipwise's signature ambient gradient as a native `MeshGradient`.
///
/// Used ONLY on the Today due hero card and full-screen study / onboarding / session-complete
/// backdrops (docs/DESIGN.md §7). Never behind reading content.
struct HeroMeshGradientView: View {
    enum Palette: String, CaseIterable, Sendable {
        case ocean, dusk, ember, moss, twilight, glacier, rose, gold, ink

        /// g0 deepest → g3 lightest; g4 the drifting pockets (from `src/gradient/gradient.css`).
        var stops: (g0: Color, g1: Color, g2: Color, g3: Color, g4: Color) {
            switch self {
            case .ocean: (Color(hex: 0x0A0F2E), Color(hex: 0x1A2BD6), Color(hex: 0x3FD8E8), Color(hex: 0xDCDCDC), Color(hex: 0x070B24))
            case .dusk: (Color(hex: 0x1A1A2A), Color(hex: 0x3B3A9E), Color(hex: 0x5A5AD8), Color(hex: 0xD6B0E0), Color(hex: 0x141420))
            case .ember: (Color(hex: 0x2A0710), Color(hex: 0x8E0C2C), Color(hex: 0xC8143C), Color(hex: 0xF5A040), Color(hex: 0x3D0814))
            case .moss: (Color(hex: 0x07130D), Color(hex: 0x194A30), Color(hex: 0x4A9256), Color(hex: 0xC8DA98), Color(hex: 0x06110B))
            case .twilight: (Color(hex: 0x0C1424), Color(hex: 0x2C4A7A), Color(hex: 0xC86A6A), Color(hex: 0xF2C9A8), Color(hex: 0x0A1020))
            case .glacier: (Color(hex: 0x05111A), Color(hex: 0x12405A), Color(hex: 0x62B2B4), Color(hex: 0xC8DDE0), Color(hex: 0x05101A))
            case .rose: (Color(hex: 0x210A17), Color(hex: 0x7A2350), Color(hex: 0xD0587E), Color(hex: 0xF6D2D6), Color(hex: 0x1A0712))
            case .gold: (Color(hex: 0x1A1005), Color(hex: 0x5A390D), Color(hex: 0xC08A28), Color(hex: 0xE6CA84), Color(hex: 0x140D04))
            case .ink: (Color(hex: 0x07080C), Color(hex: 0x262A34), Color(hex: 0x56607A), Color(hex: 0xC4C9D2), Color(hex: 0x050608))
            }
        }

        var grainOpacity: Double {
            switch self {
            case .dusk: 0.28
            case .ink: 0.30
            case .glacier: 0.16
            case .ember: 0.18
            default: 0.20
            }
        }
    }

    var palette: Palette = .ocean
    /// Keeps the leading (text) side deep so white copy stays legible, like `.ambient[data-scrim]`.
    var leadingScrim: Bool = false
    /// Full-viewport backdrops use the softer grain (docs: `--grain-soft`).
    var softGrain: Bool = false

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.fwReduceMotion) private var appReduceMotion

    private var reduceMotion: Bool { systemReduceMotion || appReduceMotion }

    var body: some View {
        ZStack {
            if reduceMotion {
                mesh(at: 0)
            } else {
                // ~0.04 Hz drift: far below the 0.2 Hz vestibular trigger band.
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
                    mesh(at: context.date.timeIntervalSinceReferenceDate)
                }
            }

            if leadingScrim {
                LinearGradient(
                    stops: [
                        .init(color: deep.opacity(0.85), location: 0),
                        .init(color: deep.opacity(0.55), location: 0.45),
                        .init(color: .clear, location: 0.85),
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
            }

            GrainOverlay()
                .opacity(softGrain ? palette.grainOpacity * 0.35 : palette.grainOpacity)
                .blendMode(softGrain ? .normal : .overlay)
                .allowsHitTesting(false)
        }
        .drawingGroup(opaque: false)
        .accessibilityHidden(true)
    }

    private var deep: Color {
        palette.stops.g0.mix(with: palette.stops.g1, by: 0.35)
    }

    private func mesh(at time: TimeInterval) -> some View {
        let s = palette.stops
        let t = Float(time)
        let a: Float = 0.10
        // Interior points drift on slow, phase-shifted Lissajous paths; edges slide along their side.
        let topX: Float = 0.5 + a * 0.6 * sin(t * 0.21)
        let leftY: Float = 0.5 + a * 0.5 * cos(t * 0.17)
        let midX: Float = 0.5 + a * sin(t * 0.23)
        let midY: Float = 0.5 + a * cos(t * 0.19)
        let rightY: Float = 0.5 + a * 0.5 * sin(t * 0.15)
        let bottomX: Float = 0.5 + a * 0.6 * cos(t * 0.13)
        let points: [SIMD2<Float>] = [
            SIMD2(0, 0), SIMD2(topX, 0), SIMD2(1, 0),
            SIMD2(0, leftY), SIMD2(midX, midY), SIMD2(1, rightY),
            SIMD2(0, 1), SIMD2(bottomX, 1), SIMD2(1, 1),
        ]
        let colors: [Color] = [
            s.g1, s.g1.mix(with: s.g3, by: 0.35), s.g3,
            s.g4, s.g1.mix(with: s.g2, by: 0.5), s.g2.mix(with: s.g3, by: 0.4),
            s.g4, s.g0, s.g2,
        ]
        return MeshGradient(
            width: 3,
            height: 3,
            points: points,
            colors: colors,
            background: s.g0,
            smoothsColors: true
        )
    }
}

// MARK: - Grain

/// Static film grain drawn once from a deterministic generator (no per-frame cost).
private struct GrainOverlay: View {
    var body: some View {
        Canvas(rendersAsynchronously: true) { context, size in
            var rng = SplitMix64(seed: 0xF11F_715E)
            let cell: CGFloat = 2
            let columns = Int(size.width / cell) + 1
            let rows = Int(size.height / cell) + 1
            let count = min(columns * rows / 3, 24_000)
            for _ in 0..<count {
                let x = CGFloat(rng.next() % UInt64(max(columns, 1))) * cell
                let y = CGFloat(rng.next() % UInt64(max(rows, 1))) * cell
                let light = rng.next() & 1 == 0
                let alpha = Double(rng.next() % 1000) / 1000 * 0.55
                context.fill(
                    Path(CGRect(x: x, y: y, width: cell * 0.5, height: cell * 0.5)),
                    with: .color(light ? .white.opacity(alpha) : .black.opacity(alpha))
                )
            }
        }
    }
}

/// Small, fast, deterministic PRNG so grain never shimmers between redraws.
private struct SplitMix64 {
    private var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}

// MARK: - Reduce motion override environment

extension EnvironmentValues {
    /// The app-level "Reduce motion" override from Settings, OR-ed with the system setting.
    @Entry var fwReduceMotion: Bool = false
}

#Preview("Ocean hero") {
    HeroMeshGradientView(palette: .ocean, leadingScrim: true)
        .frame(height: 260)
        .clipShape(RoundedRectangle(cornerRadius: FWRadius.lg, style: .continuous))
        .padding()
}
