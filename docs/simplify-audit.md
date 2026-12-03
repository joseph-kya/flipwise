# Simplify audit, onboarding redesign and "Import with your AI"

Status: Phase 1 (design + audit). Based on `main` at 056ad40 on `feat/simplify-onboarding`.
**Nothing here has been removed or changed.** Every cut, merge or hide below is a proposal that
needs Joseph's yes. Companion files: [`ai-import-prompt.md`](ai-import-prompt.md) (the master
prompt, plain text, importable with `?raw`) and [`ai-import-sample.txt`](ai-import-sample.txt) (a
valid sample output).

---

## 0. How a student actually uses Flipwise

| Frequency | Job | Today's path | Taps |
| --- | --- | --- | --- |
| Daily, 1–3× | Do my cards | Today → **Study** → rate × N → Done | 2 + ratings |
| Daily, sometimes | I'm behind | Today → Catch up row (only shows above 50 due) | 2 |
| Weekly | Add this week's lecture | Subjects → Import → choose `.apkg` → Confirm → Go to subjects | 5, **and they need an `.apkg`** |
| Weekly | Am I on track? | Calendar tab → switch to Insights → 12 cards → drill down | 3+ |
| Once | Set up | Welcome → Sign in → Choose start → (Starter / Anki / AI skill) → 3 explainer panels → Done | 8–12 |
| Rarely | Change pace / exam date | Subject → Study options sheet, **or** Settings → Study | 3 |
| Rarely | Look and feel | Settings → Appearance (11 controls) | 2 |

The daily loop is already short. The cost is everywhere else. **Getting cards in** needs an `.apkg`,
and the only route from "I have lecture PDFs" to an `.apkg` is a Python skill for coding agents.
**Setup** starts with an AI & Robotics starter pack that doesn't apply to most students. Around
the loop sit many second-order screens: Insights, Calendar, Notes, two study-pace editors and
Appearance.

The guiding rule for this audit: **one obvious way to do each of the five jobs above; everything
else is hidden until it's needed, or removed.**

---

## (a) Ranked list: redundant, bloated or confusing

Ranked by *student pain × how often they hit it*, then by how cheap the fix is. Effort: S (< ½ day),
M (1–2 days), L (3+ days). Risk covers regressions, data and sync.

