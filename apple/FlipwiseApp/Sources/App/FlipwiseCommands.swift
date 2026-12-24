import SwiftUI
import FlipwiseCore

/// Menu bar commands (macOS) and hardware-keyboard shortcuts (iPad, via the ⌘ overlay).
///
/// Study actions route to the focused `StudySessionController`, so they are only enabled while a
/// session window/sheet is key. Space flips and 1–4 rate are also bound on the study buttons.
struct FlipwiseCommands: Commands {
    let router: AppRouter
    let model: AppModel

    @FocusedValue(\.studySession) private var session

    var body: some Commands {
        CommandGroup(after: .newItem) {
            Button("New Card") {
                router.presentNewCard()
            }
            .keyboardShortcut("n", modifiers: .command)
            .disabled(model.decks.isEmpty)

            Button("New Note") {
                let note = model.newNote(title: "Untitled", subject: nil)
                Task { await model.save(note) }
                router.push(.note(note.id), on: .notes)
            }
            .keyboardShortcut("n", modifiers: [.command, .shift])
        }

        CommandGroup(after: .textEditing) {
            Button("Quick Search…") {
                router.isQuickSearchPresented = true
            }
            .keyboardShortcut("k", modifiers: .command)
        }

        CommandMenu("Study") {
            Button("Start Studying") {
                router.startStudy(.all())
            }
            .keyboardShortcut(.return, modifiers: .command)
            .disabled(session != nil)

            Button("Catch Up on Backlog") {
                var options = StudyOptions.default
                options.mode = .catchUp
                router.startStudy(.all(options: options))
            }
            .disabled(session != nil)

            Divider()

            Button(session?.isFlipped == true ? "Show Question" : "Show Answer") {
                session?.flip()
            }
            .keyboardShortcut(.space, modifiers: [])
            .disabled(session?.currentCard == nil || session?.acceptsShortcuts != true)

            Section {
                ForEach(Rating.allCases, id: \.rawValue) { rating in
                    Button(StudySessionController.title(for: rating)) {
                        session?.rate(rating)
                    }
                    .keyboardShortcut(KeyEquivalent(Character(String(rating.rawValue))), modifiers: [])
                    .disabled(session?.canRate != true)
                }
            }

            Divider()

            Button("Undo Rating") {
                session?.undo()
            }
            .keyboardShortcut("z", modifiers: .command)
            .disabled(session?.canUndo != true)

            Button("Edit Card…") {
                session?.isEditing = true
            }
            .keyboardShortcut("e", modifiers: .command)
            .disabled(session?.currentCard == nil)

            Button("End Session") {
                session?.requestDismiss()
            }
            .keyboardShortcut(.escape, modifiers: [])
            .disabled(session == nil)
        }

        CommandGroup(before: .sidebar) {
            ForEach(Array(AppTab.allCases.enumerated()), id: \.element) { index, tab in
                Button(tab.title) {
                    router.select(tab)
                }
                .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
            }
            Divider()
        }
    }
}

extension FocusedValues {
    /// The study session in the key window, if any.
    @Entry var studySession: StudySessionController?
}
