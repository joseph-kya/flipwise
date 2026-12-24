import FlipwiseCore
import Foundation
import SwiftUI

/// The puppy's home on Today: a layered 2.5D clay room with the puppy on the rug, tap and
/// stroke to pet, free treats, and floating Liquid Glass controls.
///
/// Paws only buy cosmetics. Petting and treats are free, write nothing to the ledger, and
/// there is no hunger or care timer.
///
/// ```swift
/// PuppyHomeStageView(state: store.puppy, pawsEarnedToday: store.pawsToday, actions: actions)
/// // or, with `.puppyGame(model, actions:)` higher in the hierarchy:
/// PuppyHomeStageView()
/// ```
public struct PuppyHomeStageView: View {
    private let explicitModel: PuppyStageModel?
    private let explicitActions: PuppyActions?
    private let hapticsEnabled: Bool
    private let reduceMotionOverride: Bool

    @Environment(\.puppyStageModel) private var environmentModel
    @Environment(\.puppyActions) private var environmentActions
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.scenePhase) private var scenePhase

    @State private var motion = ParallaxMotion()
    @State private var hoverTilt: CGPoint?
    @State private var isVisible = false
    @State private var reaction: Reaction?
    @State private var reactionID = 0
    @State private var petCount = 0
    @State private var treatCount = 0
    @State private var isStyleSheetPresented = false
    @State private var isRenaming = false
    @State private var draftName = ""
    @GestureState private var touch = TouchState()

    /// - Parameters:
    ///   - reduceMotionOverride: Flipwise's own reduced-motion setting. The system
    ///     Reduce Motion setting is always honoured as well.
    public init(
        model: PuppyStageModel,
        actions: PuppyActions = PuppyActions(),
        hapticsEnabled: Bool = true,
        reduceMotionOverride: Bool = false
    ) {
        explicitModel = model
        explicitActions = actions
        self.hapticsEnabled = hapticsEnabled
        self.reduceMotionOverride = reduceMotionOverride
    }

    public init(
        state: PuppyState,
        pawsEarnedToday: Int? = nil,
        actions: PuppyActions = PuppyActions(),
        hapticsEnabled: Bool = true,
        reduceMotionOverride: Bool = false
    ) {
        self.init(
            model: PuppyStageModel(state: state, pawsEarnedToday: pawsEarnedToday),
            actions: actions,
            hapticsEnabled: hapticsEnabled,
            reduceMotionOverride: reduceMotionOverride
        )
    }

    /// Reads the model and actions from `.puppyGame(_:actions:)`.
    public init(hapticsEnabled: Bool = true, reduceMotionOverride: Bool = false) {
        explicitModel = nil
        explicitActions = nil
        self.hapticsEnabled = hapticsEnabled
        self.reduceMotionOverride = reduceMotionOverride
    }

    public var body: some View {
        GeometryReader { proxy in
            let layout = ClayStageLayout(size: proxy.size, isNight: isNight)
            let tilt = effectiveTilt
            ZStack(alignment: .topLeading) {
                ClayRoomView(
                    isNight: isNight,
                    compact: layout.compact,
                    parallax: CGSize(width: -tilt.x * 6, height: -tilt.y * 4),
                    overscan: !reduceMotion
                )
                .animation(.easeInOut(duration: 0.6), value: isNight)

                puppy(side: layout.side, tilt: tilt)
                    .frame(width: layout.side, height: layout.side)
                    .position(layout.center)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
            .animation(.spring(response: 0.32, dampingFraction: 0.85), value: tilt)
        }
        .clipped()
        .overlay(alignment: .top) { topBar }
        .overlay(alignment: .bottom) { actionBar }
        .sheet(isPresented: $isStyleSheetPresented) {
            PuppyStyleSheetView(model: model, actions: actions, hapticsEnabled: hapticsEnabled)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .claySheetBackground()
        }
        .alert("Rename your puppy", isPresented: $isRenaming) {
            TextField("Name", text: $draftName)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                actions.rename(PuppyStageModel.sanitizedName(draftName, breed: model.breed))
            }
        } message: {
            Text("Up to 40 characters. Your paws and wardrobe stay the same.")
        }
        .sensoryFeedback(trigger: petCount) { _, _ in hapticsEnabled ? ClayHaptics.pet : nil }
        .sensoryFeedback(trigger: treatCount) { _, _ in hapticsEnabled ? ClayHaptics.treat : nil }
        .sensoryFeedback(trigger: touch.stroking) { old, new in
            hapticsEnabled && new && !old ? ClayHaptics.stroke : nil
        }
        .onAppear {
            isVisible = true
            updateMotion()
        }
        .onDisappear {
            isVisible = false
            updateMotion()
        }
        .onChange(of: scenePhase) { _, _ in updateMotion() }
        .onChange(of: reduceMotion) { _, _ in updateMotion() }
        .task(id: reactionID) {
            guard reaction != nil else { return }
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled else { return }
            reaction = nil
        }
        .task(id: model.breed) {
            let breed = model.breed
            await ClayImageLoader.shared.preload([breed.asset(.happy), breed.asset(.cozy), .treat])
        }
    }

    // MARK: State

    private enum Reaction { case pet, treat }

    private struct TouchState: Equatable {
        var pressed = false
        var stroking = false
        var tilt: CGPoint?
    }

    private var model: PuppyStageModel { explicitModel ?? environmentModel ?? .preview }
    private var actions: PuppyActions { explicitActions ?? environmentActions }
    private var reduceMotion: Bool { reduceMotionOverride || systemReduceMotion }
    private var isNight: Bool { colorScheme == .dark }
    private var isBreathing: Bool { isVisible && scenePhase == .active && !reduceMotion }

    private var expression: ClayExpression {
        if touch.stroking { return .cozy }
        return reaction == nil ? .idle : .happy
    }

    private var effectiveTilt: CGPoint {
        guard !reduceMotion else { return .zero }
        return touch.tilt ?? hoverTilt ?? motion.tilt
    }

    /// Squash on press, a happy stretch after a pet, both pivoting at the paws.
    private var squash: CGSize {
        guard !reduceMotion else { return CGSize(width: 1, height: 1) }
        if touch.pressed { return CGSize(width: 1.035, height: 0.95) }
        if expression == .happy { return CGSize(width: 1.015, height: 1.035) }
        return CGSize(width: 1, height: 1)
    }

    private var lean: Angle {
        !reduceMotion && !touch.pressed && expression == .happy ? .degrees(-1.5) : .zero
    }

    // MARK: Puppy

    private func puppy(side: CGFloat, tilt: CGPoint) -> some View {
        ZStack {
            ClayGroundShadow()
                .scaleEffect(x: 1 + abs(tilt.x) * 0.04, y: 1, anchor: clayPawAnchor)
                .offset(x: tilt.x * 2)

            breathing { breath in
                ClayPuppyFigure(
                    breed: model.breed,
                    expression: expression,
                    equipped: model.equipped,
                    accessoryParallax: CGSize(width: tilt.x * side * 0.006, height: tilt.y * side * 0.004)
                )
                .scaleEffect(x: squash.width * breath.width, y: squash.height * breath.height, anchor: clayPawAnchor)
                .rotationEffect(lean, anchor: clayPawAnchor)
            }
            .rotation3DEffect(.degrees(-tilt.y * 4), axis: (x: 1, y: 0, z: 0), anchor: clayPawAnchor, perspective: 0.5)
            .rotation3DEffect(.degrees(tilt.x * 7), axis: (x: 0, y: 1, z: 0), anchor: clayPawAnchor, perspective: 0.5)
            .rotationEffect(.degrees(tilt.x * 2), anchor: clayPawAnchor)
            .offset(x: tilt.x * 3)

            heart(side: side)
            if !reduceMotion { biscuit(side: side) }
        }
        .animation(reduceMotion ? nil : .spring(response: 0.22, dampingFraction: 0.5), value: touch.pressed)
        .animation(reduceMotion ? nil : .spring(response: 0.4, dampingFraction: 0.55), value: expression)
        .contentShape(RoundedRectangle(cornerRadius: side * 0.4, style: .continuous))
        .gesture(petGesture(side: side))
        .onContinuousHover(coordinateSpace: .local) { phase in
            switch phase {
            case let .active(location):
                hoverTilt = reduceMotion ? nil : Self.normalizedTilt(location, side: side)
            case .ended:
                hoverTilt = nil
            }
        }
        .focusable(interactions: .activate)
        .onKeyPress(keys: [.space, .return]) { _ in
            pet()
            return .handled
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Pet \(model.name)")
        .accessibilityHint("Your \(model.breed.displayName) puppy. Petting and treats are free.")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { pet() }
        .accessibilityAction(named: "Give a treat") { giveTreat() }
    }

    @ViewBuilder
    private func breathing<Content: View>(@ViewBuilder _ content: @escaping (CGSize) -> Content) -> some View {
        if reduceMotion {
            content(CGSize(width: 1, height: 1))
        } else {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !isBreathing)) { context in
                let seconds = context.date.timeIntervalSinceReferenceDate
                let phase = (1 - cos(seconds * 2 * .pi / 4)) / 2
                content(CGSize(width: 1 + 0.005 * phase, height: 1 + 0.012 * phase))
            }
        }
    }

    private func heart(side: CGFloat) -> some View {
        let visible = expression != .idle
        let settled = visible || reduceMotion
        return Image(systemName: "heart.fill")
            .font(.system(size: max(18, side * 0.085), weight: .bold))
            .foregroundStyle(ClayPalette.heart)
            .shadow(color: Color(red: 1, green: 0.95, blue: 0.87), radius: 1.5, y: 1)
            .opacity(visible ? 1 : 0)
            .scaleEffect(settled ? 1 : 0.94)
            .offset(y: settled ? 0 : side * 0.03)
            .position(x: side * 0.80, y: side * 0.15)
            .animation(reduceMotion ? nil : .spring(response: 0.22, dampingFraction: 0.7), value: visible)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// A free biscuit arcs in from the right and is gone in under half a second.
    private func biscuit(side: CGFloat) -> some View {
        let size = side * 0.19
        return ClayImageView(.treat, maxPixelSize: 240)
            .frame(width: size, height: size)
            .keyframeAnimator(initialValue: TreatFlight(), trigger: treatCount) { content, value in
                content
                    .scaleEffect(value.scale)
                    .rotationEffect(.degrees(value.rotation))
                    .offset(x: value.x * size, y: value.y * size)
                    .opacity(value.opacity)
            } keyframes: { _ in
                KeyframeTrack(\.x) {
                    MoveKeyframe(1.7)
                    CubicKeyframe(0.95, duration: 0.18)
                    CubicKeyframe(0, duration: 0.27)
                }
                KeyframeTrack(\.y) {
                    MoveKeyframe(1.0)
                    CubicKeyframe(-0.4, duration: 0.18)
                    CubicKeyframe(0, duration: 0.27)
                }
                KeyframeTrack(\.rotation) {
                    MoveKeyframe(25)
                    CubicKeyframe(-12, duration: 0.18)
                    CubicKeyframe(0, duration: 0.27)
                }
                KeyframeTrack(\.opacity) {
                    MoveKeyframe(0)
                    LinearKeyframe(1, duration: 0.16)
                    LinearKeyframe(1, duration: 0.2)
                    LinearKeyframe(0, duration: 0.09)
                }
                KeyframeTrack(\.scale) {
                    MoveKeyframe(1)
                    LinearKeyframe(1, duration: 0.36)
                    LinearKeyframe(0.9, duration: 0.09)
                }
            }
            .position(x: side * 0.405, y: side * 0.445)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private func petGesture(side: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .updating($touch) { value, state, _ in
                state.pressed = true
                if !state.stroking, hypot(value.translation.width, value.translation.height) >= 10 {
                    state.stroking = true
                }
                if state.stroking { state.tilt = Self.normalizedTilt(value.location, side: side) }
            }
            .onEnded { _ in pet() }
    }

    nonisolated private static func normalizedTilt(_ location: CGPoint, side: CGFloat) -> CGPoint {
        guard side > 0 else { return .zero }
        return CGPoint(
            x: ParallaxMotion.clamp(location.x / side * 2 - 1),
            y: ParallaxMotion.clamp(location.y / side * 2 - 1)
        )
    }

    // MARK: Chrome

    private var topBar: some View {
        ClayGlassCluster(spacing: 10) {
            HStack(alignment: .center) {
                breedSwitcher
                Spacer(minLength: 12)
                pawsBadge
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
    }

    private var breedSwitcher: some View {
        Menu {
            Picker("Coat", selection: Binding(get: { model.breed }, set: { selectBreed($0) })) {
                ForEach(ClayBreed.allCases) { breed in
                    Text(breed.displayName).tag(breed)
                }
            }
            .pickerStyle(.inline)
            Divider()
            Button {
                draftName = model.name
                isRenaming = true
            } label: {
                Label("Rename…", systemImage: "pencil")
            }
        } label: {
            HStack(spacing: 8) {
                ClayFaceAvatar(breed: model.breed, size: 30)
                Text(model.name)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(.secondary)
            }
            .foregroundStyle(.primary)
            .padding(.leading, 6)
            .padding(.trailing, 14)
            .padding(.vertical, 6)
            .frame(minHeight: 44)
            .contentShape(Capsule())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .clayGlass(Capsule())
        .accessibilityLabel("\(model.name), \(model.breed.displayName)")
        .accessibilityHint("Change coat or name")
    }

    private var pawsBadge: some View {
        Button {
            isStyleSheetPresented = true
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "pawprint.fill")
                    .foregroundStyle(ClayPalette.paw)
                Text(model.pawsBalance, format: .number)
                    .monospacedDigit()
                    .contentTransition(.numericText(value: Double(model.pawsBalance)))
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(minHeight: 44)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .clayGlass(Capsule())
        .animation(.snappy, value: model.pawsBalance)
        .accessibilityLabel("\(model.pawsBalance) paws")
        .accessibilityHint("Opens the wardrobe")
    }

    private var actionBar: some View {
        ClayGlassCluster(spacing: 10) {
            HStack(spacing: 10) {
                ClayGlassPill("Pet", accessibilityLabel: "Pet \(model.name)", action: { pet() }) {
                    Image(systemName: "heart.fill").foregroundStyle(ClayPalette.heart)
                }
                ClayGlassPill("Treat", accessibilityLabel: "Give \(model.name) a free treat", action: { giveTreat() }) {
                    ClayImageView(.treat, maxPixelSize: 96).frame(width: 22, height: 22)
                }
                ClayGlassPill("Style", accessibilityLabel: "Style, \(model.pawsBalance) paws", action: { isStyleSheetPresented = true }) {
                    Image(systemName: "tshirt.fill").foregroundStyle(ClayPalette.paw)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 16)
    }

    // MARK: Actions

    private func pet() {
        petCount += 1
        react(.pet)
        actions.didPet()
        announce("\(model.name) loves being petted")
    }

    private func giveTreat() {
        treatCount += 1
        react(.treat)
        actions.didGiveTreat()
        announce("\(model.name) enjoyed the biscuit")
    }

    private func react(_ kind: Reaction) {
        reaction = kind
        reactionID += 1
    }

    private func selectBreed(_ breed: ClayBreed) {
        guard breed != model.breed else { return }
        actions.selectBreed(breed.coreBreed)
    }

    private func announce(_ message: String) {
        AccessibilityNotification.Announcement(message).post()
    }

    private func updateMotion() {
        if isVisible && scenePhase == .active && !reduceMotion {
            motion.start()
        } else {
            motion.stop()
        }
    }
}

/// Animated values for the treat's flight, in multiples of the biscuit's size.
private struct TreatFlight {
    var x: Double = 0
    var y: Double = 0
    var rotation: Double = 0
    var opacity: Double = 0
    var scale: Double = 1
}

enum ClayPalette {
    static let heart = Color(red: 0.82, green: 0.20, blue: 0.29)
    static let paw = Color(red: 0.74, green: 0.45, blue: 0.22)
    static let lightRoom = Color(red: 0.92, green: 0.77, blue: 0.63)
    static let darkRoom = Color(red: 0.15, green: 0.10, blue: 0.07)
}

/// Platform-appropriate feedback. `impact` is iOS-only; the Mac uses trackpad feedback.
enum ClayHaptics {
    static var pet: SensoryFeedback {
        #if os(iOS)
        return .impact(flexibility: .soft, intensity: 0.7)
        #else
        return .alignment
        #endif
    }

    static var stroke: SensoryFeedback {
        #if os(iOS)
        return .impact(flexibility: .soft, intensity: 0.4)
        #else
        return .alignment
        #endif
    }

    static var treat: SensoryFeedback {
        #if os(iOS)
        return .impact(flexibility: .solid, intensity: 0.5)
        #else
        return .levelChange
        #endif
    }

    static var unlock: SensoryFeedback {
        #if os(iOS)
        return .success
        #else
        return .levelChange
        #endif
    }
}

#Preview("Stage") {
    PuppyHomeStageView(model: .preview)
}
