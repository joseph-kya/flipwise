import SwiftUI
import FlipwiseCore

/// Session complete: a calm celebration over the signature backdrop, with honest numbers.
struct SessionCompleteView: View {
    @Bindable var controller: StudySessionController
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @State private var appeared = false

    private var reduceMotion: Bool { systemReduceMotion || model.reduceMotionOverride }

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                Spacer(minLength: 24)

                ZStack {
                    Circle()
                        .fill(.white.opacity(0.12))
                        .frame(width: 112, height: 112)
                        .scaleEffect(appeared ? 1 : 0.6)
                    Image(systemName: controller.reviewedCount == 0 ? "checkmark" : "sparkles")
                        .font(.system(size: 44, weight: .semibold))
                        .foregroundStyle(.white)
                        .symbolEffect(.bounce, options: .nonRepeating, value: appeared)
                }
                .accessibilityHidden(true)

                VStack(spacing: 8) {
                    Text(controller.reviewedCount == 0 ? "All caught up" : "Session complete")
                        .font(.system(size: 34, weight: .bold))
                        .tracking(-0.6)
                        .foregroundStyle(.white)
                    Text(summaryLine)
                        .font(.body)
                        .foregroundStyle(.white.opacity(0.8))
                        .multilineTextAlignment(.center)
                }

                if controller.reviewedCount > 0 {
                    HStack(spacing: 10) {
                        tile(value: "\(controller.reviewedCount)", label: "Reviewed")
                        tile(value: controller.recallRate.formatted(.percent.precision(.fractionLength(0))), label: "Recall")
                        tile(value: formatDuration(ms: controller.studiedMs), label: "Time")
                    }
                    .frame(maxWidth: 520)

                    ratingBar
                        .frame(maxWidth: 520)
                }

                if model.gameModeEnabled {
                    GameBridge.companionPreview(model: model)
                        .frame(maxWidth: 520)
                        .frame(height: 180)
                        .accessibilityLabel("Your puppy")
                }

                FWGlassContainer(spacing: 12) {
                    VStack(spacing: 12) {
                        Button {
                            dismiss()
                        } label: {
                            Text("Done")
                                .font(.headline)
                                .frame(maxWidth: .infinity, minHeight: 50)
                        }
                        .fwGlassButtonStyle(prominent: true, tint: FW.Rate.goodDot)
                        .keyboardShortcut(.defaultAction)

                        if model.cards.contains(where: { model.isEligible($0) }) {
                            Button {
                                var options = controller.options
                                options.mode = .cram
                                controller.apply(options: options)
                            } label: {
                                Text("Keep practising")
                                    .font(.headline)
                                    .frame(maxWidth: .infinity, minHeight: 50)
                            }
                            .fwGlassButtonStyle()
                        }
                    }
                }
                .frame(maxWidth: 420)

                Spacer(minLength: 24)
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .onAppear {
            withAnimation(reduceMotion ? .easeOut(duration: 0.2) : FWMotion.pop) { appeared = true }
        }
    }

    private var summaryLine: String {
        guard controller.reviewedCount > 0 else {
            return "Nothing is due right now. New reviews will appear as cards come due."
        }
        let next = model.dueTodayCount
        return next > 0
            ? "\(plural(next, "card")) still due today."
            : "Everything due today is done. See you tomorrow."
    }

    private func tile(value: String, label: String) -> some View {
        VStack(spacing: 4) {
            Text(value)
                .font(.title2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(.white)
            Text(label)
                .font(.caption)
                .foregroundStyle(.white.opacity(0.7))
        }
        .frame(maxWidth: .infinity, minHeight: 76)
        .fwGlass(.clear, in: RoundedRectangle(cornerRadius: FWRadius.md, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    /// Proportional bar of ratings; each segment labelled for VoiceOver.
    private var ratingBar: some View {
        let total = max(1, controller.reviewedCount)
        return VStack(alignment: .leading, spacing: 8) {
            GeometryReader { proxy in
                HStack(spacing: 2) {
                    ForEach(Rating.allCases, id: \.rawValue) { rating in
                        let count = controller.tally[rating] ?? 0
                        if count > 0 {
                            Rectangle()
                                .fill(rating.tint)
                                .frame(width: max(4, proxy.size.width * CGFloat(count) / CGFloat(total) - 2))
                        }
                    }
                }
                .clipShape(Capsule())
            }
            .frame(height: 10)
            HStack(spacing: 14) {
                ForEach(Rating.allCases, id: \.rawValue) { rating in
                    HStack(spacing: 5) {
                        Circle().fill(rating.tint).frame(width: 7, height: 7)
                        Text("\(StudySessionController.title(for: rating)) \(controller.tally[rating] ?? 0)")
                            .font(.caption)
                            .monospacedDigit()
                            .foregroundStyle(.white.opacity(0.8))
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}
