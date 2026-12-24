import FlipwiseCore
import SwiftUI

/// The wardrobe. Selecting an accessory previews it on the live puppy for free; only
/// **Unlock and wear** spends paws. Owned items can be worn or taken off at no cost, and
/// changing one slot leaves the others alone. The coat switcher keeps paws and wardrobe.
public struct PuppyStyleSheetView: View {
    private let explicitModel: PuppyStageModel?
    private let explicitActions: PuppyActions?
    private let hapticsEnabled: Bool

    @Environment(\.puppyStageModel) private var environmentModel
    @Environment(\.puppyActions) private var environmentActions
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    @State private var selectedID: String?
    @State private var shownBreed: ClayBreed?
    @State private var errorMessage: String?
    @State private var unlockCount = 0

    public init(model: PuppyStageModel, actions: PuppyActions = PuppyActions(), hapticsEnabled: Bool = true) {
        explicitModel = model
        explicitActions = actions
        self.hapticsEnabled = hapticsEnabled
    }

    public init(state: PuppyState, pawsEarnedToday: Int? = nil, actions: PuppyActions = PuppyActions(), hapticsEnabled: Bool = true) {
        self.init(model: PuppyStageModel(state: state, pawsEarnedToday: pawsEarnedToday), actions: actions, hapticsEnabled: hapticsEnabled)
    }

