import SwiftUI

// Liquid Glass on iOS 26 and macOS 26, with a thin-material fallback on iOS 18 and macOS 15.
// The glass APIs ship with the Swift 6.2 toolchain (Xcode 26), so older toolchains compile
// the fallback only.

extension View {
    /// Floating chrome: Liquid Glass where available, `.ultraThinMaterial` otherwise.
    @ViewBuilder
    func clayGlass<S: Shape>(_ shape: S, interactive: Bool = true, tint: Color? = nil) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            glassEffect(makeClayGlass(interactive: interactive, tint: tint), in: shape)
        } else {
            clayMaterial(shape, tint: tint)
        }
        #else
        clayMaterial(shape, tint: tint)
        #endif
    }

    private func clayMaterial<S: Shape>(_ shape: S, tint: Color?) -> some View {
        background {
            ZStack {
                shape.fill(.ultraThinMaterial)
                if let tint { shape.fill(tint.opacity(0.18)) }
            }
        }
        .overlay { shape.stroke(Color.white.opacity(0.28), lineWidth: 0.6) }
        .shadow(color: Color.black.opacity(0.12), radius: 10, y: 4)
    }

    /// Prominent call to action: `.glassProminent` on 26, `.borderedProminent` before.
    @ViewBuilder
    func clayProminentButtonStyle() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            buttonStyle(.glassProminent)
        } else {
            buttonStyle(.borderedProminent)
        }
        #else
        buttonStyle(.borderedProminent)
        #endif
    }

    /// Secondary toolbar-style button: `.glass` on 26, `.bordered` before.
    @ViewBuilder
    func clayGlassButtonStyle() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            buttonStyle(.glass)
        } else {
            buttonStyle(.bordered)
        }
        #else
        buttonStyle(.bordered)
        #endif
    }

    /// Sheets get Liquid Glass automatically on 26; earlier systems get a translucent material.
    @ViewBuilder
    func claySheetBackground() -> some View {
        if #available(iOS 26.0, macOS 26.0, *) {
            self
        } else {
            presentationBackground(.regularMaterial)
        }
    }
}

#if compiler(>=6.2)
@available(iOS 26.0, macOS 26.0, *)
private func makeClayGlass(interactive: Bool, tint: Color?) -> Glass {
    var glass = Glass.regular
    if let tint { glass = glass.tint(tint.opacity(0.35)) }
    if interactive { glass = glass.interactive() }
    return glass
}
#endif

/// Groups floating glass controls so they blend and morph together on 26.
struct ClayGlassCluster<Content: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder var content: Content

    var body: some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content }
        } else {
            content
        }
        #else
        content
        #endif
    }
}

/// A capsule action pill used for Pet, Treat and Style.
struct ClayGlassPill<Icon: View>: View {
    let title: String
    let accessibilityLabel: String?
    let action: () -> Void
    @ViewBuilder var icon: Icon

    init(_ title: String, accessibilityLabel: String? = nil, action: @escaping () -> Void, @ViewBuilder icon: () -> Icon) {
        self.title = title
        self.accessibilityLabel = accessibilityLabel
        self.action = action
        self.icon = icon()
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                icon
                Text(title)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .frame(minHeight: 44)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .clayGlass(Capsule())
        .accessibilityLabel(accessibilityLabel ?? title)
    }
}