| # | What | Why it doesn't earn its place | Proposal | Effort | Risk |
| --- | --- | --- | --- | --- | --- |
| 1 | **"Make decks with AI" page** (`src/AiGuidePage.tsx`, `docs/ai-deck-guide.md`, Settings → Data, About → "Deck maker guide", onboarding "own → ai" view) | It's a developer workflow: download a zip, unzip it into `~/.claude/skills/…`, have Python 3, an Obsidian vault and bracketed paths. A non-AI&R student with lecture PDFs and ChatGPT can't use it. The onboarding copy even says "Add the deck-maker skill to Claude". It has **three** entry points plus an About link to the same guide. | **Replace** it as the main path with "Import with your AI" (section d). **Move** the skill/Obsidian flow behind an "Advanced: coding agents & Obsidian" disclosure on the same page. **Cut** the About → "Deck maker guide" row (a duplicate). | M | Low. Additive; the skill stays. |
| 2 | **Import accepts only `.apkg`/`.colpkg`** (`ImportPage.tsx:52`) | Most students don't have Anki. Flipwise **exports** "Flipwise JSON" (`DataSettings`) but **cannot import it back**, which is a broken promise. There is no paste path. | **Add** a paste/`.txt` path for the Flipwise card text format (d). **Either** make Flipwise JSON importable **or** cut "Export Flipwise JSON" (see #9). | M | Low. New parser behind the same preview and merge. |
| 3 | **Onboarding "Choose your start" leads with the AI & Robotics starter set** (`Onboarding.tsx:166`) | For anyone outside that one programme, the first real choice is "Joseph's decks… Analysis 1, Robotics…". It reads as "this app isn't for me". "Import my own decks" is a second level, and then AI is a third level. | **Reorder** to three equal options: *Make cards from my slides with AI* (first), *I have an Anki deck*, *AI & Robotics starter set* (labelled "For AAU AI & Robotics students"). **Hide** the starter pack when a "programme" choice isn't AI&R (optional). | S | Low |
| 4 | **Two study-pace editors**: Settings → Study (retention, global presets, new/day, reviews/day, live forecast, per-course rows) **and** the Study options sheet (course pace, exam date, limits, forecast). Settings course rows open the sheet *on top of* Settings. | Two shapes for one concept; nav-structure.md #6. The forecast runs in both places, and it is the heaviest code path (the 00:00–04:00 crash lived here). Students set pace per course around an exam, not globally. | **Merge**: the course sheet is the one place for pace and exam date. Settings → "Study" keeps only **Desired retention** and **Daily limits**, plus a list of courses that opens the same sheet. **Cut** global pace presets ("apply to all") or fold them into the sheet as "Apply to all courses". | M | Medium. Settings migration; tests in `StudyOptionsSheet.test.tsx`, `settings.test.ts`. |
| 5 | **Appearance has 11 controls** plus a live card preview: accent (6), theme (4), card style (3), font (3), text size (3), motion (3), gradients on/off, app background, gradient motion, palette (3), intensity (2) | That's 3×4×3×3×3×6×… combinations to keep looking good. "Card style: Glass/Paper", "App background" and "Intensity" are choices nobody misses. Each also multiplies the visual QA for every new screen (gradient scrims were tuned per surface in the last 5 commits). | **Keep**: Theme, Text size, Motion, Accent, Gradients on/off. **Hide/cut**: Card style (keep Classic), Font (keep System), App background, Gradient intensity (keep Bold), Gradient motion (follow Motion). **Keep** Palette as the one gradient choice (it's the fun one). The preview stays. | S (hide) / M (remove code paths) | Low (hide). Medium if the CSS variants are deleted. |
| 6 | **Today repeats the Subjects list**, with a "See all" button that goes to the same list plus Import | nav-structure.md #7. Today should answer "what do I do now?" A full collapsible course tree pushes the Study button's context down. | **Merge**: Today shows only subjects **with cards due today** (compact rows with due counts). "See all" is cut; the Subjects tab is the full list. | S | Low |
| 7 | **Settings is one long page** (Account, Appearance, Study, Data, About) | nav-structure.md #5. Students land here only rarely, and they scroll past the forecast to find export. | **Split** into a short root list with sub-pages (nav-structure.md proposal 1). With #4 and #5 applied, every sub-page fits on one screen. | M | Low |
| 8 | **Insights: 12 chart cards + 625-line detail pages** (Activity heatmap, True retention, Daily reviews, 30-day forecast, Time studied, Card states, Streaks, Best study hour, Answer time, Distributions with 3 tabs, Subjects & lessons, Leeches) hidden behind the Calendar tab's segmented switch | A student asks two questions: "am I on track for the exam?" and "which topics are weak?". Best study hour, Answer time, the Stability/Difficulty distributions and Card states are Anki-power-user metrics. Calendar and Insights also overlap (both have activity heatmaps/streaks). | **Merge** into one **Progress** tab (nav-structure.md proposal 2) with three blocks at the top: *On track?* (forecast vs exam date per course), *Weak spots* (weak lessons + leeches, which open study), *Streak/activity* (the calendar). **Hide** the other 8 charts behind "More stats". | M | Low (hide), no data change |
| 9 | **Export "Flipwise JSON"** (`DataSettings.tsx`) | It can't be re-imported anywhere (not by Flipwise, not by Anki). It is mainly an interop artefact. | **Cut** from the UI unless (2) makes it importable. `.apkg` export stays as the real backup. | S | Low |
| 10 | **Demo decks + generated demo history** (`demoSubjects.ts`, `insights/seedDemoHistory.ts` 232 lines, "Show demo decks" switch, "Clear demo history" with confirm) | They exist so the app isn't empty before import. The new onboarding (c) explains the app with animations, and section (d) gets real cards in within minutes. Generated review history also makes Insights lie until cleared. | **Hide** "Show demo decks" / "Clear demo history" under Data → Advanced. Later, **cut** the seeded history (keep one tiny demo deck for the explainer/preview). | S (hide) / M (cut) | Medium. Demo/real separation logic in sync. |
| 11 | **Notes tab** (bundled Semester-1 AI&R lecture notes, `NotesApp.tsx` 1184 lines + `notes.css` 1142) | For every non-AI&R student it's a tab of someone else's lecture notes. For AI&R students it's valuable, and card → note source links depend on it. | **Hide the tab** unless the user has the starter set (or any card whose source resolves to a bundled note). Keep the reader for source links. | S | Low |
| 12 | **Catch up is a separate mode with three entries** (Today row above 50 due, subject hero button, study header) and its own page (`CatchupPage.tsx`, 427 lines) | nav-structure.md #9. Two buttons in the subject hero ("Catch up" and "Study all") ask a beginner to choose a mode before they understand either. | **Keep the mode, cut the entries down to one**: show Catch up only when the backlog is over the threshold, as an offer inside Study ("You're 120 behind. Fast pass?"), and on Today. Remove the always-on subject-hero button. | S | Low |
| 13 | **Import preview shows 8 raw stats** (Notes, Cards, Tags, Media, Revlog, New, Updated, Unchanged) and an "Import review history" switch with "Merge Anki review log…" | "Notes vs cards", "Revlog" and "Tags" are Anki internals. What a student needs: *N new cards in X courses, M updated*. | **Simplify** to one line plus the course tree. Show the history switch **only** when `revlog.length > 0`, with the plain label "Keep my Anki progress". | S | Low |
| 14 | **Install prompts in two places** (Welcome hero `InstallButton`, Settings → About `InstallRow`) plus the "Saved locally on this device" footer on every tab | Fine on their own, but the footer is permanent chrome repeating what Settings → Account says. | **Cut** the footer (show sync state only in Settings/Account and on error). Keep both install entries. | S | Low |
| 15 | **Hard-coded AI&R course caps** (`courseCap()` in `anki/types.ts` maps "analysis 1", "robotics"… to caps; Explainer panel 3 lists those four courses) | For anyone else the explainer shows other people's course names. | **Replace** the explainer copy with the user's own courses or a generic sentence. The caps logic stays. | S | Low |
| 16 | **About: "Version", "Storage" rows** | Low value, but harmless. | Keep; move to the bottom of About. | S | None |

