import SwiftUI
import UniformTypeIdentifiers
import FlipwiseCore

/// Two clean groups: Preferences, and Library & App (side by side from 860pt, docs §4).
/// Also hosts the macOS Settings scene (⌘,).
struct SettingsView: View {
    var isSettingsScene: Bool = false

    var body: some View {
        GeometryReader { proxy in
            if proxy.size.width >= 860 {
                HStack(alignment: .top, spacing: 0) {
                    Form { PreferencesSections() }
                        .formStyle(.grouped)
                    Form { LibrarySections() }
                        .formStyle(.grouped)
                }
            } else {
                Form {
                    PreferencesSections()
                    LibrarySections()
                }
                .formStyle(.grouped)
            }
        }
        .scrollContentBackground(.hidden)
        .fwCanvas()
        .navigationTitle("Settings")
        .fwLargeTitle()
    }
}

// MARK: - Preferences

private struct PreferencesSections: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Desired retention")
                    Spacer()
                    Text(model.settings.requestRetention.formatted(.percent.precision(.fractionLength(0))))
                        .monospacedDigit()
                        .foregroundStyle(FW.labelSecondary)
                }
                Slider(value: model.settingBinding(\.requestRetention), in: 0.70...0.97, step: 0.01) {
                    Text("Desired retention")
                } minimumValueLabel: {
                    Text("70%").font(.caption)
                } maximumValueLabel: {
                    Text("97%").font(.caption)
                }
            }
            .padding(.vertical, 4)

            Stepper(value: model.settingBinding(\.dailyNewLimit), in: 0...200, step: 5) {
                LabeledContent("New cards per day") {
                    Text("\(model.settings.dailyNewLimit)").monospacedDigit()
                }
            }

            Toggle("Cap reviews per day", isOn: Binding(
                get: { model.reviewCap != nil },
                set: { model.reviewCap = $0 ? (model.reviewCap ?? 200) : nil }
            ))
            if let cap = model.reviewCap {
                Stepper(value: Binding(get: { cap }, set: { model.reviewCap = $0 }), in: 10...1000, step: 10) {
                    LabeledContent("Reviews per day") {
                        Text("\(cap)").monospacedDigit()
                    }
                }
            }

            Stepper(value: model.settingBinding(\.maximumInterval), in: 30...36500, step: 30) {
                LabeledContent("Maximum interval") {
                    Text("\(model.settings.maximumInterval) days").monospacedDigit()
                }
            }

            Toggle("Interval fuzz", isOn: model.settingBinding(\.enableFuzz))
        } header: {
            Text("Study")
        } footer: {
            Text("FSRS schedules each card so you recall it with this probability. Higher retention means more reviews. Fuzz spreads reviews so cards learned together don't come due together.")
        }

        Section {
            EasyDaysEditor()
        } header: {
            Text("Easy days")
        } footer: {
            Text("Load balancing schedules fewer reviews on reduced and minimum days.")
        }

        Section("Appearance") {
            Picker("Theme", selection: Binding(get: { model.themeChoice }, set: { model.setTheme($0) })) {
                ForEach(ThemeChoice.allCases) { choice in
                    Text(choice.label).tag(choice)
                }
            }
            .pickerStyle(.segmented)

            Toggle("Haptics", isOn: model.settingBinding(\.hapticsEnabled))
            Toggle("Reduce motion", isOn: Binding(
                get: { model.reduceMotionOverride },
                set: { newValue in model.updateSettings { $0.reduceMotionOverride = newValue } }
            ))
        }

        // FlipwiseGame's section: game mode toggle, puppy name and breed.
        GameBridge.settingsSection(model: model)
    }
}

/// Seven weekday chips cycling Normal → Reduced → Minimum.
private struct EasyDaysEditor: View {
    @Environment(AppModel.self) private var model

    private let levels: [(weight: Double, label: String)] = [(1.0, "Normal"), (0.5, "Reduced"), (0.0, "Minimum")]

    var body: some View {
        let symbols = Calendar.current.veryShortWeekdaySymbols
        let first = Calendar.current.firstWeekday - 1
        let order = (0..<7).map { (first + $0) % 7 }

        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                ForEach(order, id: \.self) { index in
                    let weight = model.easyDayWeight(weekday: index)
                    Button {
                        model.setEasyDayWeight(next(after: weight), weekday: index)
                    } label: {
                        VStack(spacing: 4) {
                            Text(symbols[index])
                                .font(.subheadline.weight(.semibold))
                            Circle()
                                .fill(weight >= 0.99 ? FW.fill : weight >= 0.49 ? FW.Rate.hardDot : FW.Rate.easyDot)
                                .frame(width: 6, height: 6)
                        }
                        .foregroundStyle(weight >= 0.99 ? FW.label : FW.accent)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(weight >= 0.99 ? FW.surfaceSubtle : FW.accentTint, in: RoundedRectangle(cornerRadius: FWRadius.sm, style: .continuous))
                    }
                    .buttonStyle(.fwPressable)
                    .accessibilityLabel(Calendar.current.weekdaySymbols[index])
                    .accessibilityValue(label(for: weight))
                    .accessibilityHint("Changes the review load for this day")
                }
            }
            HStack(spacing: 14) {
                legend(color: FW.fill, text: "Normal")
                legend(color: FW.Rate.hardDot, text: "Reduced")
                legend(color: FW.Rate.easyDot, text: "Minimum")
            }
            .font(.caption)
            .foregroundStyle(FW.labelSecondary)
        }
        .padding(.vertical, 4)
    }

    private func next(after weight: Double) -> Double {
        if weight >= 0.99 { return 0.5 }
        if weight >= 0.49 { return 0.0 }
        return 1.0
    }

    private func label(for weight: Double) -> String {
        levels.min { abs($0.weight - weight) < abs($1.weight - weight) }?.label ?? "Normal"
    }

    private func legend(color: Color, text: String) -> some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 6, height: 6)
            Text(text)
        }
    }
}

