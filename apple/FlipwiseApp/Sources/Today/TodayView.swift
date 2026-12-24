import SwiftUI
import FlipwiseCore

/// Today answers "What's due?" first: the count and Study action get the most space,
/// then the queue by subject and the last seven study days (docs/DESIGN.md §1).
struct TodayView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    var body: some View {
        GeometryReader { proxy in
            let compact = proxy.size.width < 700
            ScrollView {
                VStack(alignment: .leading, spacing: FWSpace.section) {
                    TodayHeader()

                    DueHeroCard(compact: compact)

                    if model.gameModeEnabled {
                        PuppyStageCard()
                    }

                    if model.decks.isEmpty {
                        EmptyLibraryCard()
                    } else if compact {
                        DueBySubjectSection()
                        RecentActivitySection()
                    } else {
                        HStack(alignment: .top, spacing: FWSpace.s6) {
                            DueBySubjectSection()
                                .frame(maxWidth: .infinity)
                            RecentActivitySection()
                                .frame(width: min(380, proxy.size.width * 0.4))
                        }
                    }
                }
                .padding(.top, FWSpace.s2)
                .padding(.bottom, FWSpace.s8)
                .fwReadableContainer(compact: compact)
            }
            .scrollIndicators(.hidden)
        }
        .fwCanvas()
        .navigationTitle("Today")
        #if os(iOS)
        .toolbar(.hidden, for: .navigationBar)
        #endif
        .refreshable { await model.syncNow() }
    }
}

// MARK: - Header

private struct TodayHeader: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(model.now, format: .dateTime.weekday(.wide).day().month(.wide))
                    .font(.fwMeta.weight(.semibold))
                    .foregroundStyle(FW.labelSecondary)
                    .textCase(.uppercase)
                Text("Today")
                    .font(.fwPageTitle)
                    .tracking(-0.6)
                    .foregroundStyle(FW.label)
                    .accessibilityAddTraits(.isHeader)
            }
            Spacer(minLength: 8)
            StreakPill(streak: model.insights.currentStreak, studiedToday: model.insights.totalReviewedToday > 0)
            #if os(iOS)
            Button {
                router.isQuickSearchPresented = true
            } label: {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(FW.label)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.fwPressable)
            .fwGlass(in: Circle(), interactive: true)
            .accessibilityLabel("Search cards")
            #endif
        }
        .padding(.top, FWSpace.s2)
    }
}

/// Streak status pill. Solid (it sits on the canvas), paired with a word, not colour alone.
struct StreakPill: View {
    let streak: Int
    let studiedToday: Bool

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "flame.fill")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(studiedToday ? FW.Rate.hardDot : FW.labelTertiary)
                .symbolEffect(.bounce, options: .nonRepeating, value: studiedToday)
            Text(streak == 0 ? "No streak" : "\(streak) day\(streak == 1 ? "" : "s")")
                .font(.footnote.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(FW.label)
                .contentTransition(.numericText(value: Double(streak)))
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 32)
        .background(FW.surface, in: Capsule(style: .continuous))
        .overlay(Capsule(style: .continuous).strokeBorder(FW.edge, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(streak == 0 ? "No current streak" : "\(streak) day streak")
    }
}

// MARK: - Due hero (the one place the signature gradient lives on Today)

private struct DueHeroCard: View {
    let compact: Bool
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var showsOptions = false

