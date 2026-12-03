# Simplify plan: implementing the approved audit

Status: **plan only**. Joseph approved all 16 items in [`simplify-audit.md`](simplify-audit.md) §(a) and the
target flow in §(b). Branch `feat/simplify-onboarding`, written against `188fdc1`. Nothing in `src/` is
changed by this doc. Line numbers are approximate and will drift; search by the quoted string instead.

Ground rules for the implementing engine:

- **One commit = one item (or one safe slice)**, and each commit is green on its own: `npm test`, `npm run build`,
  `node scripts/gradient-contrast.cjs`. You can stop after any commit.
- **No sync schema change.** `AppearanceSettings` keeps every field, and `sanitizeSettings` and `DEFAULT_SETTINGS`
  stay byte-identical (see §3). Anything we hide is overridden at render time and never rewritten in storage.
- **Old links keep working**: every removed route becomes an alias in `routes.ts` (§2).
- Delete code only once nothing imports it (`grep` first). Don't leave dead exports behind.

---

## 0. Where each item stands (Phase 2 already shipped some of the work)

| # | Item | State at 188fdc1 | Left to do | Risk |
| --- | --- | --- | --- | --- |
| 1 | AI guide → Import with your AI | `AiImportSheet` + `AiImportFlow` shipped. `AiGuidePage` is still a route (`#/ai-guide`), and About still has a "Deck maker guide" row | Make `#/ai-guide` an alias of `#/add/advanced`; cut the About row | Low |
| 2 | Paste / `.txt` import | Done (`cardText.ts`, `accept=".apkg,.colpkg,.txt"`) | Nothing | — |
| 3 | Onboarding start reorder | Done (`Bring your lectures in`, AI hero first, starter labelled) | Gradient change in §5 | — |
| 4 | Two study-pace editors | Both exist | Merge (§1.4) | **Med** |
| 5 | Appearance 11 controls | All 11 | 5 + Palette nested (§1.5) | **Med** (data) |
| 6 | Today repeats Subjects | Full `SubjectGroup` + "See all" | Due-only rows (§1.6) | Low |
| 7 | Settings one long page | One page | Sub-pages (§1.7) | **Med** (routing) |
| 8 | Calendar + Insights | Segmented switch in one tab | Progress tab (§1.8) | **Med** (perf) |
| 9 | Flipwise JSON export | In `DataSettings` | Cut (§1.9) | Low |
| 10 | Demo decks controls | Top level in Data | Move under Data → Advanced (§1.10) | Low |
| 11 | Notes tab | Always shown | Conditional (§1.11) | Low–Med |
| 12 | Catch up ×3 entries | Today row, subject hero, study header | Today row + in-study offer (§1.12) | Low |
| 13 | Import preview | `ImportPreview` shared, "Keep my Anki progress" shown only when `revlog.length > 0` | Pin it with a test only | — |
| 14 | "Saved locally" footer | On every tab (`main.tsx`, `.app-footer`) | Delete | Low |
| 15 | Hard-coded course names | Explainer uses `DEFAULT_COURSES = ['Biology','Economics','Physics']` + real names | Pin it with a test only; `courseCap()` stays | — |
| 16 | About Version/Storage | Mid-list | Move to the bottom | None |

---

## 1. Per-item spec

### 1.1 / 1.16 About cleanup (#1 rest, #16)
- `src/AppearancePage.tsx` About group: delete the `Deck maker guide` `NavRow` (its `guideUrl` import goes too, unless
  `AiGuidePage` still uses it: it does, so keep the virtual module). Delete the `How Flipwise works` NavRow, because
  `#/how-it-works` becomes an alias of `#/intro` (§2). Order: `InstallRow`, `Replay intro`, then `Version`, `Storage`.
- `main.tsx`: the `how-it-works || intro` branch renders the title `Intro walkthrough` only.

### 1.4 Merge the two study-pace editors (#4), **risky**
Target: **the Study options sheet is the only pace/exam editor.** Settings → Study keeps *Desired retention*,
*Daily limits (all courses)* and a course list that opens the sheet.

- `src/study/StudySettingsSection.tsx`: delete the `pace-block` "Pace preset / Apply to all" group, the
  `ForecastPanel` column and the `useForecast` call (and the `study-settings-split` wrapper, which becomes one
  column). Keep the retention `Segmented`, the global new/day slider, the reviews/day switch and slider, and the course rows plus footer.
  Drop the props `onApplyPresetAll`, `logSignature`, `secPerAnswer`, `states` if they become unused (check them).
  The footer copy becomes "Tap a course to set its pace, exam date and limits."
- `main.tsx`: delete `applyGlobalPace` and its `onApplyPresetAll` plumbing. `secPerAnswer` is still needed by the sheet.
- `src/studyOptions.ts`: delete `applyPresetToAll` **only if** nothing else imports it (`grep applyPresetToAll`), along with its
  test cases in `studyOptions.test.ts`. `applyPreset` (per course) stays.
- **Data**: `settings.pace` stays in the type and in storage (it syncs and older clients read it). Nothing writes
  it any more. Limit sliders keep writing `pace: 'custom'` (harmless; it keeps old clients consistent). Per-course
  `subject.study` (`preset`, `targetDate`, limits) is untouched, so no migration is needed.
- The sheet is unchanged, apart from its `global.newPerDay` notice ("Global limit is N/day…"), which now points to
  "Settings › Study" (copy only).
- Perf win: Settings no longer runs `forecast()` at all. The forecast only runs in the sheet.

