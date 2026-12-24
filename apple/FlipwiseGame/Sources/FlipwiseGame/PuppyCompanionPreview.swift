import FlipwiseCore
import SwiftUI

/// A compact, static clay puppy for settings rows, onboarding, the mode picker and widgets.
/// It has no gestures, timers or motion, so it is safe in lists and in WidgetKit.
public struct PuppyCompanionPreview: View {
    private let breed: ClayBreed
    private let name: String?
    private let equipped: [ClaySlot: String]
    private let expression: ClayExpression
    private let size: CGFloat?
    private let showsGround: Bool
    private let maxPixelSize: Int?

    /// - Parameters:
    ///   - name: Shown under the puppy when non-nil.
    ///   - size: A fixed square size in points; nil fills the proposed space.
    public init(
        breed: PuppyBreed,
        name: String? = nil,
        equipped: [PuppyAccessorySlot: String] = [:],
        expression: ClayExpression = .idle,
        size: CGFloat? = nil,
        showsGround: Bool = true
    ) {
        self.init(
            clayBreed: ClayBreed(breed),
            name: name,
            equippedAccessoryIDs: Array(PuppyStageModel.slots(from: equipped).values),
            expression: expression,
            size: size,
            showsGround: showsGround
        )
    }

    public init(
        state: PuppyState,
        showsName: Bool = false,
        expression: ClayExpression = .idle,
        size: CGFloat? = nil,
        showsGround: Bool = true
    ) {
        self.init(
            model: PuppyStageModel(state: state),
            showsName: showsName,
            expression: expression,
            size: size,
            showsGround: showsGround
        )
    }

    public init(
        model: PuppyStageModel,
        showsName: Bool = false,
        expression: ClayExpression = .idle,
        size: CGFloat? = nil,
        showsGround: Bool = true
    ) {
        self.init(
            clayBreed: model.breed,
            name: showsName ? model.name : nil,
            equippedAccessoryIDs: Array(model.equipped.values),
            expression: expression,
            size: size,
            showsGround: showsGround
        )
    }

    /// For targets that do not use `FlipwiseCore` types, such as the widget extension.
    /// `maxPixelSize` downsamples during decode; by default it follows `size`.
    public init(
        clayBreed: ClayBreed,
        name: String? = nil,
        equippedAccessoryIDs: [String] = [],
        expression: ClayExpression = .idle,
        size: CGFloat? = nil,
        showsGround: Bool = true,
        maxPixelSize: Int? = nil
    ) {
        breed = clayBreed
        self.name = name
        var slots: [ClaySlot: String] = [:]
        for id in equippedAccessoryIDs {
            if let accessory = ClayAccessory.resolve(id) { slots[accessory.slot] = accessory.id }
        }
        equipped = slots
        self.expression = expression
        self.size = size
        self.showsGround = showsGround
        self.maxPixelSize = maxPixelSize ?? size.map { Int(($0 * 3).rounded(.up)) }
    }

    public var body: some View {
        VStack(spacing: 6) {
            figure
            if let name {
                Text(name)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityAddTraits(.isImage)
    }

    @ViewBuilder
    private var figure: some View {
        let stack = ZStack {
            if showsGround { ClayGroundShadow() }
            ClayPuppyFigure(breed: breed, expression: expression, equipped: equipped, maxPixelSize: maxPixelSize)
        }
        if let size {
            stack.frame(width: size, height: size)
        } else {
            stack.aspectRatio(1, contentMode: .fit)
        }
    }

    private var accessibilityText: String {
        let wearing = ClaySlot.drawOrder.compactMap { equipped[$0].flatMap(ClayAccessory.resolve)?.name }
        let base = name.map { "\($0), a \(breed.displayName) puppy" } ?? "\(breed.displayName) puppy"
        return wearing.isEmpty ? base : "\(base) wearing \(ListFormatter.localizedString(byJoining: wearing))"
    }
}

#Preview("Companions") {
    HStack(spacing: 24) {
        ForEach(ClayBreed.allCases) { breed in
            PuppyCompanionPreview(clayBreed: breed, name: breed.displayName, equippedAccessoryIDs: ["bowtie"], size: 96)
        }
    }
    .padding()
}