Not proposed for cuts (they earn their place): the study loop, FSRS ratings, the Study options
sheet itself, sync/account, `.apkg` import/export, the note overlay for source links, the gradient
system (it's one renderer, already lazy and offscreen-paused), the session-complete sheet.

---

## (b) The straightforward target flow

Five jobs, five obvious paths. This **absorbs nav-structure.md proposals 1–4 and 7**, keeps
**5 and 6** (catch-up returns to study; note overlay in history) as-is, and adds the import and
onboarding changes.

```
Today      "N cards due" hero (gradient) · [Study] · Catch up offer when behind
           · courses with cards due today (compact; no "See all")          ← #6, nav 3
Subjects   all courses → course → lesson → study
           header: [+ Add cards]  → Add cards page (one home)            ← #1, #2, nav 4
           course page: [Study all] · Study options (sheet: pace + exam date + limits)
Progress   On track? · Weak spots · Activity calendar · More stats ›     ← #8, nav 2
Notes      only when bundled notes apply to the user's cards              ← #11
Settings   Account · Appearance (5 controls) · Study (retention, limits, courses →
           sheet) · Data (export .apkg, advanced) · About (How it works · Replay intro)
                                                                          ← #4, #5, #7, nav 1
```

**Add cards** (replaces "Import Anki package" and "Make decks with AI" as two pages):

```
Add cards
├─ ✦ Make cards with your AI   (gradient card, primary)    → Import with your AI (d)
├─ Paste cards                  textarea / .txt file        → preview → Confirm
├─ Anki package (.apkg)         existing file picker         → preview → Confirm
└─ Advanced: coding agents & Obsidian (disclosure → current skill zip + guide)
```

All four routes end in the **same** preview and confirm screen (`mergeImport` → `onCommit`), so
there is one mental model: *get cards → check preview → confirm*.

**Routes** (proposal 7, `routes.ts`): `#/add` (was `#/import`, kept as an alias), `#/add/ai`,
`#/add/paste`; `#/progress` and `#/progress/<chart>` (aliases from `#/calendar`/`#/insights`);
`#/settings/<area>`; `#/intro` for the replayable onboarding. One table defines each route's
parent, so every back link comes from data.

**Tabs stay at five**, but Notes becomes conditional. Most students will see four: Today ·
Subjects · Progress · Settings.

---

## (c) Onboarding redesign

### Today

Five progress segments: Welcome → Sign in → Choose start (2–3 nested views, embeds the full
Import or AI guide page) → three swipeable explainer panels → Done. The explanation comes **after**
the import decision, so a student chooses between Anki/AI/Starter before knowing what a card or a
rating is. Subjects are never explained.

### Target: explain first (4 short animated steps), then set up (2 steps)

```
1 Cards that come back    2 Rate honestly    3 Courses & lectures    4 Get your cards in
          ── explain (swipe, skippable) ──                           ── set up ──
                                              5 Sign in (optional, inline)   6 Ready
```

Steps 1–4 are a single swipeable explainer (reuse `Explainer.tsx`: its drag, rubber-band,
momentum and offscreen-pause logic are already right; it just gets 4 panels instead of 3). A
**Skip** link sits top-right on 1–3. Step 4 is the actual import chooser. Sign-in is moved after
the student has seen value and is offered as one row ("Sync across devices"), not a gate. The
existing auth gating in `flow.ts` (`onboardingGate`, `accountOutcome`) is unchanged; only the
step order and copy move.

Shared visual stage: every explainer panel sits on **one** `<Ambient variant="card" scrim={0.55}>`
surface that persists across panels (it does not remount per panel; the track slides over it).
That is a single WebGL context, already lazy-loaded, paused offscreen and in hidden tabs, with the
CSS mesh as the no-WebGL fallback. The animated pieces sit on top as DOM/SVG and use only
transform, opacity and `stroke-dashoffset`.

Motion tokens: `--ease-out` (0.23,1,0.32,1) for entrances, `--ease-move` (0.65,0,0.35,1) for
on-screen movement, `--dur-fast` 150ms for feedback. These are first-run, seen-once moments, so
per the motion spec they get "marketing" room (entrances up to 600ms, stagger 60–120ms), but
**nothing blocks the Next button**: it is live the moment the panel arrives.

Choreography rule for every panel: **the slide is the text's entrance** (one entrance per
container). Title and lead don't animate on their own; only the visual plays, starting
`120ms` after the panel settles (`transitionend` on the track, or immediately on direct
navigation).

