import FlipwiseCore
import SwiftUI

/// A `Form` section for Settings: turn Game mode on or off, rename the puppy and switch coat.
/// Switching coats or turning Game mode off keeps paws, wardrobe and outfit.
///
/// ```swift
/// Form {
///     PuppySettingsSectionView(
///         gameModeEnabled: $settings.gameModeEnabled,
///         puppyName: $puppyName,
///         breed: $settings.selectedPuppyBreed
///     )
/// }
/// ```
public struct PuppySettingsSectionView: View {
    @Binding private var gameModeEnabled: Bool
    @Binding private var puppyName: String
    @Binding private var breed: PuppyBreed
    private let equipped: [ClaySlot: String]

    @State private var draftName: String
    @FocusState private var isEditingName: Bool

    public init(
        gameModeEnabled: Binding<Bool>,
        puppyName: Binding<String>,
        breed: Binding<PuppyBreed>,
        equipped: [PuppyAccessorySlot: String] = [:]
    ) {
        _gameModeEnabled = gameModeEnabled
        _puppyName = puppyName
        _breed = breed
        self.equipped = PuppyStageModel.slots(from: equipped)
        _draftName = State(initialValue: puppyName.wrappedValue)
    }

    public var body: some View {
        Section {
            Toggle(isOn: $gameModeEnabled.animation(.snappy)) {
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Game mode")
                        Text("A clay puppy on Today")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                } icon: {
                    Image(systemName: "pawprint.fill")
                }
            }

            if gameModeEnabled {
                HStack(spacing: 16) {
                    PuppyCompanionPreview(
                        clayBreed: clayBreed,
                        equippedAccessoryIDs: Array(equipped.values),
                        expression: isEditingName ? .happy : .idle,
                        size: 76
                    )
                    VStack(alignment: .leading, spacing: 6) {
                        TextField("Puppy name", text: $draftName)
                            .font(.headline)
                            .textFieldStyle(.plain)
                            .focused($isEditingName)
                            .submitLabel(.done)
                            .onSubmit(commitName)
                            #if os(iOS)
                            .textInputAutocapitalization(.words)
                            #endif
                        Text(clayBreed.displayName)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 4)

                Picker("Coat", selection: $breed) {
                    ForEach(ClayBreed.allCases) { option in
                        Text(option.displayName).tag(option.coreBreed)
                    }
                }
                .pickerStyle(.segmented)
            }
        } header: {
            Text("Puppy")
        } footer: {
            Text("Reviews earn paws that unlock accessories. There is no hunger or upkeep, and every subject studies the same way.")
        }
        .onChange(of: isEditingName) { _, editing in
            if !editing { commitName() }
        }
        .onChange(of: puppyName) { _, name in
            if !isEditingName { draftName = name }
        }
        .onChange(of: breed) { _, _ in
            // An empty name follows the coat, like adopting on the web.
            if puppyName.isEmpty { draftName = clayBreed.displayName }
        }
    }

    private var clayBreed: ClayBreed { ClayBreed(breed) }

    private func commitName() {
        let name = PuppyStageModel.sanitizedName(draftName, breed: clayBreed)
        draftName = name
        if name != puppyName { puppyName = name }
    }
}

#Preview("Settings") {
    @Previewable @State var enabled = true
    @Previewable @State var name = "Honey"
    @Previewable @State var breed = PuppyBreed.honey
    Form {
        PuppySettingsSectionView(gameModeEnabled: $enabled, puppyName: $name, breed: $breed)
    }
}
