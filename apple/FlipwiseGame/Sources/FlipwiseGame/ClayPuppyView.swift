import SwiftUI

// MARK: - Puppy

/// A clay pose with fitted accessories, drawn on a square canvas. The ground shadow is a
/// separate layer so the stage can tilt the puppy without tilting its shadow.
struct ClayPuppyFigure: View {
    var breed: ClayBreed
    var expression: ClayExpression = .idle
    var equipped: [ClaySlot: String] = [:]
    /// Shifts accessories slightly against the body for a hint of depth while tilting.
    var accessoryParallax: CGSize = .zero
    var maxPixelSize: Int?

    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height)
            ZStack(alignment: .topLeading) {
                ClayImageView(breed.asset(expression), maxPixelSize: maxPixelSize)
                    .frame(width: side, height: side)
                    .shadow(color: Color(red: 0.2, green: 0.09, blue: 0.01).opacity(0.25), radius: 2, y: 2)

                ForEach(ClaySlot.drawOrder) { slot in
                    if let accessory = equipped[slot].flatMap(ClayAccessory.resolve) {
                        accessoryLayer(accessory, side: side)
                    }
                }
            }
            .frame(width: side, height: side, alignment: .topLeading)
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .aspectRatio(1, contentMode: .fit)
    }

    private func accessoryLayer(_ accessory: ClayAccessory, side: CGFloat) -> some View {
        let fit = accessory.fit
        let width = side * fit.width / 100
        let accessoryPixels = maxPixelSize.map { max(64, Int(Double($0) * fit.width / 100 * 1.5)) }
        return ClayImageView(accessory.asset, maxPixelSize: accessoryPixels)
            .frame(width: width, height: width)
            .clipShape(accessory.id == "crown-gold" ? AnyShape(CrownClip()) : AnyShape(Rectangle()))
            // Face items are drawn mirrored to match the coats' three-quarter pose.
            .scaleEffect(x: accessory.slot == .face ? -1 : 1, y: 1)
            .rotationEffect(.degrees(fit.angle))
            .shadow(color: Color(red: 0.19, green: 0.08, blue: 0.0).opacity(0.32), radius: 2, y: 2)
            .offset(
                x: side * fit.left / 100 + accessoryParallax.width,
                y: side * fit.top / 100 + accessoryParallax.height
            )
    }
}

/// Trims the crown's lower band where it would overlap the ears (the web clip-path).
struct CrownClip: Shape {
    func path(in rect: CGRect) -> Path {
        let points: [(Double, Double)] = [(0, 0), (1, 0), (1, 0.66), (0.8, 0.70), (0.6, 0.72), (0.4, 0.73), (0.2, 0.73), (0, 0.72)]
        var path = Path()
        for (index, point) in points.enumerated() {
            let location = CGPoint(x: rect.minX + rect.width * point.0, y: rect.minY + rect.height * point.1)
            if index == 0 { path.move(to: location) } else { path.addLine(to: location) }
        }
        path.closeSubpath()
        return path
    }
}

/// The soft contact shadow under the paws.
struct ClayGroundShadow: View {
    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height)
            Ellipse()
                .fill(Color(red: 0.16, green: 0.07, blue: 0.03).opacity(0.52))
                .frame(width: side * 0.54, height: side * 0.10)
                .blur(radius: side * 0.012)
                .offset(x: side * 0.24, y: side * 0.80)
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityHidden(true)
    }
}

/// A round crop of the puppy's face, for pills, chips and settings rows.
struct ClayFaceAvatar: View {
    var breed: ClayBreed
    var size: CGFloat = 28

    var body: some View {
        ClayImageView(breed.asset(.idle), maxPixelSize: Int(size * 6))
            .scaleEffect(1.75, anchor: UnitPoint(x: 0.47, y: 0.22))
            .frame(width: size, height: size)
            .background(breed.coatColor.opacity(0.25))
            .clipShape(Circle())
            .overlay { Circle().stroke(Color.white.opacity(0.6), lineWidth: 1) }
            .accessibilityHidden(true)
    }
}

// MARK: - Room

/// The clay room, crossfading between day and night with the colour scheme.
struct ClayRoomView: View {
    var isNight: Bool
    var compact: Bool
    /// Offset in points, applied opposite to the puppy's tilt for depth.
    var parallax: CGSize = .zero
    /// Scales the room up 3% so edges never show while it drifts.
    var overscan = false

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                (isNight ? Color(red: 0.15, green: 0.10, blue: 0.07) : Color(red: 0.92, green: 0.77, blue: 0.63))
                roomImage(compact ? .roomDayPhone : .roomDayDesktop, size: proxy.size)
                roomImage(compact ? .roomNightPhone : .roomNightDesktop, size: proxy.size)
                    .opacity(isNight ? 1 : 0)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
            .clipped()
        }
        .accessibilityHidden(true)
    }

    private func roomImage(_ asset: ClayAsset, size: CGSize) -> some View {
        ClayImageLoader.shared.image(asset)
            .resizable()
            .interpolation(.high)
            .scaledToFill()
            .frame(width: size.width, height: size.height, alignment: .bottom)
            .scaleEffect(overscan ? 1.03 : 1, anchor: .bottom)
            .offset(parallax)
    }
}

// MARK: - Layout

/// Places the puppy on the rug. Mirrors `.room-puppy` in `src/game/art/game-art.css`: below
/// 480pt the portrait room is used with container-relative sizing; wider stages use the
/// landscape room, positioned relative to the cropped image so the paws stay on the rug.
struct ClayStageLayout: Equatable {
    let side: CGFloat
    let center: CGPoint
    let compact: Bool

    static let compactBreakpoint: CGFloat = 480
    private static let desktopRoom = CGSize(width: 1024, height: 768)

    init(size: CGSize, isNight: Bool, forceRegular: Bool = false) {
        let width = max(size.width, 1)
        let height = max(size.height, 1)
        compact = !forceRegular && width < Self.compactBreakpoint

        if compact {
            side = max(64, min(width * 0.78, height * 0.39, 360))
            let bottom = max(height * 0.11, width * 0.23, 82)
            center = CGPoint(x: width * 0.49, y: height - bottom - side / 2)
        } else {
            let scale = max(width / Self.desktopRoom.width, height / Self.desktopRoom.height)
            let imageWidth = Self.desktopRoom.width * scale
            let imageHeight = Self.desktopRoom.height * scale
            let imageX = (width - imageWidth) / 2
            side = max(64, min(imageWidth * 0.48, height * 0.7))
            let bottom = imageHeight * (isNight ? 0.03 : 0.06)
            center = CGPoint(x: imageX + imageWidth * 0.44, y: height - bottom - side / 2)
        }
    }
}

/// The puppy's paws, as a unit point on its canvas. Squash, stretch and tilt pivot here.
let clayPawAnchor = UnitPoint(x: 0.48, y: 0.88)
