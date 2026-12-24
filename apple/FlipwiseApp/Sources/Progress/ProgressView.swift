import SwiftUI
import Charts
import FlipwiseCore

/// Progress: review volume, retention, streak, upcoming load and leeches.
/// Named `FlipwiseProgressView` to avoid shadowing SwiftUI's `ProgressView`.
struct FlipwiseProgressView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        GeometryReader { proxy in
            let compact = proxy.size.width < 700
            let insights = model.insights
            ScrollView {
                VStack(alignment: .leading, spacing: FWSpace.section) {
                    PageTitle(title: "Progress", subtitle: headline(insights))
                        .padding(.top, FWSpace.s2)

                    LazyVGrid(
                        columns: compact
                            ? [GridItem(.flexible(), spacing: FWSpace.s3), GridItem(.flexible())]
                            : Array(repeating: GridItem(.flexible(), spacing: FWSpace.s3), count: 4),
                        spacing: FWSpace.s3
                    ) {
                        MetricTile(value: "\(insights.currentStreak)", unit: insights.currentStreak == 1 ? "day" : "days", label: "Current streak", symbol: "flame.fill", tint: FW.Rate.hardDot)
                        MetricTile(value: "\(insights.longestStreak)", unit: insights.longestStreak == 1 ? "day" : "days", label: "Longest streak", symbol: "trophy.fill", tint: FW.warningDot)
                        MetricTile(value: "\(insights.totalReviewedToday)", unit: nil, label: "Reviewed today", symbol: "checkmark.circle.fill", tint: FW.Rate.easyDot)
                        MetricTile(value: "\(model.dueTodayCount)", unit: nil, label: "Due today", symbol: "rectangle.stack.fill", tint: FW.Rate.goodDot)
                    }

                    if compact {
                        ReviewChartCard(activity: insights.dailyActivity)
                        RetentionCard(rate: insights.retentionRate, target: model.settings.requestRetention)
                        StreakStripCard(activity: insights.dailyActivity)
                        ForecastCard(forecast: insights.forecastNext7Days)
                        LeechesCard(cardIds: insights.leechCardIds)
                    } else {
                        ReviewChartCard(activity: insights.dailyActivity)
                        HStack(alignment: .top, spacing: FWSpace.s6) {
                            VStack(spacing: FWSpace.section) {
                                RetentionCard(rate: insights.retentionRate, target: model.settings.requestRetention)
                                StreakStripCard(activity: insights.dailyActivity)
                            }
                            VStack(spacing: FWSpace.section) {
                                ForecastCard(forecast: insights.forecastNext7Days)
                                LeechesCard(cardIds: insights.leechCardIds)
                            }
                        }
                    }
                }
                .padding(.bottom, FWSpace.s8)
                .fwReadableContainer(compact: compact)
            }
        }
        .fwCanvas()
        .navigationTitle("Progress")
        #if os(iOS)
        .toolbar(.hidden, for: .navigationBar)
        #endif
    }

    private func headline(_ insights: InsightMetrics) -> String {
        let week = insights.dailyActivity.suffix(7).reduce(0) { $0 + $1.reviewCount }
        return week == 0 ? "Your study history appears here." : "\(plural(week, "review")) in the last 7 days"
    }
}

// MARK: - Pieces

private struct ProgressCard<Content: View>: View {
    let title: String
    var subtitle: String?
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: FWSpace.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.fwSectionLabel)
                    .foregroundStyle(FW.label)
                    .accessibilityAddTraits(.isHeader)
                if let subtitle {
                    Text(subtitle)
                        .font(.fwMeta)
                        .foregroundStyle(FW.labelSecondary)
                }
            }
            content()
        }
        .padding(FWSpace.s5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fwSurface()
    }
}

private struct MetricTile: View {
    let value: String
    let unit: String?
    let label: String
    let symbol: String
    let tint: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 30, height: 30)
                .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(value)
                    .font(.system(size: 28, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(FW.label)
                    .contentTransition(.numericText())
                if let unit {
                    Text(unit)
                        .font(.fwMeta)
                        .foregroundStyle(FW.labelSecondary)
                }
            }
            Text(label)
                .font(.fwMeta)
                .foregroundStyle(FW.labelSecondary)
        }
        .padding(FWSpace.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fwSurface()
        .accessibilityElement(children: .combine)
    }
}

/// Points for charts, with parsed dates.
private struct DayPoint: Identifiable {
    let date: Date
    let key: String
    let reviews: Int
    let fresh: Int
    let again: Int
    let durationMs: Int
    var id: String { key }

    init(_ activity: DailyActivity) {
        key = activity.dateKey
        date = AppModel.date(fromDayKey: activity.dateKey) ?? .now
        reviews = activity.reviewCount
        fresh = activity.newCount
        again = activity.againCount
        durationMs = activity.durationMs
    }
}

