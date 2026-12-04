# Onboarding and quick catch-up

## First-run onboarding

**When it shows:** on a device with no `flipwise.onboarded.v1` flag **and** no real decks.
Real decks means any imported, synced or starter card; the built-in demo decks never count.
An unfinished persisted flow past Pick a look also resumes after decks arrive, so cards the AI
creates mid-flow don't end onboarding early. Any step can be replayed from Settings › Setup.

**The standard path is the AI connection (MCP), not copy-paste:**
1. **Pick a look** (gradient palette).
2. **Sign in with Google.** Required for the AI connection (it writes into the account).
   "Continue offline"/"Not now" goes on; the connect step then offers sign-in again plus the other ways.
   A restored signed-in session whose cloud already has decks finishes onboarding.
3. **Connect your AI** (`ConnectStep.tsx`, data in `aiClients.ts`): ChatGPT / Claude picker (both call
   the feature "plugins"; Gemini is left out until its app supports them), an animated mock of that
   app walking through each step (Settings › Plugins, add a plugin with the MCP link,
   Google sign-in with "Change your flashcards" ticked, then say "Onboard me to Flipwise"), copy
   buttons for the link and the phrase, and a live "Waiting for your AI" panel that polls sync and
   turns into "N cards in M courses" as the AI creates them (also sets `flipwise.ai-connected.v1`).
   The MCP link is `VITE_MCP_URL` or the deployed Worker's `/mcp`.
   **Other ways** (legacy, secondary): copy a prompt into any AI and import its file, Anki `.apkg`,
   the AI & Robotics starter set, and the coding-agent skill.
4. **Turn on AI in Flipwise:** OpenRouter sign-in (Google works; free account and free models).
   The redirect returns to the stored hash (`flipwise.ai.return`), the flow resumes on this step,
   and a fresh connection also switches AI power-up on.
5. **How Flipwise works:** three panels, now using the user's own course names.
6. **Done.**

**On the MCP side** (`mcp/src/core/onboarding.ts`): server `instructions` tell the client to call
`onboarding_guide` when the user says "onboard me" or the library is empty; the tool returns the
library state, whether the grant can write, and the interview + build playbook (courses, term label,
exam dates, lectures so far, daily time → new/day, card style), then `create_subject`, `create_deck`,
`update_study_settings` and `add_cards`. There is also an `onboard` prompt, and `list_subjects`
hints at onboarding when empty. Read-only grants are told to reconnect with write access.

**Settings › Setup** (`#/settings/setup`) lists every step with Done / Not yet and reopens any one
on the full-screen stage (`#/intro/look|connect|power|learn`; `#/intro` walks through all of them).

**Demo decks:** when the first real decks arrive (from import, the starter set or sync), the
built-in demo decks are hidden and the generated demo history is cleared. Demo data never syncs.
An explicit Settings choice ("Show demo decks") always wins, and nothing is deleted.

**Testing in a headless browser:** Firebase is configured and online there, so "Continue offline"
is hidden by design. Emulate offline (`context.setOffline(true)`), click it, then go back online.
With `VITE_FIREBASE_EMULATOR=1`, `?authTest=redirect` forces the real emulator redirect
handler for return-path verification. The switch has no effect in a production Firebase setup.

## Reload and sign-in recovery

`flipwise.onboarding-progress.v1` stores the step, start view, explainer panel, and starter-course
choices. `null` choices mean all default courses; an empty list deliberately selects none.
Invalid values are validated and corrupt/unavailable storage falls back safely. Completion clears
progress. Import and starter choices remain on the device; they are not uploaded as onboarding data.

Configured auth begins in a loading gate rather than Welcome, including restored account and
redirect state. It waits up to six seconds for Firebase's initial auth state and redirect processing.
A signed-in user at Welcome/account skips sign-in; later steps keep their restored position.
Existing cloud decks finish setup automatically. Late auth results are still accepted after timeout.
Failed and cancelled attempts show an inline explanation and “Try again”; two unlock
“Continue without account”. The ordinary offline/unconfigured escape remains available.

The update prompt is deferred until onboarding finishes. Its Reload action previously could
interrupt sign-in or reset in-memory progress; progress also survives an external reload or app kill.
First-install service-worker activation does not reload the app (`src/pwa/runtime.ts`).

For local browser proof, use only the demo Firebase project and Auth/Firestore emulators, then
serve Vite on 4443. `scripts/verify-ios-signin.cjs` drives WebKit with an iPhone 15 viewport,
fake emulator accounts, redirect returns, cancellation, reload restoration, and screenshots under
ignored `artifacts/ios-check/`. Production-path verification uses a build with
`BASE_PATH=/flipwise/`, served on `127.0.0.1:4443/flipwise/`. See the verification script's header
for invocation. No real Google login or production Firebase request is needed.

## Quick catch-up (`#/catchup/<subject|global>/<lecture|all>`)

**Entry points:**
- Catch up on a subject page.
- Catch up in the header of a lecture's study screen.
- A "Catch up on N due cards" row on Today when more than 50 cards are due.

**Rules** (pure, in `src/catchup.ts`):
- **Due cards:** a card that is due *when you answer* logs a real FSRS review through the normal
  review log. Knew it = Good, Didn't know = Again. The backlog really clears, and the reviews
  sync like any other.
- **Practice:** with "Review everything", cards that aren't due (studied ones, and never-studied
  ones) are practice only. No event is written, so their schedule is unchanged.
- **Undo:** removes the last answer through the same `remove()` path as study, which writes a
  sync tombstone. FSRS state is always re-derived from the log.

**Input:**
- Tap or Space reveals the answer.
- Keys 1/2, the two buttons, or a horizontal swipe answer.
- The swipe tracks 1:1 and commits on distance (more than 32% of the card width) or a flick
  (over 0.5 px/ms). It flies out at the release speed, or snaps back.
- Answers are queued, so fast taps are never dropped.
- Reduced motion fades instead of flying. Motion off is instant.
