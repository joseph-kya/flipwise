import SwiftUI
import FlipwiseCore

/// Immersive study session.
///
/// Layers (back to front): signature mesh backdrop → physical stacked deck of SOLID cards →
/// Liquid Glass HUD (close, progress ring, timer, menu) and glass rating tray.
struct StudySessionView: View {
    let launch: StudyLaunch

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @State private var controller: StudySessionController?

    var body: some View {
        ZStack {
            HeroMeshGradientView(palette: .ocean, softGrain: true)
                .ignoresSafeArea()
            // Calm the backdrop so the solid card reads first.
            Color.black.opacity(0.18).ignoresSafeArea()

            if let controller {
                StudySessionContent(controller: controller)
            }
        }
        .task {
            guard controller == nil else { return }
            let session = StudySessionController(launch: launch, model: model)
            session.reduceMotion = systemReduceMotion || model.reduceMotionOverride
            session.onDismiss = { dismiss() }
            controller = session
        }
        .focusedSceneValue(\.studySession, controller)
    }
}

private struct StudySessionContent: View {
    @Bindable var controller: StudySessionController
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        GeometryReader { proxy in
            let wide = proxy.size.width > 900
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    StudyHUD(controller: controller)
                        .environment(\.colorScheme, .dark) // glass chrome over the deep backdrop
                        .padding(.horizontal, 16)
                        .padding(.top, 8)

                    if controller.isComplete {
                        SessionCompleteView(controller: controller)
                            .environment(\.colorScheme, .dark)
                            .transition(.opacity.combined(with: .scale(scale: 0.96)))
                    } else {
                        CardStackView(controller: controller)
                            .padding(.horizontal, wide ? 40 : 18)
                            .padding(.vertical, 16)
                            .frame(maxWidth: 760)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)

                        RatingTray(controller: controller)
                            .environment(\.colorScheme, .dark)
                            .padding(.horizontal, 16)
                            .padding(.bottom, 12)
                            .frame(maxWidth: 760)
                    }
                }
                .frame(maxWidth: .infinity)

                // Statistics move into a 300pt sidebar on wide layouts (docs §4).
                if wide && !controller.isComplete {
                    SessionStatsSidebar(controller: controller)
                        .environment(\.colorScheme, .dark)
                        .frame(width: 300)
                        .padding(.trailing, 16)
                        .padding(.vertical, 16)
                        .transition(.move(edge: .trailing).combined(with: .opacity))
                }
            }
        }
        .animation(FWMotion.settle, value: controller.isComplete)
        .fwHaptic(
            trigger: RatingTrigger(count: controller.ratingEvent, rating: controller.lastRating?.rawValue ?? 0),
            enabled: model.hapticsEnabled
        ) { trigger in
            trigger.rating == 0 ? nil : FWHaptic.rate(trigger.rating)
        }
        .fwHaptic(.flip, trigger: controller.isFlipped, enabled: model.hapticsEnabled)
        .fwHaptic(.undo, trigger: controller.undoEvent, enabled: model.hapticsEnabled)
        .fwHaptic(.success, trigger: controller.isComplete, enabled: model.hapticsEnabled)
        .sheet(isPresented: $controller.isEditing) {
            if let card = controller.currentCard {
                CardEditorSheet(mode: .edit(card)) { saved in
                    controller.replaceCurrent(with: saved)
                }
            }
        }
        .sheet(isPresented: $controller.isShowingOptions) {
            StudyOptionsSheet(options: controller.options) { options in
                controller.apply(options: options)
            }
            .presentationDetents([.medium, .large])
        }
        .confirmationDialog("End this session?", isPresented: $controller.isConfirmingEnd, titleVisibility: .visible) {
            Button("End Session", role: .destructive) { dismiss() }
            Button("Keep Studying", role: .cancel) {}
        } message: {
            Text("Your \(plural(controller.completed, "review")) so far are saved.")
        }
        .onAppear { controller.onDismiss = { dismiss() } }
    }
}

/// Value-typed haptic trigger: which rating, and a counter so repeats still fire.
private struct RatingTrigger: Equatable, Sendable {
    let count: Int
    let rating: Int
}

// MARK: - HUD (Liquid Glass chrome)

private struct StudyHUD: View {
    @Bindable var controller: StudySessionController
    @Namespace private var glass

