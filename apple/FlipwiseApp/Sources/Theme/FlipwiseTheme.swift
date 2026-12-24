import SwiftUI
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

// MARK: - Dynamic colours

extension Color {
    /// A colour that resolves per appearance, mirroring CSS `light-dark()` in `src/style.css`.
    init(light: UInt32, dark: UInt32, lightOpacity: Double = 1, darkOpacity: Double = 1) {
        #if os(iOS)
        self.init(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(rgb: dark, alpha: darkOpacity)
                : UIColor(rgb: light, alpha: lightOpacity)
        })
        #elseif os(macOS)
        self.init(nsColor: NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .vibrantDark, .accessibilityHighContrastDarkAqua]) != nil
                ? NSColor(rgb: dark, alpha: darkOpacity)
                : NSColor(rgb: light, alpha: lightOpacity)
        })
        #endif
    }

    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }
}

#if os(iOS)
private extension UIColor {
    convenience init(rgb: UInt32, alpha: Double) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: CGFloat(alpha)
        )
    }
}
#elseif os(macOS)
private extension NSColor {
    convenience init(rgb: UInt32, alpha: Double) {
        self.init(
            srgbRed: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: CGFloat(alpha)
        )
    }
}
#endif

// MARK: - Role tokens (docs/DESIGN.md §2)

/// Flipwise's colour roles. Components use these, never raw hex, so light/dark carries through.
enum FW {
    // Canvas and surfaces
    static let canvas = Color(light: 0xF5F7FB, dark: 0x101520)
    static let surface = Color(light: 0xFFFFFF, dark: 0x1A2231)
    static let surfaceSubtle = Color(light: 0xF3F6FA, dark: 0x232E40)
    static let edge = Color(light: 0xE2E7EF, dark: 0x303949)
    static let separator = Color(light: 0x394E73, dark: 0xB8CDF2, lightOpacity: 0.11, darkOpacity: 0.13)
    static let fill = Color(light: 0x787880, dark: 0x787880, lightOpacity: 0.11, darkOpacity: 0.24)
    static let scrim = Color(light: 0x000000, dark: 0x000000, lightOpacity: 0.28, darkOpacity: 0.56)

    // Labels
    static let label = Color(light: 0x1A2231, dark: 0xF3F6FC)
    static let labelSecondary = Color(light: 0x56647A, dark: 0xB0BED2)
    static let labelTertiary = Color(light: 0x667389, dark: 0xA4B2C7)

    // Accent
    static let accent = Color(light: 0x2454C6, dark: 0xA2BFFF)
    static let accentInk = Color(light: 0xFFFFFF, dark: 0x101520)
    static let accentTint = Color(light: 0x2454C6, dark: 0xA2BFFF, lightOpacity: 0.10, darkOpacity: 0.14)

    // Shadow: faint 2px offset, 6px blur, light mode only.
    static let surfaceShadow = Color(light: 0x1B2B4B, dark: 0x000000, lightOpacity: 0.05, darkOpacity: 0)

    // MARK: Semantic (ratings & mastery only; always paired with words)
    enum Rate {
        // Again: coral
        static let againInk = Color(light: 0xB42318, dark: 0xFF8A80)
        static let againDot = Color(light: 0xFF5A4E, dark: 0xFF6B5E)
        // Hard: amber
        static let hardInk = Color(light: 0x9A4200, dark: 0xFFB84D)
        static let hardDot = Color(light: 0xFF9500, dark: 0xFF9F0A)
        // Good: blue (stays blue regardless of accent)
        static let goodInk = Color(light: 0x204FBB, dark: 0xAACAFF)
        static let goodDot = Color(light: 0x346AF3, dark: 0x6899FF)
        // Easy: emerald
        static let easyInk = Color(light: 0x0F6B3A, dark: 0x4ADE80)
        static let easyDot = Color(light: 0x10B981, dark: 0x34D399)
    }

    static let warningDot = Color(light: 0xD9A000, dark: 0xFFD60A)

    // MARK: Subject hues (stable across Today, Subjects, Notes and Progress)
    static let subjectHues: [Color] = [
        Color(light: 0x5046BA, dark: 0xB3ADFF), // analysis
        Color(light: 0x00687B, dark: 0x70D6E8), // robotics
        Color(light: 0xAB4307, dark: 0xFFAE7A), // physics
        Color(light: 0x8730A2, dark: 0xDFADFF), // programming
        Color(light: 0x186535, dark: 0x81D399), // h0
        Color(light: 0xAD204D, dark: 0xFF9FBC), // h1
        Color(light: 0x2454BA, dark: 0x96BAFF), // h2
        Color(light: 0x815600, dark: 0xF8C46B), // h3
        Color(light: 0x0A617B, dark: 0x75D7EC), // h4
        Color(light: 0x6541C3, dark: 0xBDABFF), // h5
    ]

    /// A stable hue for a subject id (FNV-1a, so it never shifts between launches).
    static func hue(for id: String?) -> Color {
        guard let id, !id.isEmpty else { return accent }
        var hash: UInt32 = 2_166_136_261
        for byte in id.utf8 {
            hash ^= UInt32(byte)
            hash = hash &* 16_777_619
        }
        return subjectHues[Int(hash % UInt32(subjectHues.count))]
    }
}

// MARK: - Shape, spacing and type tokens

enum FWRadius {
    static let xs: CGFloat = 8       // inline detail
    static let sm: CGFloat = 12      // button, input, icon tile
    static let rating: CGFloat = 14  // rating button
    static let md: CGFloat = 20      // group and list
    static let lg: CGFloat = 24      // review panel and flashcard
    static let sheet: CGFloat = 28   // sheet
}