#### Step 1: "Cards that come back"

- **Title:** Each card comes back right before you'd forget it
- **Lead:** Flipwise predicts when a memory is about to fade and shows you the card just in time. Every review makes the next gap longer, so a few minutes a day keeps a whole course in your head.
- **Animation:** the existing `CurveVisual` (forgetting curve, real ts-fsrs gaps from `goodChain(5)`, glyph hops between catches). One change: on each catch, a 6px flashcard chip lifts out of the curve (translateY −6px, opacity 0→1→0 over 360ms, `--ease-out`), so "review" = "card". The gap labels (`10m · 1d · 3d · 9d · 1mo`) land as the glyph arrives.
- **Timing:** total ≈ 3.2s (existing timeline). Lead = curve draw. Support = gap labels, overlapping each catch. Decoration = chip, landing in the last 20% of each catch.
- **Gradient:** the shared stage at `scrim 0.55`; the curve stroke uses `--g3` for contrast.
- **Reduced/Off:** the complete static frame (all segments drawn, glyph at the end, labels visible). This is already what `CurveVisual` does under `motion !== 'full'`.

#### Step 2: "Rate honestly"

- **Title:** Your rating sets the next gap
- **Lead:** After you flip a card, tell Flipwise how it went. Be honest: rating Good when you guessed only means you'll forget it later.
- **Animation:** a single demo card in the center flips (rotateY 0→180°, 420ms, `--ease-move`, `backface-visibility` already in `.card-flipper`), revealing the answer. Then the four rating buttons slide up together (translateY 8px→0, opacity, 200ms, no stagger: they're one control). Below them the existing `RatingsVisual` bars grow from the left (scaleX, origin left, 30ms stagger Again→Easy, ~300ms total) with the **real** next-gap per rating (`ratingOutcomes()`). The student can tap any button: that bar pulses (scale 1→1.03→1, 150ms) and the caption updates. "Good" is preselected.
- **Meaning chips** under each button: *Again: forgot* · *Hard: struggled* · *Good: got it* · *Easy: instant*.
- **Timing:** flip at 120ms; buttons at 540ms (they land as the flip settles); bars at 600–900ms.
- **Gradient:** the same stage; the rating buttons keep their solid tone colours (no gradient on controls).
- **Reduced:** the card is shown already flipped; buttons and bars are static; tapping still updates the caption (opacity crossfade ≤100ms). **Off:** the same, no fade.

#### Step 3: "Courses & lectures" (new)

- **Title:** Your courses, lecture by lecture
- **Lead:** Cards live in courses, split into lectures. Study everything that's due with one tap, or focus on one course or lecture before its exam. Each course gets its own daily limit of new cards, so nothing snowballs.
- **Animation:** cheap CSS only. A loose pile of 9 small card chips (3 hues = `--hue-analysis/robotics/physics`) **sorts itself**: each chip translates to one of three course columns (translate + rotate 0, 480ms `--ease-move`, staggered by importance, not DOM order: the first chip of each column at 0/40/80ms, the rest +60ms, total ≤ 560ms). Course labels fade in at the column heads as the first chip lands. A small "Today" pill then pulses once over the middle column ("due today": opacity + scale .96→1, 200ms). **Carry**: the columns are one flex row; the chips are positioned children, so the "sort" is one transform per chip.
- **Labels:** generic course names ("Biology", "Economics", "Programming") so it reads for anyone. AI&R users who chose the starter set see their real course names (reads `imported.subjects`, up to 3).
- **Gradient:** only the shared stage. Column heads use the subject hue as a flat fill, not extra gradient strips, because the rule is one gradient surface per screen.
- **Reduced/Off:** chips are already sorted; labels are visible; no pulse.

#### Step 4: "Get your cards in" (set-up chooser)

- **Title:** Bring your lectures in
- **Lead:** Turn your slides into cards with the AI you already use, or bring an Anki deck. You can always add more from Subjects.
- **Choices** (one gradient hero + two plain rows):
  1. **✦ Make cards from my slides with AI**: a full-width `hero-surface` with `<Ambient scrim={0.6} scrimPx={360}>`. The subtitle says "ChatGPT, Claude or Gemini · about 5 minutes per lecture". It opens the "Import with your AI" flow (d), embedded.
  2. **I have an Anki deck (.apkg)** opens the existing embedded Import page.
  3. **AI & Robotics starter set** with the subtitle "For AAU AI & Robotics students", opening the existing `StarterPicker`.
  4. Plain link: **Skip for now**.
- **Animation:** the hero's own gradient only (animated if Gradient motion allows). The three rows don't stagger (rule: no stagger on choice lists). Pressing feedback: scale .97 (existing).
- **Reduced:** the gradient is still (already enforced by `gradientMotionLocked`).

#### Step 5: Sign in (moved, optional)

The same component as today's account step, re-titled **"Keep your cards on every device"**,
with **Not now** always visible (not only after two failures). It is skipped automatically when
Firebase isn't configured or the user is offline (`canContinueOffline`). Signed-in users with
cloud decks still short-circuit to Done (unchanged `accountOutcome`).

#### Step 6: Ready

The existing Done hero (`Ambient scrim 0.7`, check badge). Copy: "**You're set.** {N cards across
M courses}. Open Flipwise once a day: Today shows what's due." The check badge draws its
stroke (`stroke-dashoffset`, 280ms) after the badge scales .9→1 (200ms): a sequence, because
the cause comes before the effect. Reduced: static badge.