    var body: some View {
        let queue = model.queue()
        let due = queue.count
        let reviews = queue.filter { $0.state != .new }.count
        let fresh = due - reviews

        VStack(alignment: .leading, spacing: compact ? 18 : 22) {
            HStack {
                Label(due > 0 ? "Due today" : "Today", systemImage: due > 0 ? "rectangle.stack.fill" : "checkmark.seal.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white.opacity(0.85))
                Spacer()
                syncBadge
            }

            if due > 0 {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(due)")
                        .font(.fwHeroCount)
                        .foregroundStyle(.white)
                        .contentTransition(.numericText(value: Double(due)))
                        .accessibilityLabel(plural(due, "card") + " due")
                    Text(breakdown(reviews: reviews, fresh: fresh))
                        .font(.body)
                        .foregroundStyle(.white.opacity(0.82))
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text("All caught up")
                        .font(.system(size: 34, weight: .bold))
                        .tracking(-0.6)
                        .foregroundStyle(.white)
                    Text(model.cards.isEmpty
                         ? "Add a deck to start learning."
                         : "\(plural(model.cards.count, "card")) in your library. Next reviews arrive as they come due.")
                        .font(.body)
                        .foregroundStyle(.white.opacity(0.82))
                }
            }

            FWGlassContainer(spacing: 10) {
                HStack(spacing: 10) {
                    if due > 0 {
                        Button {
                            router.startStudy(.all())
                        } label: {
                            Label("Start study", systemImage: "play.fill")
                                .font(.headline)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 22)
                                .frame(minHeight: 50)
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.fwPressable)
                        .fwGlassCapsule(.clear, interactive: true, tint: .white.opacity(0.16))
                        .keyboardShortcut(.return, modifiers: .command)
                    } else if !model.cards.isEmpty {
                        Button {
                            var options = StudyOptions.default
                            options.mode = .cram
                            router.startStudy(.all(options: options))
                        } label: {
                            Label("Practise anyway", systemImage: "arrow.triangle.2.circlepath")
                                .font(.headline)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 20)
                                .frame(minHeight: 50)
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.fwPressable)
                        .fwGlassCapsule(.clear, interactive: true)
                    } else {
                        Button {
                            router.select(.subjects)
                        } label: {
                            Label("Open library", systemImage: "square.stack.3d.up")
                                .font(.headline)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 20)
                                .frame(minHeight: 50)
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.fwPressable)
                        .fwGlassCapsule(.clear, interactive: true)
                    }

                    if hasBacklog {
                        Button {
                            var options = StudyOptions.default
                            options.mode = .catchUp
                            router.startStudy(.all(options: options))
                        } label: {
                            Image(systemName: "bolt.fill")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(.white)
                                .frame(width: 50, height: 50)
                                .contentShape(Circle())
                        }
                        .buttonStyle(.fwPressable)
                        .fwGlass(.clear, in: Circle(), interactive: true)
                        .accessibilityLabel("Quick catch-up")
                        .help("Quick catch-up on overdue cards")
                    }
                }
            }
        }
        .padding(compact ? 22 : 28)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            HeroMeshGradientView(palette: .ocean, leadingScrim: true)
        }
        .clipShape(RoundedRectangle(cornerRadius: FWRadius.lg, style: .continuous))
        // Crisp hairline frame, no outer glow halo (docs §7).
        .overlay(
            RoundedRectangle(cornerRadius: FWRadius.lg, style: .continuous)
                .strokeBorder(.white.opacity(0.14), lineWidth: 1)
        )
        .environment(\.colorScheme, .dark)
        .accessibilityElement(children: .contain)
    }

    private var hasBacklog: Bool {
        let start = model.studyDayStart
        return model.cards.contains { $0.state != .new && model.isEligible($0) && $0.due < start }
    }

    private func breakdown(reviews: Int, fresh: Int) -> String {
        switch (reviews, fresh) {
        case (0, let n): return plural(n, "new card")
        case (let r, 0): return plural(r, "review")
        default: return "\(plural(reviews, "review")) · \(fresh) new"
        }
    }

    @ViewBuilder
    private var syncBadge: some View {
        switch model.syncState {
        case .syncing:
            GlassBadge("Syncing", systemImage: "arrow.triangle.2.circlepath")
        case .offline:
            GlassBadge("Offline", systemImage: "icloud.slash")
        case .error:
            GlassBadge("Sync issue", systemImage: "exclamationmark.icloud", tint: FW.Rate.hardDot)
        case .idle, .synced:
            EmptyView()
        }
    }
}

// MARK: - Puppy stage (FlipwiseGame)

private struct PuppyStageCard: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: FWSpace.s3) {
            SectionHeader("Your puppy") {
                Button("Style") { router.isPuppySheetPresented = true }
                    .buttonStyle(.fwPressable)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(FW.accent)
                    .frame(minHeight: FWSpace.minTap)
            }
            GameBridge.homeStage(model: model)
                .frame(maxWidth: .infinity)
                .frame(minHeight: 220)
                .clipShape(RoundedRectangle(cornerRadius: FWRadius.md, style: .continuous))
        }
    }
}

// MARK: - Due by subject

private struct DueBySubjectSection: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    var body: some View {
        let rows: [(SubjectSummary, Int)] = model.subjectSummaries.map { subject in
            (subject, model.dueCount(deckIds: model.deckIds(forSubject: subject.id)))
        }
        let anyDue = rows.contains { $0.1 > 0 }
        let visible = anyDue ? rows.filter { $0.1 > 0 } : rows