/// 4pt grid. Phone gutters 18pt, 24pt between sections, 12pt from a heading to its content.
enum FWSpace {
    static let s1: CGFloat = 4
    static let s2: CGFloat = 8
    static let s3: CGFloat = 12
    static let s4: CGFloat = 16
    static let s5: CGFloat = 20
    static let s6: CGFloat = 24
    static let s8: CGFloat = 32
    static let gutterCompact: CGFloat = 18
    static let gutterRegular: CGFloat = 24
    static let section: CGFloat = 24
    static let containerMax: CGFloat = 1008
    static let minTap: CGFloat = 44
}

extension Font {
    /// 32–38pt page titles, tight tracking (applied with `.tracking` at call sites).
    static let fwPageTitle = Font.system(size: 34, weight: .bold, design: .default)
    static let fwHeroCount = Font.system(size: 64, weight: .semibold, design: .rounded).monospacedDigit()
    static let fwProminent = Font.system(.title3, design: .default).weight(.semibold)
    static let fwSectionLabel = Font.system(.headline, design: .default)
    static let fwBody = Font.system(.body)
    static let fwSupporting = Font.system(.subheadline)
    static let fwMeta = Font.system(.footnote)
    static let fwCardText = Font.system(.title2, design: .default)
}

// MARK: - Motion tokens (docs/DESIGN.md §8)

enum FWMotion {
    /// Press acknowledgement, 80ms.
    static let press = Animation.spring(response: 0.18, dampingFraction: 1.0)
    /// Damped settle (ζ 0.8, response 0.4).
    static let settle = Animation.spring(response: 0.4, dampingFraction: 0.8)
    /// Momentum-driven pop (ζ 0.68, response 0.42), only after a gesture carried velocity.
    static let pop = Animation.spring(response: 0.42, dampingFraction: 0.68)
    /// Critically damped repositioning.
    static let move = Animation.spring(response: 0.4, dampingFraction: 1.0)
    /// Disclosure, 180–200ms.
    static let disclosure = Animation.spring(response: 0.25, dampingFraction: 1.0)
    /// Sheet entry, 280ms.
    static let sheet = Animation.spring(response: 0.32, dampingFraction: 0.86)
    static let pressScale: CGFloat = 0.97

    /// Swap any spring for a gentle cross-fade under Reduce Motion.
    static func adaptive(_ animation: Animation, reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeOut(duration: 0.18) : animation
    }
}

// MARK: - Solid surfaces (reading content stays crisp — never glass)

struct FWSurface: ViewModifier {
    var radius: CGFloat = FWRadius.md
    var fill: Color = FW.surface

    func body(content: Content) -> some View {
        content
            .background(fill, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(FW.edge, lineWidth: 1)
            )
            .shadow(color: FW.surfaceShadow, radius: 3, x: 0, y: 2)
    }
}

extension View {
    /// An opaque Flipwise group surface with a 1px edge and faint shadow.
    func fwSurface(radius: CGFloat = FWRadius.md, fill: Color = FW.surface) -> some View {
        modifier(FWSurface(radius: radius, fill: fill))
    }

    /// The page canvas behind scrollable content.
    func fwCanvas() -> some View {
        background(FW.canvas.ignoresSafeArea())
    }

    /// Hides the inline navigation title on iOS; no-op on macOS.
    @ViewBuilder
    func fwInlineTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    /// Large-title navigation on iOS; no-op on macOS.
    @ViewBuilder
    func fwLargeTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.large)
        #else
        self
        #endif
    }
}

// MARK: - Press feedback

/// Acknowledges press in ~80ms (scale 0.97) and releases on a damped spring.
struct FWPressableStyle: ButtonStyle {
    var scale: CGFloat = FWMotion.pressScale

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .scaleEffect(configuration.isPressed ? scale : 1)
            .animation(configuration.isPressed ? FWMotion.press : FWMotion.settle, value: configuration.isPressed)
    }
}

/// The one filled primary action per decision.
struct FWPrimaryButtonStyle: ButtonStyle {
    var tint: Color = FW.accent
    var ink: Color = FW.accentInk

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(ink)
            .padding(.horizontal, FWSpace.s5)
            .frame(minHeight: 50)
            .frame(maxWidth: .infinity)
            .background(tint, in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
            .scaleEffect(configuration.isPressed ? FWMotion.pressScale : 1)
            .opacity(configuration.isPressed ? 0.92 : 1)
            .animation(configuration.isPressed ? FWMotion.press : FWMotion.settle, value: configuration.isPressed)
    }
}

/// Tinted secondary actions.
struct FWTintedButtonStyle: ButtonStyle {
    var tint: Color = FW.accent

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, FWSpace.s4)
            .frame(minHeight: FWSpace.minTap)
            .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
            .scaleEffect(configuration.isPressed ? FWMotion.pressScale : 1)
            .animation(configuration.isPressed ? FWMotion.press : FWMotion.settle, value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == FWPressableStyle {
    static var fwPressable: FWPressableStyle { FWPressableStyle() }
}

extension ButtonStyle where Self == FWPrimaryButtonStyle {
    static var fwPrimary: FWPrimaryButtonStyle { FWPrimaryButtonStyle() }
}

extension ButtonStyle where Self == FWTintedButtonStyle {
    static var fwTinted: FWTintedButtonStyle { FWTintedButtonStyle() }
}
