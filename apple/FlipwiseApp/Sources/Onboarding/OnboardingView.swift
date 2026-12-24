import SwiftUI
import FlipwiseCore

/// Calm, crisp first run: what Flipwise does, how rating works, a daily pace,
/// the optional puppy, then straight into the library.
struct OnboardingView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @AppStorage("flipwise.onboarded") private var onboarded = false

    @State private var step = 0
    @State private var pace = 20
    @State private var puppy = true

    private let stepCount = 4
    private var reduceMotion: Bool { systemReduceMotion || model.reduceMotionOverride }

    var body: some View {
        ZStack {
            HeroMeshGradientView(palette: .ocean, softGrain: true)
                .ignoresSafeArea()
            Color.black.opacity(0.12).ignoresSafeArea()

            VStack(spacing: 0) {
                HStack {
                    StepDots(count: stepCount, current: step)
                    Spacer()
                    if step < stepCount - 1 {
                        Button("Skip") { finish() }
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white.opacity(0.85))
                            .frame(minWidth: 44, minHeight: 44)
                            .buttonStyle(.fwPressable)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.top, 12)

                Spacer(minLength: 12)

                Group {
                    switch step {
                    case 0: welcome
                    case 1: ratings
                    case 2: paceStep
                    default: companion
                    }
                }
                .id(step)
                .transition(reduceMotion
                    ? .opacity
                    : .asymmetric(
                        insertion: .move(edge: .trailing).combined(with: .opacity),
                        removal: .move(edge: .leading).combined(with: .opacity)
                    ))
                .frame(maxWidth: 520)
                .padding(.horizontal, 24)

                Spacer(minLength: 12)

                FWGlassContainer(spacing: 12) {
                    HStack(spacing: 12) {
                        if step > 0 {
                            Button {
                                advance(-1)
                            } label: {
                                Image(systemName: "chevron.left")
                                    .font(.headline)
                                    .foregroundStyle(.white)
                                    .frame(width: 52, height: 52)
                                    .contentShape(Circle())
                            }
                            .buttonStyle(.fwPressable)
                            .fwGlass(.clear, in: Circle(), interactive: true)
                            .accessibilityLabel("Back")
                        }
                        Button {
                            if step < stepCount - 1 { advance(1) } else { finish() }
                        } label: {
                            Text(step < stepCount - 1 ? "Continue" : "Get started")
                                .font(.headline)
                                .foregroundStyle(.white)
                                .frame(maxWidth: .infinity, minHeight: 52)
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.fwPressable)
                        .fwGlassCapsule(.clear, interactive: true, tint: .white.opacity(0.18))
                        .keyboardShortcut(.defaultAction)
                    }
                }
                .frame(maxWidth: 520)
                .padding(.horizontal, 24)
                .padding(.bottom, 20)
            }
        }
        .environment(\.colorScheme, .dark)
        .onAppear {
            pace = model.settings.dailyNewLimit
            puppy = model.gameModeEnabled
        }
        .interactiveDismissDisabled()
    }

    // MARK: Steps

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 18) {
            Image(systemName: "rectangle.on.rectangle.angled")
                .font(.system(size: 40, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 76, height: 76)
                .fwGlass(.clear, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .accessibilityHidden(true)
            Text("Remember what you study")
                .font(.system(size: 36, weight: .bold))
                .tracking(-0.8)
                .foregroundStyle(.white)
            Text("Flipwise shows each card right before you'd forget it, so a few minutes a day keeps a whole course fresh.")
                .font(.title3)
                .foregroundStyle(.white.opacity(0.85))
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var ratings: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Be honest, then rate")
                .font(.system(size: 32, weight: .bold))
                .tracking(-0.6)
                .foregroundStyle(.white)
            Text("Reveal the answer and say how it went. FSRS uses your rating to pick the next review.")
                .font(.body)
                .foregroundStyle(.white.opacity(0.85))
                .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 10) {
                ratingRow(.again, "Forgot it", "Back in a few minutes")
                ratingRow(.hard, "Recalled with effort", "A little sooner")
                ratingRow(.good, "Recalled it", "The usual gap")
                ratingRow(.easy, "Instant", "A longer gap")
            }
        }
    }

    private func ratingRow(_ rating: Rating, _ meaning: String, _ effect: String) -> some View {
        HStack(spacing: 12) {
            Text(StudySessionController.title(for: rating))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white)
                .frame(width: 64, height: 36)
                .fwGlass(in: RoundedRectangle(cornerRadius: FWRadius.rating, style: .continuous), tint: rating.tint.opacity(0.9))
            VStack(alignment: .leading, spacing: 1) {
                Text(meaning).font(.subheadline.weight(.medium)).foregroundStyle(.white)
                Text(effect).font(.caption).foregroundStyle(.white.opacity(0.7))
            }
            Spacer()
            Text("\(rating.rawValue)")
                .font(.caption.monospaced())
                .foregroundStyle(.white.opacity(0.6))
                .accessibilityLabel("Shortcut \(rating.rawValue)")
        }
        .accessibilityElement(children: .combine)
    }

    private var paceStep: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Pick a daily pace")
                .font(.system(size: 32, weight: .bold))
                .tracking(-0.6)
                .foregroundStyle(.white)
            Text("New cards per day. Reviews add up over the first weeks, so start gently. You can change this any time in Settings.")
                .font(.body)
                .foregroundStyle(.white.opacity(0.85))
                .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 10) {
                paceOption(10, "Gentle", "About 10 minutes a day")
                paceOption(20, "Steady", "About 20 minutes a day")
                paceOption(40, "Intensive", "Exam season")
            }
        }
    }

    private func paceOption(_ value: Int, _ title: String, _ detail: String) -> some View {
        let selected = pace == value
        return Button {
            withAnimation(FWMotion.disclosure) { pace = value }
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(title) · \(value) new")
                        .font(.headline)
                        .foregroundStyle(.white)
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.75))
                }
                Spacer()
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(.white.opacity(selected ? 1 : 0.5))
            }
            .padding(16)
            .frame(minHeight: 64)
            .contentShape(RoundedRectangle(cornerRadius: FWRadius.md))
        }
        .buttonStyle(.fwPressable)
        .fwGlass(.clear, in: RoundedRectangle(cornerRadius: FWRadius.md, style: .continuous), interactive: true, tint: selected ? Color.white.opacity(0.16) : nil)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var companion: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("A study buddy, if you like")
                .font(.system(size: 32, weight: .bold))
                .tracking(-0.6)
                .foregroundStyle(.white)
            Text("Reviews earn paws for your puppy's treats and outfits. It's purely for fun and never changes your schedule.")
                .font(.body)
                .foregroundStyle(.white.opacity(0.85))
                .fixedSize(horizontal: false, vertical: true)
            if puppy {
                GameBridge.breedPreview(model.puppy.breed)
                    .frame(height: 170)
                    .frame(maxWidth: .infinity)
                    .transition(.opacity.combined(with: .scale(scale: 0.95)))
            }
            Toggle(isOn: $puppy.animation(FWMotion.settle)) {
                Text("Puppy companion")
                    .font(.headline)
                    .foregroundStyle(.white)
            }
            .tint(FW.Rate.easyDot)
            .padding(16)
            .fwGlass(.clear, in: RoundedRectangle(cornerRadius: FWRadius.md, style: .continuous))
        }
    }

    // MARK: Flow

    private func advance(_ delta: Int) {
        withAnimation(reduceMotion ? .easeOut(duration: 0.2) : FWMotion.settle) {
            step = min(max(0, step + delta), stepCount - 1)
        }
    }

    private func finish() {
        let chosenPace = pace
        let chosenPuppy = puppy
        model.updateSettings { s in
            s.dailyNewLimit = chosenPace
            s.gameModeEnabled = chosenPuppy
        }
        onboarded = true
        dismiss()
        if model.decks.isEmpty {
            router.select(.subjects)
        }
    }
}

private struct StepDots: View {
    let count: Int
    let current: Int

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<count, id: \.self) { index in
                Capsule()
                    .fill(.white.opacity(index == current ? 1 : 0.35))
                    .frame(width: index == current ? 22 : 7, height: 7)
            }
        }
        .animation(FWMotion.settle, value: current)
        .accessibilityElement()
        .accessibilityLabel("Step \(current + 1) of \(count)")
    }
}
