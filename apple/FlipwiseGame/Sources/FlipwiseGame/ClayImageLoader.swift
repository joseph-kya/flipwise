import CoreGraphics
import Foundation
import ImageIO
import SwiftUI
#if canImport(WidgetKit)
import WidgetKit
#endif

/// Every soft-clay render shipped from `src/game/art/clay/`, by file name.
public enum ClayAsset: String, CaseIterable, Sendable {
    case honeyIdle = "honey-idle"
    case honeyHappy = "honey-happy"
    case honeyCozy = "honey-cozy"
    case mochaIdle = "mocha-idle"
    case mochaHappy = "mocha-happy"
    case mochaCozy = "mocha-cozy"
    case pepperIdle = "pepper-idle"
    case pepperHappy = "pepper-happy"
    case pepperCozy = "pepper-cozy"

    case scarfKnit = "acc-scarf-knit"
    case bandanaStar = "acc-bandana-star"
    case bowtie = "acc-bowtie"
    case beret = "acc-beret"
    case crownGold = "acc-crown-gold"
    case goggles = "acc-goggles"

    case treat = "item-treat"
    case kibble = "item-kibble"
    case steak = "item-steak"

    case roomDayDesktop = "room-day-desktop"
    case roomDayPhone = "room-day-phone"
    case roomNightDesktop = "room-night-desktop"
    case roomNightPhone = "room-night-phone"
}

/// Decodes the clay WebP renders with ImageIO, which reads WebP natively on iOS 18 and
/// macOS 15, and keeps the decoded bitmaps in memory. The type uses only CoreGraphics and
/// SwiftUI, so it behaves the same on iOS, iPadOS, macOS and in the widget extension.
public final class ClayImageLoader: @unchecked Sendable {
    // NSCache is internally synchronized; the bundle is immutable after init.
    public static let shared = ClayImageLoader()

    private final class Entry {
        let image: CGImage
        init(_ image: CGImage) { self.image = image }
    }

    private let cache = NSCache<NSString, Entry>()
    private let bundle: Bundle

    public init(bundle: Bundle? = nil) {
        self.bundle = bundle ?? .module
        cache.countLimit = 48
        cache.totalCostLimit = 48 * 1024 * 1024
    }

    /// The file URL of an asset inside the package bundle.
    public func url(for asset: ClayAsset) -> URL? {
        bundle.url(forResource: asset.rawValue, withExtension: "webp", subdirectory: "Clay")
            ?? bundle.url(forResource: asset.rawValue, withExtension: "webp")
    }

    /// Returns the decoded bitmap. Pass `maxPixelSize` to downsample during decode, which keeps
    /// widget extensions well inside their memory budget.
    public func cgImage(_ asset: ClayAsset, maxPixelSize: Int? = nil) -> CGImage? {
        let limit = maxPixelSize.map { max(16, $0) }
        let key = "\(asset.rawValue)@\(limit ?? 0)" as NSString
        if let hit = cache.object(forKey: key) { return hit.image }

        guard
            let url = url(for: asset),
            let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary)
        else { return nil }

        let decoded: CGImage?
        if let limit {
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceThumbnailMaxPixelSize: limit,
            ]
            decoded = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        } else {
            decoded = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
        }
        guard let decoded else { return nil }
        cache.setObject(Entry(decoded), forKey: key, cost: decoded.bytesPerRow * decoded.height)
        return decoded
    }

    /// A SwiftUI image for the asset, or a paw symbol if the resource is missing.
    public func image(_ asset: ClayAsset, maxPixelSize: Int? = nil) -> Image {
        if let cgImage = cgImage(asset, maxPixelSize: maxPixelSize) {
            return Image(decorative: cgImage, scale: 1)
        }
        return Image(systemName: "pawprint.fill")
    }

    /// Decodes assets off the main thread so the next expression swap is instant.
    public func preload(_ assets: [ClayAsset], maxPixelSize: Int? = nil) async {
        await Task.detached(priority: .utility) { [self] in
            for asset in assets { _ = cgImage(asset, maxPixelSize: maxPixelSize) }
        }.value
    }

    public func removeAll() { cache.removeAllObjects() }
}

/// A resizable, aspect-fit clay render.
public struct ClayImageView: View {
    private let asset: ClayAsset
    private let maxPixelSize: Int?

    public init(_ asset: ClayAsset, maxPixelSize: Int? = nil) {
        self.asset = asset
        self.maxPixelSize = maxPixelSize
    }

    public var body: some View {
        ClayImageLoader.shared.image(asset, maxPixelSize: maxPixelSize)
            .resizable()
            .interpolation(.high)
            .antialiased(true)
            .clayWidgetAccentedRendering()
            .scaledToFit()
            .accessibilityHidden(true)
    }
}

extension Image {
    /// Keeps the clay art in colour (desaturated) instead of a flat silhouette when a widget is
    /// shown tinted or with clear Liquid Glass. It has no effect inside the app.
    @ViewBuilder
    func clayWidgetAccentedRendering() -> some View {
        #if canImport(WidgetKit)
        if #available(iOS 18.0, macOS 15.0, *) {
            widgetAccentedRenderingMode(.desaturated)
        } else {
            self
        }
        #else
        self
        #endif
    }
}