// MARK: - Library & App

private struct LibrarySections: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    @State private var exportDocument: BackupDocument?
    @State private var isExporting = false
    @State private var importKind: ImportKind?
    @State private var isImporting = false
    @State private var isWorking = false

    private enum ImportKind { case json, anki }

    var body: some View {
        Section {
            HStack(spacing: 12) {
                Image(systemName: syncSymbol)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(syncTint)
                    .frame(width: 32, height: 32)
                    .background(syncTint.opacity(0.14), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(syncTitle).font(.body.weight(.medium))
                    Text(syncDetail)
                        .font(.footnote)
                        .foregroundStyle(FW.labelSecondary)
                }
                Spacer()
                if case .syncing = model.syncState {
                    SwiftUI.ProgressView().controlSize(.small)
                }
            }
            .padding(.vertical, 2)

            Button {
                Task { await model.syncNow(surfaceUnconfiguredError: true) }
            } label: {
                Label("Sync now", systemImage: "arrow.triangle.2.circlepath")
            }
            .disabled(!model.isFirebaseConfigured || isSyncing)
        } header: {
            Text("Sync")
        } footer: {
            Text(model.isFirebaseConfigured
                 ? "Flipwise works offline first. Changes merge across devices; the latest edit wins and deletions sync too."
                 : "Add GoogleService-Info.plist to the app target to enable Firebase sync (see apple/README.md). Your library stays on this device until then.")
        }

        Section {
            Button {
                Task { await export() }
            } label: {
                Label("Export JSON backup", systemImage: "square.and.arrow.up")
            }
            .disabled(isWorking)
            .fileExporter(
                isPresented: $isExporting,
                document: exportDocument,
                contentType: .json,
                defaultFilename: "Flipwise Backup \(Date.now.formatted(.iso8601.year().month().day()))"
            ) { result in
                switch result {
                case .success: model.flash("Backup exported")
                case .failure(let error): model.show(error: error)
                }
            }

            Button {
                importKind = .json
                isImporting = true
            } label: {
                Label("Import JSON backup", systemImage: "square.and.arrow.down")
            }
            .disabled(isWorking)
            .fileImporter(
                isPresented: $isImporting,
                allowedContentTypes: importKind == .anki ? [BackupDocument.apkgType] : [.json]
            ) { result in
                switch result {
                case .success(let url):
                    Task { await runImport(url) }
                case .failure(let error):
                    model.show(error: error)
                }
            }

            Button {
                importKind = .anki
                isImporting = true
            } label: {
                Label("Import Anki package (.apkg)", systemImage: "shippingbox")
            }
            .disabled(isWorking)

            LabeledContent("Library") {
                Text("\(plural(model.decks.count, "deck")) · \(plural(model.cards.count, "card")) · \(plural(model.notes.count, "note"))")
                    .monospacedDigit()
            }
        } header: {
            Text("Library")
        } footer: {
            Text("Backups are lossless: cards, review history, notes, settings and your puppy. Importing merges with what's here.")
        }

        Section("App") {
            Button {
                router.isOnboardingPresented = true
            } label: {
                Label("Show welcome tour", systemImage: "sparkles")
            }
            LabeledContent("Version", value: appVersion)
            Link(destination: URL(string: "flipwise://study")!) {
                Label("Start studying (flipwise://study)", systemImage: "link")
            }
        }
    }

    private var isSyncing: Bool {
        if case .syncing = model.syncState { return true }
        return false
    }

    private var syncTitle: String {
        switch model.syncState {
        case .idle: model.isFirebaseConfigured ? "Ready to sync" : "On this device only"
        case .syncing: "Syncing…"
        case .synced: "Up to date"
        case .offline: "Offline"
        case .error: "Sync needs attention"
        }
    }

    private var syncDetail: String {
        switch model.syncState {
        case .idle: model.isFirebaseConfigured ? "Signed-in devices stay in step." : "Firebase isn't configured in this build."
        case .syncing: "Merging changes"
        case .synced(let date): "Last synced \(date.formatted(.relative(presentation: .named)))"
        case .offline: "Changes are saved and will sync when you're back online."
        case .error(let message): message
        }
    }

    private var syncSymbol: String {
        switch model.syncState {
        case .idle: "icloud"
        case .syncing: "arrow.triangle.2.circlepath.icloud"
        case .synced: "checkmark.icloud"
        case .offline: "icloud.slash"
        case .error: "exclamationmark.icloud"
        }
    }

    private var syncTint: Color {
        switch model.syncState {
        case .synced: FW.Rate.easyDot
        case .error: FW.Rate.againDot
        case .offline: FW.Rate.hardDot
        default: FW.accent
        }
    }

    private var appVersion: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(version) (\(build))"
    }

    private func export() async {
        isWorking = true
        defer { isWorking = false }
        guard let data = await model.exportBackup() else { return }
        exportDocument = BackupDocument(data: data)
        isExporting = true
    }

    private func runImport(_ url: URL) async {
        isWorking = true
        defer { isWorking = false }
        switch importKind {
        case .anki:
            await model.importAnkiPackage(at: url)
        default:
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let data = try Data(contentsOf: url)
                await model.importBackup(data)
            } catch {
                model.show(error: error)
            }
        }
    }
}

// MARK: - Backup file document

struct BackupDocument: FileDocument {
    static let apkgType = UTType("com.flipwise.apkg") ?? UTType(filenameExtension: "apkg", conformingTo: .data) ?? .data
    static var readableContentTypes: [UTType] { [.json] }

    var data: Data

    init(data: Data) {
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}