### 1.5 Appearance 11 → 5 (#5), **data-sensitive**
Visible: **Theme · Text size · Motion · Accent · Gradients (on/off)**, with **Palette** as a nested row that only
renders when Gradients is on. The live card preview and the gradient preview stay.

Hidden prefs: the stored value is kept, and the render uses a forced value:

| Pref | Stored key (inside `flipwise.appearance.v1`, synced as `settings~appearance`) | Renders as | Why |
| --- | --- | --- | --- |
| `cardStyle` | `cardStyle` | `'classic'` (forced) | removes 2 CSS variants from QA |
| `font` | `font` | `'system'` (forced) | same |
| `gradientBackground` | `gradientBackground` | `false` (forced) | same |
| `gradientIntensity` | `gradientIntensity` | `'bold'` (forced) | contrast is tuned for bold; drops `subtle` from the contrast matrix |
| `gradientMotion` | `gradientMotion` | **stored value is respected** (`resolveGradientMotion` unchanged; Motion < Full still forces still) | it's an accessibility preference; overriding a stored "still" would add motion. Escape hatch: when the user turns **Gradients** on (off → on), also write `gradientMotion: 'animated'` |

Implementation:
- `src/settings.ts`: add `export function renderedAppearance(s): AppearanceSettings` returning
  `{ ...s, cardStyle: 'classic', font: 'system', gradientBackground: false, gradientIntensity: 'bold' }`.
  `applyAppearance` calls it first. **Do not** touch `sanitizeSettings`, `DEFAULT_SETTINGS`, `loadSettings`,
  `saveSettings` or the types (all four are read by `sync/merge.ts` → `hashValue(settings)`; changing them re-stamps
  every device's settings record and makes an older client overwrite a newer one).
- `src/AppearancePage.tsx`: delete the Card style, Font, App background, Gradient motion and Intensity rows, along with
  `CARD_STYLE_OPTIONS`, `FONT_OPTIONS`, `GRADIENT_MOTION_OPTIONS` and `GRADIENT_INTENSITY_OPTIONS`. Groups become: preview ·
  "Look" (Theme, Accent) · "Reading" (Text size, Motion) · gradient preview · "Gradients" (switch + Palette).
- Leave the CSS for glass/paper/rounded/serif/gradient-bg/subtle in place in this commit, because it's dead but harmless. A
  separate last commit (C19) deletes the selectors `[data-card-style="glass|paper"]`, `[data-font="rounded|serif"]`,
  `[data-gradient-bg="on"]` and `[data-gradient-intensity="subtle"]` and drops `subtle` from `INTENSITY` in
  `scripts/gradient-contrast.cjs`. `applyAppearance` keeps writing the dataset attrs (with forced values), so no
  selector or MutationObserver (`Ambient.subscribe`) breaks.

### 1.6 Today shows only due courses (#6)
- `main.tsx`: hoist `const todayQueue = useMemo(() => queue(catalog, studyLog, previewAt, limits))` (same deps
  and Today guard as `todayCounts`). Derive `todayCounts = queueCounts(todayQueue, log, states)` and
  `dueBySubject: Map<subjectId, number>` by one pass over `todayQueue`. **No extra scheduling work.**
- `SubjectsGroup.tsx` `SubjectGroup`: add an optional `only?: ReadonlyMap<string, number>` prop. When it's set, filter
  `subjects` to ids in the map and show `"{n} due"` as the row value; when it's empty, render nothing (Today's hero already
  says "0 cards available"). The empty-decks hero still shows when `subjects.length === 0`.
- Today: delete the `SectionHeader` "See all" action. The section title becomes "Due today" and is hidden when the map
  is empty.
- The open/closed state (`openSubjectIds`) is shared with Subjects. Leave it as is.

### 1.7 Settings split into sub-pages (#7), **risky (routing)**
Routes: `#/settings` (root) · `#/settings/account` · `#/settings/appearance` · `#/settings/study` · `#/settings/data`
· `#/settings/about`. Each sub-page has `PageHeader backHref="#/settings" backLabel="Settings"`.

- New `src/settings/SettingsRoot.tsx`: a `<div className="settings-root">` holding one `Group` of `NavRow`s, with one-line summaries:
  Account ("Signed in as …" / "Not signed in"; the row is hidden when Firebase is unconfigured, same as today) ·
  Appearance (`"Dark · Gradients on"`) · Study (`"90% retention · 40 new/day"`) · Data (`"Export .apkg"`) · About
  (`"Version 0.1.0"`).
- Split `AppearancePage.tsx` into `src/settings/AppearanceSettings.tsx` (the appearance section from §1.5),
  `src/settings/AboutSettings.tsx`, and route the existing `AccountSection`, `StudySettingsSection` and
  `DataSettings` directly. Then delete `AppearancePage.tsx` (keep one lazy chunk, `src/settings/index.tsx`, exporting
  `SettingsScreen({area, ...props})`, so switching sub-pages never shows a Suspense fallback).
- `main.tsx`: the `parts[0] === 'settings'` branch passes `area = parts[1]`. The props stay as they are now. Compute
  `demoReviewCount` only when `area === 'data'`.
- The tab bar highlights Settings for any `#/settings/*` (it already uses `parts[0]`). `isTopTabRoute` stays true only
  for the root.
- **Sheet over sub-page**: Settings → Study → course row opens the Study options sheet over `#/settings/study`. That's fine, since
  the sheet is the single editor now.