    /// Reads the model and actions from `.puppyGame(_:actions:)`.
    public init(hapticsEnabled: Bool = true) {
        explicitModel = nil
        explicitActions = nil
        self.hapticsEnabled = hapticsEnabled
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    preview
                    coatSwitcher
                    accessoryGrid
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 24)
            }
            .scrollBounceBehavior(.basedOnSize)
            .safeAreaInset(edge: .bottom, spacing: 0) { callToAction }
            .navigationTitle("Wardrobe")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 460, idealWidth: 520, minHeight: 620, idealHeight: 700)
        #endif
        .sensoryFeedback(trigger: unlockCount) { _, _ in hapticsEnabled ? ClayHaptics.unlock : nil }
        .onChange(of: model.breed) { _, _ in shownBreed = nil }
    }

    // MARK: Derived state

    private var model: PuppyStageModel { explicitModel ?? environmentModel ?? .preview }
    private var actions: PuppyActions { explicitActions ?? environmentActions }
    private var breed: ClayBreed { shownBreed ?? model.breed }

    private var selected: ClayAccessory {
        if let selectedID, let accessory = ClayAccessory.resolve(selectedID) { return accessory }
        return ClaySlot.allCases.lazy.compactMap { model.accessory(in: $0) }.first ?? ClayAccessory.all[0]
    }

    private var previewEquipped: [ClaySlot: String] {
        var equipped = model.equipped
        equipped[selected.slot] = selected.id
        return equipped
    }

    private var pawsShort: Int {
        model.isOwned(selected) ? 0 : max(0, selected.price - model.pawsBalance)
    }

    // MARK: Sections

    private var preview: some View {
        GeometryReader { proxy in
            let layout = ClayStageLayout(size: proxy.size, isNight: colorScheme == .dark, forceRegular: true)
            ZStack(alignment: .topLeading) {
                ClayRoomView(isNight: colorScheme == .dark, compact: false)
                ZStack {
                    ClayGroundShadow()
                    ClayPuppyFigure(breed: breed, expression: .happy, equipped: previewEquipped)
                }
                .frame(width: layout.side, height: layout.side)
                .position(layout.center)
                .animation(.spring(response: 0.35, dampingFraction: 0.7), value: previewEquipped)
            }
        }
        .frame(height: 250)
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .overlay(alignment: .topTrailing) { balanceBadge.padding(12) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(model.name) wearing the \(selected.name)")
        .accessibilityAddTraits(.isImage)
    }

    private var balanceBadge: some View {
        VStack(alignment: .trailing, spacing: 2) {
            HStack(spacing: 5) {
                Image(systemName: "pawprint.fill").foregroundStyle(ClayPalette.paw)
                Text(model.pawsBalance, format: .number)
                    .monospacedDigit()
                    .contentTransition(.numericText(value: Double(model.pawsBalance)))
            }
            .font(.subheadline.weight(.semibold))
            if let today = model.pawsEarnedToday {
                Text("\(today) earned today")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .clayGlass(RoundedRectangle(cornerRadius: 16, style: .continuous), interactive: false)
        .animation(.snappy, value: model.pawsBalance)
        .accessibilityElement(children: .combine)
    }

    private var coatSwitcher: some View {
        ClayGlassCluster(spacing: 8) {
            HStack(spacing: 8) {
                ForEach(ClayBreed.allCases) { option in
                    let isCurrent = option == breed
                    Button {
                        guard option != breed else { return }
                        shownBreed = option
                        actions.selectBreed(option.coreBreed)
                    } label: {
                        HStack(spacing: 6) {
                            ClayFaceAvatar(breed: option, size: 26)
                            Text(option.displayName)
                                .font(.subheadline.weight(isCurrent ? .semibold : .regular))
                        }
                        .foregroundStyle(.primary)
                        .padding(.leading, 5)
                        .padding(.trailing, 12)
                        .padding(.vertical, 5)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .clayGlass(Capsule(), tint: isCurrent ? option.coatColor : nil)
                    .overlay {
                        if isCurrent { Capsule().stroke(option.coatColor, lineWidth: 1.5) }
                    }
                    .accessibilityLabel(option.displayName)
                    .accessibilityAddTraits(isCurrent ? .isSelected : [])
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Coat")
    }

    private var accessoryGrid: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 12)], spacing: 12) {
            ForEach(ClayAccessory.all) { accessory in
                accessoryTile(accessory)
            }
        }
    }

    private func accessoryTile(_ accessory: ClayAccessory) -> some View {
        let isSelected = accessory.id == selected.id
        return Button {
            selectedID = accessory.id
            errorMessage = nil
        } label: {
            VStack(spacing: 6) {
                ClayImageView(accessory.asset, maxPixelSize: 192)
                    .frame(width: 56, height: 56)
                Text(accessory.name)
                    .font(.footnote.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .lineLimit(2, reservesSpace: true)
                status(for: accessory)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            .foregroundStyle(.primary)
            .padding(.vertical, 12)
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity)
            .background(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .fill(Color.primary.opacity(isSelected ? 0.09 : 0.04))
            )
            .overlay {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .stroke(isSelected ? ClayPalette.paw : Color.clear, lineWidth: 2)
            }
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(accessory.name), \(statusText(for: accessory))")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    @ViewBuilder
    private func status(for accessory: ClayAccessory) -> some View {
        if model.isWearing(accessory) {
            Label("Wearing", systemImage: "checkmark").labelStyle(.titleAndIcon)
        } else if model.isOwned(accessory) {
            Text("Owned")
        } else {
            HStack(spacing: 3) {
                Image(systemName: "pawprint.fill").foregroundStyle(ClayPalette.paw)
                Text(accessory.price, format: .number).monospacedDigit()
            }
        }
    }

    private func statusText(for accessory: ClayAccessory) -> String {
        if model.isWearing(accessory) { return "wearing" }
        if model.isOwned(accessory) { return "owned" }
        return "\(accessory.price) paws"
    }

    private var callToAction: some View {
        VStack(spacing: 8) {
            if let errorMessage {
                Text(errorMessage)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }
            if pawsShort > 0 {
                Text("Review cards to earn \(pawsShort) more \(pawsShort == 1 ? "paw" : "paws").")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, minHeight: 50)
            } else {
                Button(action: apply) {
                    Text(callToActionTitle)
                        .font(.body.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 34)
                }
                .clayProminentButtonStyle()
                .controlSize(.large)
                .tint(ClayPalette.paw)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 10)
        .padding(.bottom, 12)
        .animation(.snappy, value: pawsShort)
    }

    private var callToActionTitle: String {
        if model.isWearing(selected) { return "Take off \(selected.name)" }
        if model.isOwned(selected) { return "Wear \(selected.name)" }
        return "Unlock and wear for \(selected.price) \(selected.price == 1 ? "paw" : "paws")"
    }

    private func apply() {
        let accessory = selected
        do {
            if model.isWearing(accessory) {
                try actions.takeOff(accessory)
            } else if model.isOwned(accessory) {
                try actions.wear(accessory)
            } else {
                try actions.unlockAndWear(accessory)
                unlockCount += 1
            }
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

#Preview("Wardrobe") {
    PuppyStyleSheetView(model: .preview)
}