        VStack(alignment: .leading, spacing: FWSpace.s3) {
            SectionHeader(anyDue ? "Due by subject" : "Subjects") {
                Button("View all") { router.select(.subjects) }
                    .buttonStyle(.fwPressable)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(FW.accent)
                    .frame(minHeight: FWSpace.minTap)
            }
            RowGroup {
                ForEach(Array(visible.enumerated()), id: \.element.0.id) { index, row in
                    let (subject, due) = row
                    Button {
                        router.push(.subject(subject.id), on: .subjects)
                    } label: {
                        NavRow(
                            title: subject.name,
                            subtitle: masteryLine(subject),
                            value: anyDue ? plural(due, "card") : plural(subject.totalCount, "card"),
                            showsDivider: index < visible.count - 1
                        ) {
                            SubjectTile(id: subject.id, name: subject.name)
                        }
                    }
                    .buttonStyle(.fwPressable)
                    .contextMenu {
                        Button {
                            router.startStudy(StudyLaunch(
                                title: subject.name,
                                deckIds: model.deckIds(forSubject: subject.id),
                                options: .default
                            ))
                        } label: {
                            Label("Study \(subject.name)", systemImage: "play.fill")
                        }
                        .disabled(due == 0)
                    }
                }
            }
        }
    }

    private func masteryLine(_ subject: SubjectSummary) -> String {
        "\(subject.masteryRatio.formatted(.percent.precision(.fractionLength(0)))) mastered"
    }
}

// MARK: - Last 7 days

private struct RecentActivitySection: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var picked: String?

    var body: some View {
        let week = lastSevenDays
        let peak = max(1, week.map(\.count).max() ?? 1)
        let active = week.first { $0.key == picked }
        let total = week.reduce(0) { $0 + $1.count }
        let time = week.reduce(0) { $0 + $1.durationMs }

        VStack(alignment: .leading, spacing: FWSpace.s3) {
            SectionHeader("Last 7 days")
            VStack(spacing: FWSpace.s4) {
                Button {
                    router.select(.progress)
                } label: {
                    HStack(alignment: .firstTextBaseline) {
                        Text(plural(active?.count ?? total, "card"))
                            .font(.fwProminent)
                            .monospacedDigit()
                            .foregroundStyle(FW.label)
                            .contentTransition(.numericText())
                        Text(formatDuration(ms: active?.durationMs ?? time))
                            .font(.fwSupporting)
                            .foregroundStyle(FW.labelSecondary)
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(FW.labelTertiary)
                    }
                    .frame(minHeight: FWSpace.minTap)
                }
                .buttonStyle(.fwPressable)
                .accessibilityHint("Opens Progress")

                HStack(alignment: .bottom, spacing: 6) {
                    ForEach(week, id: \.key) { day in
                        let isToday = day.key == model.todayKey
                        let isPicked = picked == day.key
                        Button {
                            withAnimation(FWMotion.disclosure) {
                                picked = isPicked ? nil : day.key
                            }
                        } label: {
                            VStack(spacing: 6) {
                                Text("\(day.count)")
                                    .font(.caption2.weight(.semibold))
                                    .monospacedDigit()
                                    .foregroundStyle(isPicked ? FW.accent : FW.labelTertiary)
                                RoundedRectangle(cornerRadius: 5, style: .continuous)
                                    .fill(isPicked || (picked == nil && isToday) ? FW.accent : FW.accent.opacity(0.32))
                                    .frame(height: day.count == 0 ? 3 : max(6, 76 * CGFloat(day.count) / CGFloat(peak)))
                                Text(day.weekday)
                                    .font(.caption2.weight(isToday ? .bold : .regular))
                                    .foregroundStyle(isToday ? FW.label : FW.labelSecondary)
                            }
                            .frame(maxWidth: .infinity, minHeight: 112, alignment: .bottom)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.fwPressable)
                        .accessibilityLabel("\(day.date.formatted(date: .long, time: .omitted)), \(plural(day.count, "card")), \(formatDuration(ms: day.durationMs))")
                        .accessibilityAddTraits(isPicked ? .isSelected : [])
                    }
                }
            }
            .padding(FWSpace.s4)
            .fwSurface()
        }
    }

    private struct Day {
        let key: String
        let date: Date
        let weekday: String
        let count: Int
        let durationMs: Int
    }

    private var lastSevenDays: [Day] {
        let lookup = Dictionary(model.insights.dailyActivity.map { ($0.dateKey, $0) }, uniquingKeysWith: { a, _ in a })
        let calendar = Calendar.current
        return (0..<7).reversed().map { offset in
            let date = calendar.date(byAdding: .day, value: -offset, to: model.now) ?? model.now
            let key = AppModel.dayKey(for: date)
            let activity = lookup[key]
            return Day(
                key: key,
                date: date,
                weekday: date.formatted(.dateTime.weekday(.abbreviated)),
                count: (activity?.reviewCount ?? 0),
                durationMs: activity?.durationMs ?? 0
            )
        }
    }
}

// MARK: - Empty library

private struct EmptyLibraryCard: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        EmptyStateView(
            symbol: "square.stack.3d.up",
            title: "Build your library",
            message: "Create a deck, import a JSON backup or an Anki package to get started.",
            actionTitle: "Go to Subjects"
        ) {
            router.select(.subjects)
        }
        .fwSurface()
    }
}
