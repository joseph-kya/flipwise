import SwiftUI

// Liquid Glass, used strictly per Apple's HIG: navigation chrome, the floating tab pill,
// toolbars, floating action controls, study HUD badges, sheets and overlays.
// Reading surfaces (flashcards, deck rows, editors, notes) stay solid — see `fwSurface`.
//
// iOS 26 / iPadOS 26 / macOS 26 Tahoe get the native material via `glassEffect`.
// iOS 18 / macOS 15 fall back to a system material with a hairline edge that catches light.

/// How prominent a piece of glass chrome should be.
enum FWGlassVariant: Sendable {
    /// Standard chrome: tab bar, toolbars, HUD badges.
    case regular
    /// Clear glass over rich media (the mesh hero / study backdrop).
    case clear
}

// MARK: - Fallback material

/// The pre-26 approximation of glass: system material, a bright top hairline and a soft shadow.
private struct FallbackGlass<S: Shape>: ViewModifier {
    let shape: S
    let variant: FWGlassVariant
    let tint: Color?
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        content
            .background {
                ZStack {
                    if reduceTransparency {
                        shape.fill(FW.surface)
                    } else {
                        switch variant {
                        case .regular: shape.fill(.regularMaterial)
                        case .clear: shape.fill(.ultraThinMaterial)
                        }
                    }
                    if let tint {
                        shape.fill(tint.opacity(0.14))
                    }
                }
            }
            .overlay {
                shape.stroke(
                    LinearGradient(
                        colors: [
                            Color.white.opacity(colorScheme == .dark ? 0.22 : 0.65),
                            Color.white.opacity(colorScheme == .dark ? 0.06 : 0.18),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    ),
                    lineWidth: 0.75
                )
            }
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.40 : 0.10), radius: 16, x: 0, y: 8)
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.20 : 0.04), radius: 3, x: 0, y: 1)
    }
}

// MARK: - Public modifiers

extension View {
    /// Wraps chrome in Liquid Glass (iOS/macOS 26) or a material + hairline fallback.
    @ViewBuilder
    func fwGlass<S: Shape>(
        _ variant: FWGlassVariant = .regular,
        in shape: S,
        interactive: Bool = false,
        tint: Color? = nil
    ) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            self.glassEffect(fwMakeGlass(variant, interactive: interactive, tint: tint), in: shape)
        } else {
            self.modifier(FallbackGlass(shape: shape, variant: variant, tint: tint))
        }
        #else
        self.modifier(FallbackGlass(shape: shape, variant: variant, tint: tint))
        #endif
    }

    /// Capsule-shaped glass, the default for pills, badges and floating controls.
    func fwGlassCapsule(_ variant: FWGlassVariant = .regular, interactive: Bool = false, tint: Color? = nil) -> some View {
        fwGlass(variant, in: Capsule(style: .continuous), interactive: interactive, tint: tint)
    }

    /// Ties a piece of glass to a namespace so it morphs inside an `FWGlassContainer` (26+ only).
    @ViewBuilder
    func fwGlassID<ID: Hashable & Sendable>(_ id: ID, in namespace: Namespace.ID) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            self.glassEffectID(id, in: namespace)
        } else {
            self
        }
        #else
        self
        #endif
    }

    /// Glass button style: `.glass` / `.glassProminent` on 26+, a pressable material pill before.
    @ViewBuilder
    func fwGlassButtonStyle(prominent: Bool = false, tint: Color? = nil) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            if prominent {
                self.buttonStyle(.glassProminent).tint(tint ?? FW.accent)
            } else {
                self.buttonStyle(.glass).tint(tint)
            }
        } else {
            self.buttonStyle(FallbackGlassButtonStyle(prominent: prominent, tint: tint ?? FW.accent))
        }
        #else
        self.buttonStyle(FallbackGlassButtonStyle(prominent: prominent, tint: tint ?? FW.accent))
        #endif
    }

    /// Sheets get the system glass background on 26+ automatically; before that a thick material.
    @ViewBuilder
    func fwSheetBackground() -> some View {
        if #available(iOS 26.0, macOS 26.0, *) {
            self
        } else {
            self.presentationBackground(.regularMaterial)
        }
    }
}

#if compiler(>=6.2)
@available(iOS 26.0, macOS 26.0, *)
private func fwMakeGlass(_ variant: FWGlassVariant, interactive: Bool, tint: Color?) -> Glass {
    var glass: Glass = variant == .clear ? .clear : .regular
    if let tint { glass = glass.tint(tint) }
    if interactive { glass = glass.interactive() }
    return glass
}
#endif

// MARK: - Container

/// Groups neighbouring glass so it blends and morphs (GlassEffectContainer on 26+).
struct FWGlassContainer<Content: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder var content: () -> Content

    var body: some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) {
                content()
            }
        } else {
            content()
        }
        #else
        content()
        #endif
    }
}

// MARK: - Fallback button style

private struct FallbackGlassButtonStyle: ButtonStyle {
    let prominent: Bool
    let tint: Color

    func makeBody(configuration: Configuration) -> some View {
        FallbackGlassButtonBody(configuration: configuration, prominent: prominent, tint: tint)
    }
}

private struct FallbackGlassButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let prominent: Bool
    let tint: Color

    var body: some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(prominent ? FW.accentInk : FW.label)
            .padding(.horizontal, 16)
            .frame(minHeight: FWSpace.minTap)
            .background {
                if prominent {
                    Capsule(style: .continuous).fill(tint)
                }
            }
            .modifier(OptionalGlass(enabled: !prominent))
            .scaleEffect(configuration.isPressed ? FWMotion.pressScale : 1)
            .animation(configuration.isPressed ? FWMotion.press : FWMotion.settle, value: configuration.isPressed)
    }
}

private struct OptionalGlass: ViewModifier {
    let enabled: Bool
    func body(content: Content) -> some View {
        if enabled {
            content.modifier(FallbackGlass(shape: Capsule(style: .continuous), variant: .regular, tint: nil))
        } else {
            content
        }
    }
}

// MARK: - HUD badge

/// A small glass status badge for the study HUD and floating overlays.
struct GlassBadge: View {
    let systemImage: String?
    let text: String
    var tint: Color? = nil

    init(_ text: String, systemImage: String? = nil, tint: Color? = nil) {
        self.text = text
        self.systemImage = systemImage
        self.tint = tint
    }

    var body: some View {
        HStack(spacing: 6) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(tint ?? FW.label)
            }
            Text(text)
                .font(.footnote.weight(.semibold))
                .monospacedDigit()
                .contentTransition(.numericText())
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 32)
        .fwGlassCapsule()
    }
}