### Timeline (steps 1–3, per panel arrival)

| Element | Role | Starts | Duration | Motion | Relationship |
| --- | --- | --- | --- | --- | --- |
| Panel (title + lead) | Lead | 0 | 280ms (`--dur-sheet`, `--ease-drawer`) | track translateX | — |
| Visual's main action (curve / flip / sort) | Lead | 120ms after settle | 420–3200ms | transform/opacity/dash | Sequence after the slide |
| Labels, buttons, bars | Support | land with the main action | 150–300ms | opacity + ≤8px | Overlap |
| Chips, pulses, glints | Decoration | last 20% of the main action | 150–360ms | opacity/scale | Synced to impact |
| Gradient stage | Static (it animates continuously, never re-enters) | — | — | — | Carries all panels |
| Next button, dots, Skip | Static | — | — | — | Always interactive |

**What doesn't move:** the title and lead (the slide is their entrance); the Next button (it must be
tappable immediately); the dots (state only); the choice rows in step 4 (high-stakes choice, no
stagger); the gradient stage between panels (one surface, no remount).

**Interruption:** swiping or clicking Next mid-animation calls `getAnimations({subtree:true}).forEach(a => a.finish())`
on the outgoing panel, so it's left complete if the user swipes back. The incoming panel's visual
starts fresh. This is the same pattern as today's offscreen pause.

**Feel check (needs a recording):** whether step 3's sort reads as one wave or nine separate moves
(scrub ~200–400ms), and whether the step-2 flip → buttons handoff overlaps enough to read as one
gesture.

### Rerun entry

- **Settings → About → "Replay intro"** (renames "Show welcome again"). It opens `#/intro`, which
  shows steps 1–3 only, with a "Done" that returns to Settings. Replaying never re-runs set-up or
  sign-in, and never touches `flipwise.onboarded.v1`.
- **Settings → About → "How Flipwise works"** points to the same `#/intro` (the two entries
  merge; `#/how-it-works` becomes an alias).
- **Add cards** page footer: a "How do cards, ratings and courses work?" link to `#/intro`.
- Persistence: `OnboardingProgress.panel` already clamps to `0..2`; widen it to `0..3` and add
  the new step ids in `flow.ts` (`STEPS = ['learn','start','account','done']`, with `learn`
  internally paged). `restoreProgress` must map old saved `step: 'welcome'` to `learn` (panel 0)
  so a half-finished old onboarding doesn't crash.

---

## (d) "Import with your AI"

### What the importer supports today (checked in code)

- `ImportPage` accepts **only** `.apkg`/`.colpkg` (`/\.(apkg|colpkg)$/` check, `ImportPage.tsx:52`),
  parsed in a worker by `parsePackage` (sql.js + fflate/fzstd). Basic cards only; cloze, image
  occlusion and audio are kept as raw fields with a warning.