### 1.8 Progress tab = Calendar + Insights (#8), **risky (perf, routes)**
Routes: `#/progress` (overview) · `#/progress/stats` (today's `InsightsView`, all 12 cards) ·
`#/progress/stats/<chart>` (today's `InsightDetailPage`). Tab label **Progress**, icon `CalendarTabIcon`.

`#/progress` = new `src/progress/ProgressPage.tsx` (lazy):
1. **On track?** (`hero-surface` + `<Ambient scrim={0.7}>`, moved from the Calendar summary, so it's the screen's one
   gradient). One row per course **with an exam date** (`subject.study?.targetDate`): "Analysis 1 · exam in 12 days ·
   on track" / "34 cards behind". Compute it with **cheap arithmetic, not `forecast()`**: `resolveCourse(subject, settings,
   unseen, today)` (already used by the sheet; it's O(1)) gives `newPerDay`. `behind = max(0, unseen − newPerDay × daysLeft)`.
   With no exam dates, show the streak/this-month cells from today's `cal-summary`, plus a link "Set an exam date" that
   opens the Study options sheet for the first course.
2. **Weak spots**: the top 5 weak lessons and the top 3 leeches from `insights/aggregate.ts` (the same data the Subjects &
   lessons and Leeches cards use). Rows link to `#/study/<subject>/<lesson>`. Run the aggregation in
   `useDeferredValue` / after the first frame (copy the `showBelowFold` rAF pattern from `InsightsView`).
3. **Activity**: `CalendarPage` content embedded. Add an `embedded` prop that skips its `PageHeader` and
   `cal-summary` (now in block 1). The day-detail panel is unchanged.
4. **More stats ›** `NavRow` → `#/progress/stats`.

Edits:
- `main.tsx`: delete `calendarModeControl` and the `Segmented`. The `calendar`/`insights` branches become a
  `progress` branch (`parts[1] === 'stats'` → `InsightsRoute chartId={parts[2]}`). `insightsRange`/`insightsSubject`
  state stays in `App`.
- `InsightsView.tsx`: 13 hrefs `#/insights/<id>` → `#/progress/stats/<id>`. `InsightDetailPage.tsx`:
  `backHref="#/progress/stats"`, `backLabel="More stats"`. `InsightsRoute`/`CalendarPage`: drop `headerAccessory`.
  The stats page header is "More stats" with a back link to `#/progress`.
- `StudySession.tsx` session-complete "View calendar" → `href="#/progress"`, label "View progress".
- No data change. `seedDemoHistory` is untouched.

### 1.9 Cut Flipwise JSON export (#9)
- `DataSettings.tsx`: delete the `Export Flipwise JSON` row and the `else` branches of `download`. The signature
  becomes `download()` (apkg only). Keep the subject picker, since `.apkg` export uses it.
- `anki/package.ts`: delete `exportFlipwise` (lines ~483–500); `package.test.ts:161`: delete that case.
- **Nothing imports this format.** Checked: no import path reads `flipwise-deck`/`flipwise-collection` output. The
  **only** other `flipwise-deck` reader is `demoSubjects.ts`, which imports `decks/intro-to-robotics.flipwise.json`
  at **build time** with its own schema (`$schema deck-v1`, `subject`, `sections`). Keep that file and `demoSubjects.ts`.
  `.cursor/skills/verify-flipwise/**` and `README.md:61` describe a JSON import the app hasn't had for a long time.
  Leave them (out of scope), but add a line to the README's Data section: "Export: Anki .apkg".

### 1.10 Hide demo controls (#10)
- `DataSettings.tsx`: wrap the "Demo data and AI tools" group in `<details className="disclosure">` with the
  `<summary>Advanced</summary>`. Inside: `Show demo decks`, `Clear demo history` (with the confirm), and
  `Make decks with coding agents` (→ `#/add/advanced`, replaces `#/ai-guide`). The top group becomes
  `Add cards` (→ `#/add`, replacing "Import Anki package") plus the export rows.
- Keys untouched: `flipwise.showDemo` (`'true'|'false'|absent` → `showDemoPref`, defaulting to `!realDecks`) and
  `flipwise.demoCleared.v1`. Behaviour is identical; only the visibility changes. The seeded-history cut is a later audit step,
  **not in this plan**.

### 1.11 Notes tab conditional (#11)
- New `src/notes/bundled.ts`: `export function usesBundledNotes(subjects: readonly Subject[]): boolean`, which returns true
  when any **imported (non-demo)** card's `source` parses with `parseVaultSource` to a course slug in
  `BUNDLED_NOTE_COURSES`. Generate that set at build time: `scripts/build-lecture-notes.ts` already writes the notes index, so
  also emit `src/notes/bundledCourses.generated.ts` (`export const BUNDLED_NOTE_COURSES = new Set([...])`), or
  have `vite.config` expose it as a virtual module the same way `virtual:deck-maker-assets` is exposed. Don't fetch the
  index at runtime for this, because the tab would pop in late.
- Short-circuit: return true on the first hit. `useMemo` it on `imported` only (not `log`).
- `main.tsx`: `const showNotesTab = usesBundledNotes(imported?.subjects ?? []) || parts[0] === 'notes'` (if the
  user is *on* a notes route, keep the tab so the highlight doesn't vanish). Wrap both the top `nav` link and the
  `tabbar` item with it. **The routes `#/notes/**` and the note overlay stay always available** (card source links).
- Demo subjects never count, so a fresh non-AI&R user sees 4 tabs. A starter-set user sees 5.

### 1.12 Catch up: one entry (#12)
- `main.tsx` subject hero: delete the `Catch up` `Button` (keep `Study all`). `.due-row-actions` now has one child.
- `StudySession.tsx` (~595): delete the header `Catch up` button. Add a one-line offer **above the card** when
  `dueCount(scopeCards) > CATCHUP_BACKLOG` (the same constant as Today; compute it once per session start, not per
  rating): "You're {n} behind. **Fast pass**" → `#/catchup/<subject>/<lesson|all>`, with a dismiss (×) stored in
  `sessionStorage['flipwise.catchupOffer.dismissed']`.
- Today's row stays. `CatchupPage.tsx` and the `#/catchup/*` routes are unchanged.

### 1.13 / 1.15 Pin it with tests only
- `ImportPage` test: preview of a fixture with `revlog.length === 0` shows no "Keep my Anki progress"; with revlog
  it shows it. No "Revlog"/"Notes vs cards" labels.
- `Explainer` test: with `courseNames=[]`, panel 3 renders `Biology/Economics/Physics`; with names, it renders them.

### 1.14 Cut the "Saved locally" footer (#14)
- `main.tsx`: delete the `<footer className="app-footer …">` block. `style.css`: delete `.app-footer*` rules.
  Sync state is still shown in Settings → Account and About → Storage, and errors still surface via `storageNotice`.

### Add cards: one home (#1, nav 4)
- Routes: `#/add` (renders `ImportPage`, already titled "Add cards", with its AI hero → `openAiSheet`) ·
  `#/add/ai` (renders `#/add` and opens `AiImportSheet` on mount; closing the sheet does `replaceState('#/add')`) ·
  `#/add/advanced` (renders `AiGuidePage`, back → `#/add`).
- Subjects header: replace the two buttons (`Import`, `Add cards` sparkles) with **one** `+ Add cards` → `#/add`.
- Empty-decks hero (`SubjectsGroup.tsx:194/198`): primary `Import with your AI` → `openAiSheet` (unchanged),
  secondary `Import .apkg` → `#/add`.
- Rewrite every internal `#/import` → `#/add` and `#/ai-guide` → `#/add/advanced`: `DataSettings.tsx:116,205`,
  `ImportPage.tsx:267`, `AiImportFlow.tsx:601,615`, `main.tsx` `onOpenApkg` and the `backTo` label map
  (`'#/add': 'Add cards'`). Settings → Data's "Add cards" row (§1.10) is a *link* to the one home, not a second import UI.
- Back from `#/add`: `#/subjects` if it came from there, else `#/settings/data` if it came from there, else `#/subjects`.

---

## 2. Routes table (`src/routes.ts`, new), aliases and back links

Pure module, no React. `main.tsx` calls `resolve(hash)` once per hash and reads `screen`/`params` instead of
`parts[0]`. Introduce it in **C8 with today's routes only** (no behaviour change), then later commits add rows.

```ts
type Tab = 'today' | 'subjects' | 'notes' | 'progress' | 'settings' | null;
interface Route { screen: Screen; params: string[]; tab: Tab; parent: string | ((prev: string | null) => string);
                  parentLabel: string; isTabRoot: boolean; canonical: string }
export const ALIASES: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^#\/import\/?$/,               () => '#/add'],
  [/^#\/ai-guide\/?$/,             () => '#/add/advanced'],
  [/^#\/how-it-works\/?$/,         () => '#/intro'],
  [/^#\/calendar\/?$/,             () => '#/progress'],
  [/^#\/insights\/?$/,             () => '#/progress/stats'],
  [/^#\/insights\/([\w-]+)$/,      (m) => `#/progress/stats/${m[1]}`],
  [/^#\/settings\/(?!(account|appearance|study|data|about)$).+$/, () => '#/settings'],
];
export function canonicalize(hash: string): string   // applies ALIASES once (no chains)
export function resolve(hash: string): Route
```

| Canonical route | Tab | Parent (back link) |
| --- | --- | --- |
| `#/` | today | — |
| `#/subjects`, `#/subjects/<id>` | subjects | — / `#/subjects` |
| `#/study/...`, `#/catchup/...` | — | unchanged (existing origin-aware logic) |
| `#/add` | subjects | prev ∈ {`#/subjects`, `#/settings/data`} else `#/subjects` |
| `#/add/ai`, `#/add/advanced` | subjects | `#/add` |
| `#/notes/...` | notes | unchanged (`parseNotesHash`) |
| `#/progress` | progress | — |
| `#/progress/stats` | progress | `#/progress` "Progress" |
| `#/progress/stats/<chart>` | progress | `#/progress/stats` "More stats"; invalid chart → `InsightsRoute` already falls back |
| `#/settings` | settings | — |
| `#/settings/<area>` | settings | `#/settings` "Settings" |
| `#/intro` | settings | prev ∈ {`#/settings/about`, `#/add`} else `#/settings/about` |

Wiring rules (where the bugs would come from):
- **Canonicalize before `setHash`**, both in the initial `useState(location.hash)` and in `onHashChange`:
  `const c = canonicalize(location.hash || '#/'); if (c !== location.hash) history.replaceState(null, '', c);`.
  `replaceState` fires no `hashchange`, so there's no loop and no extra history entry (Back skips the alias).
- `prevHash` stores **canonical** hashes, so `backTo()` compares canonical-to-canonical. Replace `backTo` with
  `route.parent(prevHash)`.
- `routeScreenKey` and `ErrorBoundary resetKey` use the canonical hash, so an alias never remounts twice.
- The tab bar `aria-current` and `isTopTabRoute` come from `route.tab` / `route.isTabRoot` and not from `parts[0]` checks.
- The service worker (`pwa/runtime.ts`) only caches assets; hashes never reach it. Old home-screen bookmarks with
  `#/calendar` land on `#/progress`.
- Unit tests in `routes.test.ts`: every alias maps to the expected route; `canonicalize` is idempotent; unknown
  `#/foo` → screen `notFound`; each parent rule, including prev-aware ones.

---

## 3. Data safety summary

| Thing | Key / location | Action | Default if missing/invalid |
| --- | --- | --- | --- |
| Card style | `flipwise.appearance.v1`.`cardStyle` (synced) | kept, render forced | renders `classic` |
| Font | `…`.`font` | kept, render forced | `system` |
| App background | `…`.`gradientBackground` | kept, render forced | `false` |
| Gradient intensity | `…`.`gradientIntensity` | kept, render forced | `bold` |
| Gradient motion | `…`.`gradientMotion` | kept **and respected**; reset to `animated` on Gradients off→on | `animated` |
| Global pace | `…`.`pace` | kept, no longer written by UI | `custom` |
| Retention / new/day / reviews/day | `…`.`retention`, `newPerDay`, `reviewsPerDay` | unchanged, still editable | `.9`, `40`, `null` |
| Per-course pace, exam date, limits | `ImportedData.subjects[].study` (IndexedDB `decks`, synced) / `flipwise.demoStudy.v1` | unchanged | inherited |
| Demo decks shown | `flipwise.showDemo` | unchanged, moved under Advanced | `!realDecks` |
| Demo history cleared | `flipwise.demoCleared.v1` | unchanged | — |
| Onboarding | `flipwise.onboarded.v1`, `flipwise.onboarding-progress.v1` | unchanged (`panel` clamp 0..2 stays, 3 panels) | — |
| Catch-up offer dismissed | `sessionStorage['flipwise.catchupOffer.dismissed']` | **new**, session only | not dismissed |

Sync invariants to test (`sync/merge.test.ts`): a remote `settings~appearance` record with
`cardStyle:'paper', font:'serif', gradientIntensity:'subtle'` merges and saves **unchanged**, and the stored hash is equal before and after
loading under the new code (no re-stamp).

---

## 4. Commit order (lowest risk first, each green)

| # | Commit title | Items | Tests touched |
| --- | --- | --- | --- |
| C1 | Fix stale onboarding selectors in verify-ios-signin | — | script only (§6) |
| C2 | Remove the saved-locally footer | #14 | none break; stability still passes |
| C3 | Tidy About: drop duplicate guide and how-it-works rows, move Version and Storage last | #1, #16 | `ui.test` if it asserts About rows |
| C4 | Cut Flipwise JSON export | #9 | `package.test.ts` (delete case) |
| C5 | Move demo deck controls under Data › Advanced | #10 | `ui.test.tsx` ("Show demo decks": open `<details>` first) |
| C6 | Pin import preview and explainer course names with tests | #13, #15 | new tests |
| C7 | Reduce Catch up to Today row and an in-study offer | #12 | `StudySession.test` (no header Catch up; offer above threshold) |
| C8 | Introduce routes table with canonical hashes (no behaviour change) | nav 7 | new `routes.test.ts`; stability |
| C9 | Today shows only courses with cards due | #6 | `subjectsState.test`/new Today test |
| C10 | Add cards as one home at #/add with #/import and #/ai-guide aliases | #1, nav 4 | `AiImportFlow.test` (hrefs), routes |
| C11 | Appearance down to five controls with render-time defaults for hidden prefs | #5 | `settings.test.ts` (+`renderedAppearance`), merge test |
| C12 | Make the Study options sheet the only pace editor | #4 | `StudyOptionsSheet.test.tsx` (§6) |
| C13 | Split Settings into sub-pages | #7 | stability tabs, `ui.test` |
| C14 | Merge Calendar and Insights into a Progress tab | #8 | stability tabs, `InsightsView` hrefs, perf-bench |
| C15 | Show the Notes tab only when bundled notes apply | #11 | new `bundled.test.ts`, stability |
| C16 | Soak test across new routes, aliases and sheets; refresh perf-bench selectors | — | §6 |
| C17 | Let Ambient take an explicit pointer target | §5 | `meshRenderer.test.ts` |
| C18 | Full-screen interactive gradient stage behind onboarding with plain cards | §5 | `Onboarding.test`, contrast script |
| C19 | Choreograph onboarding step transitions with spring cards | §5 | `Onboarding.test` (reduced/off) |
| C20 | Delete CSS for hidden appearance variants | #5 | contrast script (drop subtle) |

The onboarding commits C17–C19 don't depend on C8–C16. They can be run first if Joseph wants the visuals sooner.

---

## 5. Onboarding: one full-screen interactive gradient

Goal: **no gradients on any onboarding card.** There is **one** `<Ambient>` filling the whole screen behind everything,
much more prominent, touch-swirlable anywhere that isn't a control, and it never remounts between steps.

### 5.1 Layers (inside `.onboarding`, which gets `position: relative; isolation: isolate`)

| z | Element | Style | Pointer |
| --- | --- | --- | --- |
| 0 | `.ob-stage` → `<Ambient scrim={0} pointerTarget={rootRef} paused={stageMode==='work'} />` | `position: fixed; inset: 0;` (the `.ambient` inside fills it) `transform: translate3d(calc(var(--ob-i) * -2.5%),0,0) scale(1.1); transition: transform 900ms var(--ease-move); will-change: transform` | `none` |
| 1 | `.ob-scrim` | fixed, inset 0: **top band** `linear-gradient(var(--g-deep) α.55 → transparent)` over `calc(env(safe-area-inset-top) + 96px)`; **bottom band** α.70 → 0 over 168px behind `.ob-actions`. `[data-stage="work"]` adds a full overlay α.80 (`opacity` transition 400ms `--ease-out`) | `none` |
| 2 | `.ob-column` (top bar, body, actions) | unchanged layout | normal |
| — | `.on-stage` text (titles, leads, notes, section headers that sit directly on the stage) | `color:#fff` (secondary `rgba(255,255,255,.84)`), and `::before` per block: `inset:-20px -28px; background: radial-gradient(closest-side, color-mix(in srgb, var(--g-deep) 68%, transparent), transparent); z-index:-1` | — |

- Mount the Ambient **once** in `Onboarding`'s root, outside the keyed `.ob-step`, so steps never remount it.
- `--ob-i` = `segIndex` (0–3), set as an inline style on `.onboarding`. The stage drifts slightly left per step (parallax
  under the content). That's one compositor transform; `scale(1.1)` hides the edges.
- **Stage modes**: `show` (learn, choose, account, done) and `work` (`anki`, `ai`, `advanced`, `starter` views,
  which are long work surfaces with lists and textareas). In `work` mode the overlay quiets the stage and `paused` calls
  `handle.setAnimate(false)` (one frame, then no rAF: it saves battery while the user pastes).
- `color-scheme: dark` on `.onboarding` while `data-gradient="on"`, so scrollbars and form controls match the deep stage
  in light theme too.

### 5.2 Cards go plain
- `Explainer.tsx`: `.xp-stage` drops the `hero-surface` class and its `<Ambient>`, and becomes `.ob-card`
  (`background: var(--bg-elevated); border-radius: var(--radius-lg); box-shadow: 0 12px 40px rgba(0,0,0,.28)`,
  solid with **no `backdrop-filter`**, because blurring an animated canvas re-rasterises every frame). Delete the
  `:root[data-gradient="on"] .xp-stage …` overrides in `gradient.css` (~lines 262–313): the visuals fall back to
  their theme colours, which is exactly the gradients-off look that's already tuned. The `#/intro` page (same `Explainer`) gets the
  plain card as well; there's no gradient there, which follows the one-surface rule.
- `Onboarding.tsx`: the AI choice `ob-ai-hero` drops `hero-surface` + `<Ambient>` and becomes an `.ob-card` with the accent
  badge (`SparklesIcon` on `var(--accent)` fill) and the same copy. The Done hero drops `hero-surface` + `<Ambient>`, and the
  check badge is solid accent. The `Group` rows are already plain.
- Remove the matching rows from `scripts/gradient-contrast.cjs`: `Onboarding stage`, `Onboarding done` and `AI entry hero`.
  **Add** full-screen rows (below).

### 5.3 Pointer events through a full-screen layer
- The renderer listens on `Surface.target`, which is `host.parentElement` today (`meshRenderer.ts` `mountMesh`). C17 adds
  `opts.target?: HTMLElement` → `target: opts.target ?? host.parentElement ?? host`, and `Ambient` gets
  `pointerTarget?: RefObject<HTMLElement>`, used both for `mountMesh` and for its lazy-mount
  `pointerdown/pointerenter` listeners.
- The stage is `pointer-events: none`, so every touch hits real content and **bubbles** to `.onboarding` (the target).
  The renderer's listeners are passive and never `preventDefault`, so buttons, scrolling and the explainer drag are
  unaffected.
- `isInteractiveTarget()` already skips `a, button, input, textarea, label, [role=switch|radio|slider|button|tab]…`,
  so taps on controls don't swirl. A drag on the explainer viewport (not interactive) **does** swirl and page at the same
  time. That's intended: the finger moves the world.
- UV mapping uses the host rect (fixed, = viewport) and `clientX/Y`, so it's correct without changes. `withinHost` is
  always true.
- The explainer's `setPointerCapture` retargets to the track, but the events still bubble to the root, and active-drag
  tracking already lives on `window`, so it's unaffected.

### 5.4 Contrast (`scripts/gradient-contrast.cjs`)
- Add an optional 12th tuple field `dom` (0–1): after `pixel()`, `c = mix(c, deep, dom)`. This models the CSS scrims.
- New rows (`scrim 0`, `scrimPx 0`): `Onb top bar 390` 390×844 box y 0–.09 `dom .55`; `Onb title 390` y .08–.30
  x .05–.95 `dom .60` (worst case at the radial's edge); `Onb actions 390` y .86–1 `dom .70`; the same three at
  1280×800 with the content column x .28–.72. Must pass ≥ 4.5:1 for white at 80% on all 3 palettes, bold (also subtle
  until C20). If a row fails, raise that zone's α in 0.05 steps. Never add a scrim to the middle of the screen.

### 5.5 Choreography and springs (C19)
Tokens (`style.css` `:root`), generated from a damped spring (ζ = damping ratio, response in seconds):
```css
--ease-spring: linear(0, .062, .202, .366, .526, .664, .776, .861, .922, .964, .99, 1.005, 1.012, 1.015, 1.015, 1.013, 1.01, 1.008, 1.006, 1.004, 1.002, 1.001, 1.001, 1, 1); /* ζ .8, response .4, 600ms */
--ease-spring-pop: linear(0, .078, .251, .453, .641, .796, .911, .986, 1.03, 1.05, 1.054, 1.049, 1.039, 1.028, 1.018, 1.01, 1.004, 1, .998, .997, .997, .997, .998, .999, .999); /* ζ .68, response .42, 700ms */
@supports not (animation-timing-function: linear(0, 1)) { :root { --ease-spring: var(--ease-out); --ease-spring-pop: var(--ease-out); } }
```

Step change (`key` remount of `.ob-step`; **no exit animation**, because the stage carries continuity and nothing blocks input):

| Element | Role | Delay | Duration / easing | Motion |
| --- | --- | --- | --- | --- |
| Stage parallax | carry | 0 | 900ms `--ease-move` | translateX −2.5% per step |
| Progress segment | state | 0 | existing 200ms | scaleX |
| `.ob-title` | lead | 0 | 360ms `--ease-out` | opacity 0→1, translateX ±16px→0 (sign = `dir`) |
| `.ob-lead` | support | 50ms | 360ms `--ease-out` | same |
| `.ob-card` / `.group` children of `.ob-step` | lead object | 100ms + 50ms·i (i ≤ 3, cap 250ms) | transform 600ms `--ease-spring`; opacity 200ms `--ease-out` | translateY 16px scale .96 → none |
| Explainer card, first arrival only | hero moment | 80ms | transform 700ms `--ease-spring-pop` | translateY 24px scale .94 → none |
| Done card | hero moment | 0 | 700ms `--ease-spring-pop`; then the existing badge pop 200ms + check draw 280ms | same |
| Top bar, Skip/Back, `.ob-actions`, dots | static | — | — | always tappable from frame 0 |

- Implement with CSS `@keyframes` on the entering elements, using `animation-fill-mode: both` and `--i` set inline. These are
  entrances, not gestures, so CSS is the right tool. Spamming Next restarts cleanly on remount. Only `transform`/`opacity`.
- Press feedback on cards: `:active { transform: scale(.97) }` 80ms (`--dur-press`). Release 150ms `--ease-out`.
- Explainer panel swipe: unchanged (existing momentum/rubber-band/velocity code).
- Choice rows in step "start" don't stagger as a list (audit rule); the `Group` pops in as **one** card.

Fallbacks:
- `data-motion="reduced"`: no translate/scale/parallax; opacity 150ms only, no stagger; Ambient is still (already
  forced via `resolveGradientMotion`). Touch shows the existing still highlight only.
- `data-motion="off"`: no animations or transitions at all; the stage renders one still frame.
- `data-gradient="off"`: don't render `.ob-stage`/`.ob-scrim`; `.on-stage` text uses `var(--label)`/`--label-secondary`,
  and the `::before` scrims are `display:none`. Cards stay plain on `var(--bg)`. Choreography still runs (it's DOM).
- No WebGL: the CSS mesh in `.ambient` shows (static), full-screen. The scrims still apply.

Tests (C18/C19): with gradients on, `document.querySelectorAll('.onboarding .ambient').length === 1` across every
step and view (walk learn → start → ai → back → account → done). No `.hero-surface` exists inside `.onboarding`.
`.ob-stage` has a computed `pointer-events: none`. With `data-gradient="off"`, `.ob-stage` is absent. With `data-motion="off"`,
`.ob-step *` has `animation-name: none`. In `meshRenderer.test`, a pointerdown on a `<div>` inside `target` activates the
surface, and one on a `<button>` doesn't.

---

## 6. Tests and scripts that break (and the fix)

| File | What breaks | Fix |
| --- | --- | --- |
| `src/study/StudyOptionsSheet.test.tsx` "renders Settings > Study with global presets, live forecast and course rows" (C12) | expects `Pace preset`, `Forecast`, a `Slow` button, `onApplyPresetAll` | Rename to "Settings > Study: retention, limits, course rows". Assert `Desired retention`, `New cards / day`, the `Robotics` row → `onOpenCourse('robotics')`, and **no** `Forecast`/`Pace preset` |
| same file, the "00:00–04:00" case | renders `StudySettingsSection` with the removed props; `host` contains `Forecast` | drop the removed props. `Forecast` still comes from the sheet (keep the assertion; it now proves the sheet path) |
| `src/settings.test.ts` (C11) | nothing breaks (`sanitize` is unchanged) | **add**: `renderedAppearance` forces 4 fields; `applyAppearance` sets `data-card-style="classic"` for stored `paper`; a load → save round-trip keeps `paper/serif/subtle/gradientBackground:true` byte-identical |
| `src/ui.test.tsx` (C5) | `Show demo decks` is now inside a closed `<details>` | open the summary first, or assert it's present in the DOM (`details` content is in the DOM) |
| `src/anki/package.test.ts:161` (C4) | `exportFlipwise` is gone | delete that case |
| `src/ai-import/AiImportFlow.test.tsx` (C10) | if it asserts `href="#/import"`/`#/ai-guide` | `#/add`, `#/add/advanced` |
| `src/onboarding/Onboarding.test.tsx` (C18) | text flows still pass; new structural asserts | add §5 tests. If a test reads `.hero-surface` or `Ambient` mocks, update it |
| `src/stability.test.tsx` (C13–C16) | `tabs` list has `#/calendar`, `#/insights` | see §6.1 |
| `scripts/perf-bench.cjs` (C16) | `clickTab('Calendar','#/calendar')`; `getByRole('radio',{name:'Insights'})`; the Settings selector `.forecast-headline`; onboarding `finishSetupAfterExplainer` OK | `clickTab('Progress','#/progress')` (wait on `.cal-grid button.cal-day`); Insights → `goto #/progress/stats`, wait `.insight-card`; Settings → wait on `.settings-root`; **new** `tabsSettingsStudy` → `#/settings/study`; keep `studyOptions` (sheet `.forecast-headline`), which is now the only forecast measurement. Comment at :494: update the tab order |
| `scripts/verify-ios-signin.cjs` (C1, already stale since f8aa22b) | see §6.2 | — |

### 6.1 Soak test (`src/stability.test.tsx`)
Keep the messy-history seed at 03:40. Replace `tabs` with:
```ts
const routes = ['#/', '#/subjects', '#/notes', '#/progress', '#/progress/stats', '#/progress/stats/retention',
  '#/settings', '#/settings/appearance', '#/settings/study', '#/settings/data', '#/settings/about',
  '#/add', '#/intro', '#/subjects/analysis-1'];
const aliases = [['#/calendar', '#/progress'], ['#/insights', '#/progress/stats'], ['#/import', '#/add'],
  ['#/ai-guide', '#/add/advanced'], ['#/how-it-works', '#/intro'], ['#/settings/nope', '#/settings']];
```
For 10 rounds: visit every route (non-empty `#main`, no `.error-boundary-card`), then every alias (also assert that
`location.hash` equals the canonical target afterwards). Then **sheets**, 10× each: on `#/subjects/analysis-1` click
`Study options` → `[role=dialog]` present → close (Escape/Done) → dialog gone; on `#/settings/study` click the first
course row → dialog → close; on `#/add` open the AI sheet → dialog → close. Keep the existing `console.error`
filter and the `delta_t`/`scheduler` asserts. Raise the timeout to 40s if needed. Use the demo subject id that
actually exists (`grep "id:" src/demoSubjects.ts`).

### 6.2 `scripts/verify-ios-signin.cjs`: exact stale strings
Explain-first onboarding moved sign-in **after** the start step:
| Old string | Now |
| --- | --- |
| button `Get started` (lines 112, 130, 147) | gone. Use button `Skip` (exact) → heading `Bring your lectures in` → button `Skip for now` → account step. Delete the `count() === 0` assertion at 147 |
| heading `Flipwise` (production welcome) | heading `Bring your lectures in` (after `Skip`) |
| heading `Sign in to keep your decks everywhere` | `Keep your cards on every device` |
| heading `Choose your start` (after sign-in, lines ~141, 178, 216, 252) | after sign-in the flow goes to **Done**: heading `You’re set` (curly apostrophe); the saved `step` is `'done'`, not `'start'` |
| button `Continue without account` | `Not now` (online) / `Continue offline` (offline) |
| (b1) starter persistence after sign-in | do it **before** sign-in: `Skip` → `AI & Robotics starter set` → toggle → reload → heading `AI & Robotics starter set`, `saved().step === 'start'`, `view === 'starter'` |
Unchanged: `Sign in with Google`, `Try again`, `Sign-in didn't finish in the app`, `cancelled`, `/AI & Robotics starter set/`.

---

## 7. Perf risks to watch

1. **Progress overview** must not call `forecast()` or full `aggregate()` synchronously on tab entry. "On track?" is
   arithmetic only. Weak spots run after the first frame. Bench target: `tabsCalendar` → `tabsProgress` contentMs within
   10% of today's Calendar, longMax < 50ms at 4× CPU.
2. **Today due rows**: derive from the one `queue()` call. Never call `queue()` per subject on Today.
3. **Notes condition**: `parseVaultSource` over every card would be O(cards) on each import. Memo on `imported` and
   return on the first hit. Exclude demo subjects without walking them.
4. **Full-screen stage**: the canvas grows from ~358×430 to the viewport. `MAX_W 480` × `SCALE .5` caps the backing store
   (390×844 → 195×422; desktop → 480×~300), so fill cost is about 1.3× today's stage. Watch `drawImage` time on 4× CPU in
   the bench's onboarding drag; it must stay < 8ms/frame. `work` mode pauses the loop. No `backdrop-filter` anywhere on the
   onboarding.
5. **Parallax transform** on the stage layer: compositor-only if `.ob-stage` is its own layer (`will-change: transform`,
   set only on `.onboarding` mount). Don't animate the `.ambient` canvas size.
6. **Settings split**: one lazy chunk for all sub-pages (no Suspense flash between them). The forecast leaves Settings
   entirely, which should improve `tabsSet.longMax`.
7. **Route canonicalization**: `replaceState` + `setHash` once. Make sure aliases don't double-render (`routeScreenKey`
   from the canonical hash).

---

## 8. Five biggest risks

1. **Router refactor in a 1,400-line `main.tsx` conditional** (C8, C10, C13, C14): back links, tab highlight, error
   boundary keys and `prevHash` all derive from `parts[0]` today. Mitigation: C8 lands the table with zero behaviour
   change and its own tests, and every later route change goes through it. The soak test walks every route and alias.
2. **Settings sync churn / data loss** (C11, C12): narrowing `AppearanceSettings` or "migrating" hidden values would
   re-stamp `settings~appearance` and let older devices overwrite newer ones. Mitigation: only render-time overrides,
   types/sanitize/defaults are untouched, plus a merge-hash regression test.
3. **Progress tab reintroducing the heavy/crash path** (C14): the old 00:00–04:00 crash lived in forecast code.
   Mitigation: no `forecast()` on Progress, deferred aggregation, the error boundary per route, and the 03:40 soak covers
   `#/progress*`.
4. **Full-screen interactive stage** (C17–C19): pointer handling on the whole onboarding root versus the explainer drag,
   contrast over a full-bleed gradient in the light theme, iOS safe areas/`100dvh`, and battery. Mitigation: passive
   listeners on an explicit target, `isInteractiveTarget` exclusions, zone scrims checked by the contrast script, and
   `work`-mode pause.
5. **Notes tab detection false negatives** (C15): an AI&R student whose cards use slightly different `obsidian://`
   paths loses the tab. Mitigation: the routes stay reachable, the tab stays visible while on `#/notes`, the build-time
   course set comes from the same notes build, and there's a unit test against the real starter pack's sources.