// MARK: Review volume (Swift Charts)

private struct ReviewChartCard: View {
    let activity: [DailyActivity]
    @State private var range: ChartRange = .twoWeeks
    @State private var selectedDate: Date?

    enum ChartRange: String, CaseIterable, Identifiable {
        case week = "7 days", twoWeeks = "14 days", month = "30 days"
        var id: String { rawValue }
        var days: Int {
            switch self {
            case .week: 7
            case .twoWeeks: 14
            case .month: 30
            }
        }
    }

    var body: some View {
        let points = activity.suffix(range.days).map(DayPoint.init)
        let selected: DayPoint? = selectedDate.flatMap { date in
            points.first { Calendar.current.isDate($0.date, inSameDayAs: date) }
        }
        let totalReviews = points.reduce(0) { $0 + $1.reviews }
        let subtitle: String = if let selected {
            "\(selected.date.formatted(date: .abbreviated, time: .omitted)) · \(plural(selected.reviews, "review")) · \(formatDuration(ms: selected.durationMs))"
        } else {
            "\(plural(totalReviews, "review")) · \(range.rawValue)"
        }
        ProgressCard(title: "Reviews", subtitle: subtitle) {
            Picker("Range", selection: $range) {
                ForEach(ChartRange.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()

            if points.allSatisfy({ $0.reviews == 0 }) {
                Text("No reviews in this period yet.")
                    .font(.fwSupporting)
                    .foregroundStyle(FW.labelSecondary)
                    .frame(maxWidth: .infinity, minHeight: 180)
            } else {
                Chart {
                    ForEach(points) { point in
                        BarMark(
                            x: .value("Day", point.date, unit: .day),
                            y: .value("Reviews", max(0, point.reviews - point.again))
                        )
                        .foregroundStyle(by: .value("Kind", "Recalled"))
                        .cornerRadius(4)
                        BarMark(
                            x: .value("Day", point.date, unit: .day),
                            y: .value("Reviews", point.again)
                        )
                        .foregroundStyle(by: .value("Kind", "Again"))
                        .cornerRadius(4)
                    }
                    if let selected {
                        RuleMark(x: .value("Day", selected.date, unit: .day))
                            .foregroundStyle(FW.labelTertiary.opacity(0.4))
                            .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    }
                }
                .chartForegroundStyleScale([
                    "Recalled": FW.Rate.goodDot,
                    "Again": FW.Rate.againDot,
                ])
                .chartXAxis {
                    AxisMarks(values: .stride(by: .day, count: range == .month ? 7 : (range == .twoWeeks ? 2 : 1))) { _ in
                        AxisGridLine().foregroundStyle(FW.separator)
                        AxisValueLabel(format: .dateTime.weekday(.narrow).day(), centered: true)
                    }
                }
                .chartYAxis {
                    AxisMarks(position: .leading) { _ in
                        AxisGridLine().foregroundStyle(FW.separator)
                        AxisValueLabel()
                    }
                }
                .chartXSelection(value: $selectedDate)
                .chartLegend(position: .bottom, alignment: .leading)
                .frame(height: 200)
                .animation(FWMotion.settle, value: range)
            }
        }
    }
}

// MARK: Retention gauge

private struct RetentionCard: View {
    let rate: Double
    let target: Double

    var body: some View {
        ProgressCard(title: "Retention", subtitle: "Share of reviews recalled (not Again)") {
            HStack(spacing: FWSpace.s5) {
                ZStack {
                    ProgressRing(progress: rate, lineWidth: 12, tint: tint)
                    VStack(spacing: 0) {
                        Text(rate.formatted(.percent.precision(.fractionLength(0))))
                            .font(.system(size: 26, weight: .semibold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(FW.label)
                        Text("recall")
                            .font(.caption)
                            .foregroundStyle(FW.labelSecondary)
                    }
                }
                .frame(width: 118, height: 118)

                VStack(alignment: .leading, spacing: 8) {
                    Label {
                        Text("Target \(target.formatted(.percent.precision(.fractionLength(0))))")
                    } icon: {
                        Image(systemName: "target")
                    }
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(FW.label)

                    Text(verdict)
                        .font(.fwSupporting)
                        .foregroundStyle(FW.labelSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private var tint: Color {
        if rate >= target - 0.02 { return FW.Rate.easyDot }
        if rate >= target - 0.10 { return FW.Rate.goodDot }
        return FW.Rate.hardDot
    }

    private var verdict: String {
        if rate == 0 { return "Study a few cards to measure retention." }
        if rate >= target - 0.02 { return "On target. FSRS is spacing reviews about right." }
        if rate >= target - 0.10 { return "Slightly under target. Keep reviewing daily." }
        return "Below target. Consider fewer new cards for a few days."
    }
}

// MARK: 14-day streak strip

private struct StreakStripCard: View {
    let activity: [DailyActivity]
    @Environment(AppModel.self) private var model

    var body: some View {
        let lookup = Dictionary(activity.map { ($0.dateKey, $0.reviewCount) }, uniquingKeysWith: { a, _ in a })
        let days: [(key: String, date: Date, count: Int)] = (0..<14).reversed().map { offset in
            let date = Calendar.current.date(byAdding: .day, value: -offset, to: model.now) ?? model.now
            let key = AppModel.dayKey(for: date)
            return (key, date, lookup[key] ?? 0)
        }
        let peak = max(1, days.map(\.count).max() ?? 1)
        let active = days.filter { $0.count > 0 }.count

        ProgressCard(title: "Last 14 days", subtitle: "\(active) of 14 days studied") {
            HStack(spacing: 5) {
                ForEach(days, id: \.key) { day in
                    VStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(day.count == 0 ? FW.fill : FW.accent.opacity(0.25 + 0.75 * Double(day.count) / Double(peak)))
                            .aspectRatio(1, contentMode: .fit)
                            .overlay {
                                if day.key == model.todayKey {
                                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                                        .strokeBorder(FW.label.opacity(0.5), lineWidth: 1.5)
                                }
                            }
                        Text(day.date.formatted(.dateTime.weekday(.narrow)))
                            .font(.caption2)
                            .foregroundStyle(FW.labelTertiary)
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityElement()
                    .accessibilityLabel("\(day.date.formatted(date: .abbreviated, time: .omitted)): \(plural(day.count, "review"))")
                }
            }
        }
    }
}

// MARK: 7-day forecast

private struct ForecastCard: View {
    let forecast: [DailyActivity]

    var body: some View {
        let points = forecast.prefix(7).map(DayPoint.init)
        let total = points.reduce(0) { $0 + $1.reviews }
        ProgressCard(title: "Next 7 days", subtitle: "\(plural(total, "review")) forecast") {
            if points.isEmpty {
                Text("Nothing scheduled yet.")
                    .font(.fwSupporting)
                    .foregroundStyle(FW.labelSecondary)
                    .frame(maxWidth: .infinity, minHeight: 120)
            } else {
                Chart(points) { point in
                    BarMark(
                        x: .value("Day", point.date, unit: .day),
                        y: .value("Due", point.reviews)
                    )
                    .foregroundStyle(FW.accent.gradient)
                    .cornerRadius(4)
                    .annotation(position: .top, spacing: 2) {
                        if point.reviews > 0 {
                            Text("\(point.reviews)")
                                .font(.caption2.weight(.semibold))
                                .monospacedDigit()
                                .foregroundStyle(FW.labelSecondary)
                        }
                    }
                }
                .chartXAxis {
                    AxisMarks(values: .stride(by: .day)) { _ in
                        AxisValueLabel(format: .dateTime.weekday(.abbreviated), centered: true)
                    }
                }
                .chartYAxis(.hidden)
                .frame(height: 150)
            }
        }
    }
}

// MARK: Leeches

private struct LeechesCard: View {
    let cardIds: [String]
    @Environment(AppModel.self) private var model
    @State private var editing: IdentifiedCard?

    var body: some View {
        let leeches = cardIds.compactMap { model.card(id: $0) }
        ProgressCard(title: "Leeches", subtitle: leeches.isEmpty ? "Cards you keep forgetting appear here." : "Rewrite, split or suspend cards you keep forgetting.") {
            if leeches.isEmpty {
                Label("No leeches", systemImage: "checkmark.seal")
                    .font(.fwSupporting)
                    .foregroundStyle(FW.Rate.easyInk)
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(leeches.prefix(8).enumerated()), id: \.element.id) { index, card in
                        Button {
                            editing = IdentifiedCard(card: card)
                        } label: {
                            HStack(spacing: 10) {
                                Text(plainPreview(card.front, limit: 80))
                                    .font(.subheadline)
                                    .foregroundStyle(FW.label)
                                    .lineLimit(2)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                Text("\(card.lapses)×")
                                    .font(.caption.weight(.semibold))
                                    .monospacedDigit()
                                    .foregroundStyle(FW.Rate.againInk)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3)
                                    .background(FW.Rate.againDot.opacity(0.12), in: Capsule())
                                    .accessibilityLabel("\(card.lapses) lapses")
                            }
                            .frame(minHeight: FWSpace.minTap)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.fwPressable)
                        .contextMenu {
                            Button {
                                var next = card
                                next.suspended = true
                                Task { await model.save(next) }
                            } label: {
                                Label("Suspend", systemImage: "pause.circle")
                            }
                        }
                        if index < min(leeches.count, 8) - 1 {
                            Divider()
                        }
                    }
                }
            }
        }
        .sheet(item: $editing) { item in
            CardEditorSheet(mode: .edit(item.card))
        }
    }
}