- Cards render as **sanitised HTML + KaTeX auto-render** (`anki/content.tsx`). Delimiters:
  `$$…$$`, `\[…\]`, `\(…\)` and `$…$`.
- Flipwise exports `flipwise-deck` / `flipwise-collection` JSON but **cannot import it**.
- `skills/flipwise-deck-maker/scripts/make_apkg.py` turns a strict `cards.json`
  (`deck`/`front`/`back`/`tags`/`source`/`id`, deck = `Root::Subject::Lecture`, source must be
  `obsidian://`) into an `.apkg`. It needs Python, so it's for coding agents, not chat.
- The deck path maps to the app: `Root::Course::Lecture` → collection label / subject / lesson.

### Format choice: **Flipwise card text v1** (a code block to paste, or a `.txt` file)

| Option | AI can emit reliably? | Already importable? | Verdict |
| --- | --- | --- | --- |
| `.apkg` | Only with a code sandbox (ChatGPT ADA can; Gemini/Claude chat often can't; mobile apps can't) | Yes | ✗ as the primary path |
| `cards.json` (existing schema) | **No.** LaTeX in JSON needs every backslash doubled. Models regularly emit `"\frac"`, and JSON silently turns `\f`, `\b`, `\n`, `\t`, `\r` into control characters, so `\frac`, `\beta`, `\nabla`, `\theta` and `\rho` corrupt **without a parse error**. It also requires an `obsidian://` source that a chat AI doesn't have. | No (needs Python) | ✗ |
| CSV/TSV | Commas and quotes in answers; tabs get turned into spaces when copying from chat UIs; multi-line answers break | No | ✗ |
| **Line-based text** (`Q:`/`A:` with `# Deck:` headers, header and END lines) | **Yes.** No escaping, LaTeX as written, multi-line answers are natural, the END line detects truncation, and repeated blocks concatenate | Q:/A: already exists as `make_apkg.py --from-markdown`; the TS parser is new | ✓ |

Decision: **Flipwise card text v1**. It extends the Q:/A: mode the deck-maker already has with
per-block deck headers, tags and sources. It goes through the **same** `ImportedData` →
`mergeImport` → preview → `onCommit` path as `.apkg`, so sync, GUID upserts and progress
preservation are identical.

### Format spec (normative)

```
FLIPWISE CARDS v1                      ← required first non-empty line of a block
# Deck: Group::Course::Lecture         ← exactly 3 non-empty parts; applies until next # Deck:
Q: question (may continue on following lines until A:)
A: answer (may continue on following lines until the next Q:/Tags:/Source:/ID:/# Deck:/END)
Tags: core formula                     ← optional; space-separated [A-Za-z0-9_-]+
Source: L05 slides, slide 3            ← optional; one line of plain text
ID: optional-stable-id                 ← optional; [A-Za-z0-9_.:-]{1,80}; for hand-edited updates
                                       ← blank line between cards (not required)
END FLIPWISE CARDS                     ← required last line of a block
```

