import SwiftUI

/// Session options: mode (standard / catch-up / practice), order and whether to include new cards.
struct StudyOptionsSheet: View {
    @State private var draft: StudyOptions
    let onApply: (StudyOptions) -> Void
    @Environment(\.dismiss) private var dismiss

    init(options: StudyOptions, onApply: @escaping (StudyOptions) -> Void) {
        _draft = State(initialValue: options)
        self.onApply = onApply
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Mode", selection: $draft.mode) {
                        ForEach(StudyOptions.Mode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                } header: {
                    Text("Mode")
                } footer: {
                    Text(draft.mode.detail)
                }

                if draft.mode == .standard {
                    Section("Queue") {
                        Picker("Order", selection: $draft.order) {
                            ForEach(StudyOptions.Order.allCases) { order in
                                Text(order.label).tag(order)
                            }
                        }
                        Toggle("Include new cards", isOn: $draft.includeNew)
                    }
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Study options")
            .fwInlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Apply") {
                        onApply(draft)
                        dismiss()
                    }
                }
            }
        }
        .fwSheetBackground()
        #if os(macOS)
        .frame(minWidth: 440, minHeight: 360)
        #endif
    }
}