    var body: some View {
        FWGlassContainer(spacing: 10) {
            HStack(spacing: 10) {
                Button {
                    controller.requestDismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 44, height: 44)
                        .contentShape(Circle())
                }
                .buttonStyle(.fwPressable)
                .fwGlass(in: Circle(), interactive: true)
                .fwGlassID("close", in: glass)
                .accessibilityLabel("End session")
                .keyboardShortcut(.cancelAction)

                HStack(spacing: 10) {
                    ProgressRing(progress: controller.progress, lineWidth: 3.5, tint: .white, track: .white.opacity(0.22))
                        .frame(width: 22, height: 22)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(controller.title)
                            .font(.footnote.weight(.semibold))
                            .lineLimit(1)
                        Text(controller.isComplete ? "Done" : "\(controller.remaining) left")
                            .font(.caption2)
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                            .contentTransition(.numericText(value: Double(controller.remaining)))
                    }
                }
                .padding(.horizontal, 14)
                .frame(height: 44)
                .fwGlassCapsule()
                .fwGlassID("progress", in: glass)
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(controller.completed) of \(controller.total) cards done")

                Spacer(minLength: 0)

                if controller.isCatchUp {
                    GlassBadge("Catch-up", systemImage: "bolt.fill", tint: FW.Rate.hardDot)
                        .fwGlassID("mode", in: glass)
                }

                if controller.canUndo {
                    Button {
                        controller.undo()
                    } label: {
                        Image(systemName: "arrow.uturn.backward")
                            .font(.system(size: 15, weight: .semibold))
                            .frame(width: 44, height: 44)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.fwPressable)
                    .fwGlass(in: Circle(), interactive: true)
                    .fwGlassID("undo", in: glass)
                    .accessibilityLabel("Undo last rating")
                    .keyboardShortcut("z", modifiers: .command)
                    .transition(.scale.combined(with: .opacity))
                }

                SessionMenu(controller: controller)
                    .fwGlassID("menu", in: glass)
            }
        }
        .animation(FWMotion.settle, value: controller.canUndo)
    }
}

private struct SessionMenu: View {
    @Bindable var controller: StudySessionController

    var body: some View {
        Menu {
            Button {
                controller.isEditing = true
            } label: {
                Label("Edit Card", systemImage: "pencil")
            }
            .disabled(controller.currentCard == nil)

            Menu {
                ForEach(CardFlag.allCases, id: \.rawValue) { flag in
                    Button {
                        controller.setFlag(flag)
                    } label: {
                        Label(flag.label, systemImage: flag == .none ? "flag.slash" : "flag.fill")
                    }
                }
            } label: {
                Label("Flag", systemImage: "flag")
            }
            .disabled(controller.currentCard == nil)

            Button {
                controller.buryCurrent()
            } label: {
                Label("Bury Until Tomorrow", systemImage: "moon.zzz")
            }
            .disabled(controller.currentCard == nil)

            Button(role: .destructive) {
                controller.suspendCurrent()
            } label: {
                Label("Suspend Card", systemImage: "pause.circle")
            }
            .disabled(controller.currentCard == nil)

            Divider()

            Button {
                controller.isShowingOptions = true
            } label: {
                Label("Study Options…", systemImage: "slider.horizontal.3")
            }
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 16, weight: .semibold))
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fwGlass(in: Circle(), interactive: true)
        .accessibilityLabel("Card actions")
    }
}

// MARK: - Physical card stack

private struct CardStackView: View {
    @Bindable var controller: StudySessionController
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @State private var drag: CGSize = .zero

    private var reduceMotion: Bool { systemReduceMotion || model.reduceMotionOverride }

    var body: some View {
        let cards = controller.upcoming
        ZStack {
            ForEach(Array(cards.enumerated().reversed()), id: \.element.id) { index, card in
                let isTop = index == 0
                FlashcardView(
                    card: card,
                    deckName: controller.deckName(for: card),
                    isFlipped: isTop && controller.isFlipped,
                    isTop: isTop,
                    reduceMotion: reduceMotion
                )
                // Depth: each card behind sits lower, smaller and dimmer, like a physical deck.
                .scaleEffect(isTop ? 1 : 1 - CGFloat(index) * 0.045, anchor: .bottom)
                .offset(y: isTop ? 0 : CGFloat(index) * 14)
                .opacity(index > 2 ? 0 : 1)
                .offset(isTop ? drag : .zero)
                .rotationEffect(.degrees(isTop ? Double(drag.width) / 22 : 0), anchor: .bottom)
                .zIndex(Double(10 - index))
                .allowsHitTesting(isTop)
                .gesture(swipe, including: isTop ? .all : .subviews)
                .onTapGesture { if isTop { controller.flip() } }
                .transition(exitTransition)
                .accessibilityAction(named: "Show answer") { controller.flip() }
            }
        }
        .animation(reduceMotion ? .easeOut(duration: 0.2) : FWMotion.settle, value: cards.map(\.id))
    }

    /// Outgoing cards leave the deck in the rating's direction, clipped to the deck bounds.
    private var exitTransition: AnyTransition {
        if reduceMotion { return .opacity }
        let edge: Edge = switch controller.exitDirection {
        case .left: .leading
        case .right: .trailing
        case .up: .top
        }
        return .asymmetric(
            insertion: .opacity.combined(with: .scale(scale: 0.92, anchor: .bottom)),
            removal: .move(edge: edge).combined(with: .opacity)
        )
    }