- A paste may contain **several blocks**: a big lecture split into parts, or several lectures.
  Text outside blocks (the AI's chatter, or code-fence lines like ```` ```text ````) is ignored.
- **Content → HTML** (the parser's job, so the AI never writes HTML): HTML-escape `& < >`;
  `**x**` → `<b>`; `` `x` `` → `<code>`; consecutive `- ` lines → `<ul><li>`; other newlines →
  `<br>`. Math is left untouched (escaping `<` inside math is fine: KaTeX auto-render reads text
  nodes, so `&lt;` comes back as `<`). **`\$` → `<span>$</span>`**: auto-render's opening
  delimiter is not escape-aware (`splitAtDelimiters.ts`), so a lone currency `$` in economics
  cards would otherwise start math. Wrapping it in its own text node isolates it.
- **GUID**: `ID:` if present, else `sha256(JSON.stringify([deck, questionText]))[:32]` (the
  raw question text, before HTML conversion). If the AI rewrites only an answer, re-importing
  **updates** the card and keeps its progress; the same question in a new deck is a new card. This
  matches `make_apkg.py`'s design (front-hash), minus the source path, which chat output varies.
- **Card mapping**: `ImportedCard` with `format: 'anki'` (so the existing sanitiser and KaTeX
  renderer apply), `ord: 0`, `fields: {Front, Back, Source}`, `tags`, `deckPath`,
  `queuePosition` = order in the paste, `source` = the `Source:` text. Subject/lesson ids use the
  same `anki-${encodeURIComponent(group::course)}` / `encodeURIComponent(lecture)` scheme as
  `parsePackage`, so a later `.apkg` of the same course merges into the same subject.
- **Source display**: today a non-`obsidian://`/`https://` source is not shown (`sourceUrl`
  returns undefined). Add: plain-text source shown as muted text under the answer ("L05 slides,
  slide 3"). This is a one-line branch in `content.tsx`.

### Validation (all with line numbers; nothing is imported until it's clean)

| Severity | Check | Message (example) |
| --- | --- | --- |
| Error | No `FLIPWISE CARDS v1` line | "This doesn't look like Flipwise cards. Copy the whole code block from your AI." |
| Error | Block without `END FLIPWISE CARDS` | "Line 214: the cards stop mid-way. Your AI's reply was probably cut off. Ask it: *continue from the last card*." Offer **Import the 37 complete cards** (drop the incomplete last card). |
| Error | `# Deck:` without 3 parts | "Line 3: deck needs Group::Course::Lecture." |
| Error | Card before any `# Deck:` | "Line 5: card has no deck." |
| Error | `Q:` without `A:`, or a second `A:` | "Line 12: question has no answer." |
| Error | Bad tag / bad ID / duplicate ID | "Line 18: tags can only use letters, digits, - and _." |
| Warning | Duplicate question in the same deck | "2 cards ask the same question (lines 40, 88). The second one is skipped." |
| Warning | Answer > 60 words | "3 long answers. Long cards are hard to rate honestly." (Imports anyway.) |
| Warning | Doubled backslashes (`\\(`, `\\frac`) | "Looks like the math was double-escaped. **Fix automatically**" (replaces `\\` → `\` outside `\\\\`). |
| Warning | Unknown label line (`Hint:`, `Note:`) | It's kept as part of the previous field, with a note. |
| Warning | Course name differs only by case/spacing from an existing subject | "'cell biology' looks like your course 'Cell Biology'. Merge?" (uses the existing name). |

### Preview before import

The existing preview, simplified per audit #13: a one-line summary ("**42 new cards** · 3
updated · Cell Biology › L03 Mitochondria"), the course tree, and **the first 3 cards rendered**
(front and back, with KaTeX) so math errors show before import, plus the warnings list. Then
**Confirm import**. The same component serves `.apkg`.

### Screens

**Add cards → Make cards with your AI** (`#/add/ai`, also embedded in onboarding step 4):

1. **Hero** (gradient `hero-surface`, `Ambient scrim 0.6`): "Make cards from your slides" ·
   "Works with ChatGPT, Claude or Gemini. Your AI asks a few questions about your courses, then
   turns each lecture PDF into cards you paste here."
2. **Three numbered steps** (plain group, no gradient):
   1. **Copy the prompt** with a big **Copy prompt** button (the full text from
      `ai-import-prompt.md`, imported with `?raw`). On success the button morphs to "Copied ✓"
      (150ms crossfade + blur 2px, per emil). If clipboard access fails, use the existing
      `AiGuidePage` manual-select textarea fallback. Secondary: **Open ChatGPT / Claude / Gemini**
      links (plain https, new tab; no prefill, so nothing about the user is sent anywhere).
   2. **Answer its questions, then upload your slides**, one lecture at a time. Hint: "Big
      lecture? It will split it into parts. Say *next* for the next one."
   3. **Paste the cards here** opens Paste cards.
3. A collapsed **"What does the prompt say?"** disclosure shows the full prompt read-only (trust:
   students can see exactly what they're pasting into their AI).

**Add cards → Paste cards** (`#/add/paste`): a monospace textarea (paste target, autofocus,
`spellcheck=false`), **or choose a .txt file**. A live parse runs on paste/input (debounced 250ms; it's
pure string work, so no worker is needed under ~1 MB). It shows "Found 42 cards in 2 lectures" or the
first error inline. **Check cards** opens the preview. The draft is kept in `sessionStorage` so
switching to the AI app and back doesn't lose it (iOS PWA reloads).

**Mobile reality**: on a phone, the student copies the prompt in Flipwise, switches to the ChatGPT
app, uploads PDFs from Files, long-presses the code block → Copy, and switches back. Every step
works with copy and paste only; no file download is needed. Desktop users can also save a `.txt`.

### Implementation spec (for Phase 2, not done here)

- `src/anki/cardText.ts`: `parseCardText(text, name) → { data: ImportedData, errors: Issue[], warnings: Issue[] }`,
  pure and synchronous. The throwaway reference parser used for validation is in
  `~/.t3/scratch/flipwise-simplify/zz-ai-import-scratch.test.ts` (≈60 lines; a starting point).
- `ImportPage`: accept `.txt` in the file input/drop, route to `parseCardText`, plus a `paste` mode.
  Everything after `setPreview` is unchanged.
- `content.tsx`: plain-text source display.
- `AiImportPage.tsx` replaces `AiGuidePage` as the default; `AiGuidePage` becomes the "Advanced"
  disclosure content.
- Tests: the sample file, the prompt's embedded example (keeps prompt and parser in lock-step),
  truncation, the double-backslash fix, `\$` currency, the GUID being stable across answer edits, and
  merging into an existing `.apkg` subject.
- Optional: teach `make_apkg.py --from-text` the same format, so the skill and chat paths share
  one format.

### Validated in this phase (throwaway test, not committed)

`docs/ai-import-sample.txt` and the example block inside `docs/ai-import-prompt.md` were parsed
by a reference parser, converted to `cards.json`, packaged by the **existing**
`make_apkg.py` and read back by the **existing** `parsePackage`. Result: 2 courses under
collection "Spring 2027" (Cell Biology › L03 Mitochondria, 3 cards; Microeconomics ›
L05 Elasticity, 3 cards). `\[\varepsilon = \frac{\%\Delta Q_d}{\%\Delta P}\]` survived
byte-for-byte, `**bold**` → `<b>`, `- ` lists → `<ul>`, and `<` inside math was escaped safely. The
GUIDs stayed the same after an answer-only edit, and truncation, missing answers and bad decks were all
reported with line numbers. 4/4 tests passed. Finding along the way: `parsePackage` returns a
lecture's cards in card-row-id order (hash-based for generated packages), not in source order.
Study order uses `queuePosition`, so it's fine; any "first 3 cards" preview must sort by
`queuePosition`.

### The master prompt

The full text is in [`docs/ai-import-prompt.md`](ai-import-prompt.md). That file contains **only**
the prompt, so `import prompt from '../../docs/ai-import-prompt.md?raw'` gives the exact string to
copy. Design notes:

- **Interview first, in three short rounds** (courses/label/language → exams/learning goals →
  style/density/emphasis/level), with defaults in brackets so a lazy "idk, just go" still works.
  It ends with a ≤6-line plan to confirm.
- **One lecture per upload**, deck named `L<n> <title>`. Big PDFs are split into ~25-card parts,
  each a complete block, and the AI waits for "next". This is what the END line and multi-block paste
  are for.
- **Quality bar**: one fact per card, ≤40-word answers, self-contained questions, no answer
  leakage, no trivia (with an explicit "could this be examined?" test), lists split, a formula
  card plus an application card, fill-in-the-blank as the cloze substitute (Flipwise has no cloze
  rendering), grounded in the slides with a `check` tag instead of guessing, and translation that keeps
  the original term once.
- **Figures**: describe them in words, or skip them and report it; tag `figure`.
- **No duplicates across lectures**: a running concept list per course.
- **After each block**: a ≤5-line report (count, slides covered, skipped slides with reasons,
  doubts, next step).
- **A silent 7-point self-check** before every block (format, decks, Q/A pairing, atomicity, grounding,
  LaTeX, density).
- **Updates**: on a re-upload, unchanged questions are kept word-for-word, so GUIDs match and the
  cards update instead of duplicating.

---

## Gradient surfaces: where they earn it

Rule: **one gradient surface per screen, on the thing that says "this is the moment"**. Never on
lists, controls or the study card.

| Surface | Today | Proposal |
| --- | --- | --- |
| Today due hero | ✓ | Keep |
| Subject hero | ✓ | Keep |
| Onboarding explainer stage (steps 1–3) | ✗ | **Add**: one persistent `Ambient` behind all panels |
| Onboarding step 4 "Make cards with AI" choice | ✗ | **Add**: hero card |
| Add cards → AI hero | ✗ | **Add** |
| Import / Paste done | ✓ | Keep |
| Onboarding Ready | ✓ | Keep |
| Progress → "On track?" summary | Calendar summary ✓ | Move it to the top of Progress |
| Session complete sheet | ✓ | Keep |
| Settings appearance preview | ✓ (scrim tuned) | Keep |
| Import preview, Paste textarea, Settings lists | ✗ | **Don't add**: they're work surfaces |

---

## Decisions needed from Joseph

1. Approve the cut/merge/hide list (a). The suggested first batch, low risk and high impact: #1, #2, #3, #6, #9, #13.
2. Format: Flipwise card text v1 as specified (d). Should `make_apkg.py` learn it too?
3. Onboarding order: explain-first, with sign-in after import (c).
4. Notes tab: conditional, or keep it for everyone?
5. Demo decks: hide now, cut the seeded history later?