    /// After reveal: swipe left = Again, right = Good. Velocity is projected so a flick commits.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                guard controller.isFlipped, !reduceMotion else { return }
                drag = CGSize(width: value.translation.width, height: value.translation.height * 0.25)
            }
            .onEnded { value in
                guard controller.isFlipped else { drag = .zero; return }
                // Apple's projection: v/1000 · d/(1−d), d ≈ 0.998
                let projected = value.translation.width + value.velocity.width / 1000 * 0.998 / 0.002
                if projected < -220 {
                    drag = .zero
                    controller.rate(.again)
                } else if projected > 220 {
                    drag = .zero
                    controller.rate(.good)
                } else {
                    withAnimation(.interpolatingSpring(stiffness: 260, damping: 22, initialVelocity: 0)) {
                        drag = .zero
                    }
                }
            }
    }
}

/// A single SOLID flashcard with a 3D flip. Reading content never sits on glass.
private struct FlashcardView: View {
    let card: Card
    let deckName: String?
    let isFlipped: Bool
    let isTop: Bool
    let reduceMotion: Bool

    var body: some View {
        let isCloze = RichTextParser.containsCloze(card.front)
        ZStack {
            face {
                VStack(alignment: .leading, spacing: 16) {
                    cardMeta(label: "Question")
                    Spacer(minLength: 0)
                    RichCardContentView(text: card.front, cloze: isCloze ? .question : .none)
                    Spacer(minLength: 0)
                    if isTop {
                        Text("Tap or press Space to reveal")
                            .font(.footnote)
                            .foregroundStyle(FW.labelTertiary)
                            .frame(maxWidth: .infinity)
                    }
                }
            }
            .opacity(isFlipped ? 0 : 1)
            .rotation3DEffect(.degrees(reduceMotion ? 0 : (isFlipped ? 180 : 0)), axis: (0, 1, 0), perspective: 0.45)

            face {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        cardMeta(label: "Answer")
                        // The question stays in place on reveal (docs §6), quietly above the answer.
                        RichCardContentView(
                            text: card.front,
                            cloze: isCloze ? .answer : .none,
                            baseFont: isCloze ? .fwCardText : .title3,
                            color: isCloze ? FW.label : FW.labelSecondary
                        )
                        if !isCloze || !card.back.isEmpty {
                            Rectangle().fill(FW.separator).frame(height: 1)
                            RichCardContentView(text: card.back)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            .opacity(isFlipped ? 1 : 0)
            .rotation3DEffect(.degrees(reduceMotion ? 0 : (isFlipped ? 0 : -180)), axis: (0, 1, 0), perspective: 0.45)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(isFlipped ? "Answer" : "Question")
    }

    private func face<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(FW.surface, in: RoundedRectangle(cornerRadius: FWRadius.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: FWRadius.lg, style: .continuous)
                    .strokeBorder(FW.edge, lineWidth: 1)
            )
            .shadow(color: .black.opacity(isTop ? 0.28 : 0.16), radius: isTop ? 24 : 10, x: 0, y: isTop ? 14 : 6)
    }

    private func cardMeta(label: String) -> some View {
        HStack(spacing: 8) {
            if let deckName {
                SubjectTile(id: card.deckId, name: deckName, size: 22)
                Text(deckName)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(FW.labelSecondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if card.flag != .none {
                Image(systemName: "flag.fill")
                    .font(.footnote)
                    .foregroundStyle(card.flag.color)
                    .accessibilityLabel("\(card.flag.label) flag")
            }
            Text(card.state == .new ? "New" : label)
                .font(.caption.weight(.semibold))
                .foregroundStyle(card.state == .new ? FW.accent : FW.labelTertiary)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(card.state == .new ? FW.accentTint : FW.fill, in: Capsule())
        }
    }
}

// MARK: - Rating tray

private struct RatingTray: View {
    @Bindable var controller: StudySessionController

    var body: some View {
        Group {
            if !controller.isFlipped {
                Button {
                    controller.flip()
                } label: {
                    Text("Show answer")
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 52)
                }
                .fwGlassButtonStyle(prominent: true, tint: FW.Rate.goodDot)
                .controlSize(.large)
                .keyboardShortcut(.space, modifiers: [])
                .transition(.opacity)
            } else if controller.isCatchUp {
                HStack(spacing: 10) {
                    catchUpButton(knew: false)
                    catchUpButton(knew: true)
                }
                .transition(.opacity.combined(with: .move(edge: .bottom)))
            } else {
                RatingButtonsView(intervals: controller.intervalLabels(), enabled: controller.canRate) { rating in
                    controller.rate(rating)
                }
                .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .animation(FWMotion.disclosure, value: controller.isFlipped)
    }

    private func catchUpButton(knew: Bool) -> some View {
        let tint = knew ? FW.Rate.easyDot : FW.Rate.againDot
        return Button {
            controller.answerCatchUp(knew: knew)
        } label: {
            Label(knew ? "Knew it" : "Didn't know", systemImage: knew ? "checkmark" : "xmark")
                .font(.headline)
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity, minHeight: 56)
                .contentShape(RoundedRectangle(cornerRadius: FWRadius.rating))
        }
        .buttonStyle(.fwPressable)
        .fwGlass(in: RoundedRectangle(cornerRadius: FWRadius.rating, style: .continuous), interactive: true, tint: tint.opacity(0.85))
        .keyboardShortcut(knew ? "2" : "1", modifiers: [])
    }
}

/// Again (coral) · Hard (amber) · Good (blue) · Easy (emerald), each with its live FSRS interval.
struct RatingButtonsView: View {
    let intervals: [Rating: String]
    var enabled: Bool = true
    let rate: (Rating) -> Void

    var body: some View {
        FWGlassContainer(spacing: 8) {
            HStack(spacing: 8) {
                ForEach(Rating.allCases, id: \.rawValue) { rating in
                    Button {
                        rate(rating)
                    } label: {
                        VStack(spacing: 3) {
                            Text(StudySessionController.title(for: rating))
                                .font(.subheadline.weight(.semibold))
                            Text(intervals[rating] ?? " ")
                                .font(.caption.weight(.medium))
                                .monospacedDigit()
                                .opacity(0.85)
                        }
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 58)
                        .contentShape(RoundedRectangle(cornerRadius: FWRadius.rating))
                    }
                    .buttonStyle(.fwPressable)
                    .fwGlass(
                        in: RoundedRectangle(cornerRadius: FWRadius.rating, style: .continuous),
                        interactive: true,
                        tint: rating.tint.opacity(0.9)
                    )
                    .keyboardShortcut(KeyEquivalent(Character(String(rating.rawValue))), modifiers: [])
                    .accessibilityLabel(StudySessionController.title(for: rating))
                    .accessibilityValue(intervals[rating].map { "Next review in \($0)" } ?? "")
                    .accessibilityHint("Shortcut \(rating.rawValue)")
                    .disabled(!enabled)
                }
            }
        }
    }
}

// MARK: - Wide-layout statistics

private struct SessionStatsSidebar: View {
    @Bindable var controller: StudySessionController

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("This session")
                .font(.headline)
            HStack {
                stat(value: "\(controller.completed)", label: "Done")
                stat(value: "\(controller.remaining)", label: "Left")
                stat(value: controller.reviewedCount == 0 ? "–" : controller.recallRate.formatted(.percent.precision(.fractionLength(0))), label: "Recall")
            }
            Divider().opacity(0.4)
            ForEach(Rating.allCases, id: \.rawValue) { rating in
                HStack {
                    Circle().fill(rating.tint).frame(width: 8, height: 8)
                    Text(StudySessionController.title(for: rating)).font(.subheadline)
                    Spacer()
                    Text("\(controller.tally[rating] ?? 0)")
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .contentTransition(.numericText())
                }
            }
            Spacer()
            VStack(alignment: .leading, spacing: 6) {
                Text("Shortcuts").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text("Space  reveal\n1–4  rate\n⌘Z  undo\n⌘E  edit card")
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
            }
        }
        .padding(20)
        .frame(maxHeight: .infinity, alignment: .top)
        .fwGlass(in: RoundedRectangle(cornerRadius: FWRadius.lg, style: .continuous))
    }

    private func stat(value: String, label: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .font(.title2.weight(.semibold))
                .monospacedDigit()
                .contentTransition(.numericText())
            Text(label).font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Contract type presentation helpers

extension Rating {
    var tint: Color {
        switch self {
        case .again: FW.Rate.againDot
        case .hard: FW.Rate.hardDot
        case .good: FW.Rate.goodDot
        case .easy: FW.Rate.easyDot
        }
    }
}

extension CardFlag {
    var label: String {
        switch self {
        case .none: "No Flag"
        case .red, .orange, .green, .blue, .purple, .turquoise, .violet: displayName
        }
    }

    var color: Color {
        switch self {
        case .none: FW.labelTertiary
        case .red: Color(hex: 0xFF3B30)
        case .orange: Color(hex: 0xFF9500)
        case .green: Color(hex: 0x34C759)
        case .blue: Color(hex: 0x007AFF)
        case .purple: Color(hex: 0xFF2D55)     // Pink (Anki/web flag 5)
        case .turquoise: Color(hex: 0x32ADE6)  // Turquoise (flag 6)
        case .violet: Color(hex: 0xAF52DE)     // Purple (flag 7)
        }
    }
}
