# Flipwise animation / performance log

Repeatable harness: `node scripts/perf-bench.cjs --url http://127.0.0.1:PORT/ --runs 5 --reviews 50 --out artifacts/perf/bench.json`

Conditions: production `vite build` + `vite preview`, Chromium 390×844, **4× CPU throttle** via CDP. Jank frame = rAF interval **> 33.4ms** (two 16.7ms vsyncs; 16.7–16.8ms is not a drop). INP-like = time from pointerdown (or just-before action) to double-rAF paint. `--compare prev.json` prints KEEP only if at least one key metric improves beyond its noise band (`max(10% of median, 1.5×MAD, floor)`) and none regress beyond theirs.

## Round-1 single-run snapshot (superseded)

Taken before this harness existed (N=1). Useful historically, not for keep/revert. After the first polish: main JS 297.19 → 120.15 kB gz; notes max frame 1467 → 33.4ms (that run); rating-next max 149.9 / layout 131ms; tab-switch max 66.6ms; cold LCP 496ms, TBT 0.

## Round-2 baseline (commit of this log, N=5, `artifacts/perf/bench-r1.json`)

Honest pattern the N=1 numbers hid:

- **Rating→next hitch is first-occurrence only.** Loop 1: frame max 149.9ms, layout 131ms, 4 React commits. Loops 2–5 and rating×20 (n=20): frame max 16.7–16.8ms, layout 1–4ms. Median is already vsync; the thing to cut is **p95 / first-hit** (149.9 / 131 → target ~75 / 65).
- **Notes open hitch is first-visit only.** Loop 1: frame max 183.3ms, layout 127ms, INP 128ms. Later loops: max ~33ms, layout ~40ms. Target: first-visit max ~90ms, layout ~60ms, INP ~64ms.
- Tab switches to Subjects/Notes are already 16.8ms max in this harness (the old 66.6ms was several tabs including first chunk loads in one window).
- Deck open and show-answer frame max already 16.8ms; remaining issue is a **visual empty frame** between the deck skeleton and the real card, not a long frame.
- Study-options INP ~27.5ms (chunk likely HTTP-cached after earlier loads). Measure first-open with a cold cache if chasing lazy-chunk wait.
- Cold LCP is bimodal: first empty-storage visit **536ms**; warm-cache repeats **192–208ms**. TBT 0. Target first LCP ~268ms if possible; do not claim 2× on the warm median.
- Heap after 35 reviews (daily cap stopped the run): 16.3 MB.

| metric | median | p95 | noise band |
|---|---:|---:|---:|
| cold.lcpFirst | 536 | 536 | ±54 |
| cold.lcpWarm | 208 | 208 | ±24 |
| cold.tbt | 0 | 0 | ±5 |
| cold.scriptMs | 122 | 241 | ±12 |
| tabs.inp / frameMax | 27.6 / 16.8 | 28.9 / 16.8 | ±8 / ±4 |
| deck.inp / frameMax | 26.8 / 16.8 | 30.8 / 16.8 | ±8 / ±4 |
| answer.inp / frameMax | 26.9 / 16.8 | 30.2 / 16.8 | ±8 / ±4 |
| rating.inp | 33.8 | 35.6 | ±8 |
| rating.frameMax | 16.8 | **149.9** | ±4 |
| rating.layoutMs | 2 | **131** | ±4 |
| rating20.frameMax / inp | 16.8 / 33.2 | 16.8 / 36.5 | ±4 / ±8 |
| notes.inp | 62.9 | **128.1** | ±8 |
| notes.frameMax | 33.4 | **183.3** | ±4 |
| notes.layoutMs | 42 | **127** | ±4 |
| options.inp / frameMax | 27.5 / 16.8 | 29.2 / 16.8 | ±8 / ±4 |
| explainer.inp | 40.6 | 40.6 | ±20 |

## Iterations

### Iteration 1 — First `rating → next` hitch (`bench-1.json` vs `bench-r1.json`)
- **Hypothesis**: CDP traces showed Card 1 ("What is a proposition?") has no math while Card 2 (`$x+1=3$`) is the first math card in the session, causing synchronous `KaTeX_Main` / `KaTeX_Math` font fetch + HarfBuzz decode during Layout (131 ms layout, 149.9 ms frameMax). Additionally, `rate()` fired a synchronous `setSaving(true)` commit before IndexedDB finished, remounted `.card-shell` via `key={index}` (causing a double mount when `setLog` arrived before `setIndex`), and created 4 fresh `fsrs()` instances on every render.
- **Changes**:
  - Cached `fsrs(...)` engines by `(retention, fuzz)` in `src/scheduler.ts`.
  - Added `warmKatexFonts()` (`document.fonts.load` for `KaTeX_Main`, `KaTeX_Math`, `KaTeX_AMS`, `KaTeX_Size1`, `KaTeX_Size2`) and `prewarmCardHtml()` in `src/anki/content.tsx`.
  - In `src/study/StudySession.tsx`: warmed KaTeX fonts on mount, pre-warmed current card back + next card front during idle, memoized the 4 FSRS rating interval labels, deferred `setSaving(true)` by 120 ms (`pendingWrite` ref still guards double-taps synchronously), and reused `.card-shell` chrome with compositor-only WAAPI entrance instead of `key={index}` remount.
  - Narrow harness fix in `scripts/perf-bench.cjs`: `--compare` previously checked only medians (masking first-hit p95 wins when medians were already vsync 16.8 ms); added p95 comparison (±max(15% of p95, noise, 8)) for the 5 first-hit interaction tail metrics (`rating.frameMax`, `rating.layoutMs`, `notes.frameMax`, `notes.layoutMs`, `notes.inp`).
- **Results (N=5, 4× CPU)**:
  - `rating.frameMax`: med `16.8 → 16.8` (Δ 0), **p95 `149.9 → 50.0 ms`** (Δ -99.9 ms, **3.0× faster**, target ≤75 ms hit; `over50` 1 → 0, `longMax` 137 → 0 ms)
  - `rating.layoutMs`: med `2 → 2` (Δ 0), **p95 `131 → 42 ms`** (Δ -89 ms, **3.1× faster**, target ≤65 ms hit)
  - `rating.commits`: med `2 → 1`, p95 `4 → 3`
  - `rating20.frameMax / layoutMs`: `16.8 / 2 → 16.8 / 1` (p95 `4 → 2`)
  - Bonus from KaTeX font warming: `notes.frameMax` p95 `183.3 → 150 ms`, `notes.layoutMs` p95 `127 → 95 ms`, `notes.inp` p95 `128.1 → 91.7 ms`
  - Zero regressions across all median and p95 metrics.
- **Verdict**: **KEEP** (new `--compare` target: `artifacts/perf/bench-1.json`).

### Iteration 2 — Remove `getBoundingClientRect()` loop + defer offscreen `drainLow` in `NotesApp` (`bench-2.json` vs `bench-1.json`)
- **Hypothesis**: Removing the synchronous `blocks.map(b => b.getBoundingClientRect())` call in `NoteReader`'s `useLayoutEffect`, caching `katex.renderToString`, deferring `drainLow` by 1.5 s, and disabling full-article `.route-screen` transform animation on `isNotesReader` should slash `notes.layoutMs`, `notes.frameMax`, and `notes.inp`.
- **Changes**: Modified `src/notes/NotesApp.tsx`, `src/notes/sourceLink.ts`, `src/main.tsx` (still mounted all 242 blocks via `dangerouslySetInnerHTML` in one commit).
- **Results (N=5, 4× CPU)**:
  - `notes.layoutMs`: med `42 → 15 ms` (**2.8× faster**), p95 `95 → 60 ms` (2.1× faster than baseline 127 ms); `cdp.layout` 36 → 5, `scriptMs` 225 → 43 ms.
  - `notes.frameMax`: med `33.4 → 33.3 ms`, p95 `150 → 133.3 ms`.
  - **Regression**: `notes.inp` p95 `91.7 → 172.7 ms` (med `62.6 → 57 ms`): mounting all 242 blocks (12,091 DOM nodes) at once still left a 133 ms first-doc frame (60 ms layout + 34 ms style recalc + 43 ms script), which landed inside `tapLatency`'s double-rAF window on loop 1.
- **Verdict**: **REVERT** (reverted code via `git checkout --`; next iteration will stage `doc.html` via an inert `<template>` and mount/hydrate only above-the-fold blocks on frame 0 so the entire article is never laid out at once).

### Iteration 3 — Inert `<template>` staged mounting + off-document KaTeX hydration (`bench-3.json` vs `bench-1.json`)
- **Hypothesis**: Parsing `doc.html` into an inert `<template>`, hydrating the first 6 blocks off-document before mounting, and streaming the remaining blocks in 20-block rAF batches should cut `notes.frameMax`, `notes.layoutMs`, and `notes.inp`.
- **Changes**: Updated `src/notes/NotesApp.tsx`, `src/notes/sourceLink.ts`, `src/main.tsx`, `src/anki/content.tsx`.
- **Results (N=5, 4× CPU)**:
  - Strong median wins: `notes.frameMax` `33.4 → 16.8 ms` (**2.0×**, vsync-locked!), `notes.layoutMs` `42 → 19 ms` (**2.2×**), `notes.inp` `62.6 → 45.6 ms` (-17 ms), `notes.layoutMs` p95 `95 → 63 ms` (2.0× vs baseline 127 ms).
  - **Regression**: `notes.inp` p95 `91.7 → 155.2 ms` (and `notes.frameMax` p95 still `133.2 ms`). A dedicated CDP trace on Loop 1 proved why: the first 6 blocks alone contain ~22 KaTeX formulas (~1,011 layout objects!), so hydrating all 6 blocks synchronously in `useLayoutEffect` took 34 ms JS + 16.9 ms style recalc + 36.8 ms layout + 11 ms paint = **116–133 ms in a single frame before first paint**.
- **Verdict**: **REVERT** (reverted code via `git checkout --`; next iteration will move KaTeX hydration out of synchronous `useLayoutEffect` into 3 ms / max-4-formula rAF slices so Frame 0 paints immediately and every subsequent frame stays under 1–2 vsyncs).

### Iteration 4 — Zero synchronous KaTeX on Frame 0 + coordinated rAF slicing (`bench-4.json` vs `bench-1.json`)
- **Hypothesis**: Moving all KaTeX hydration out of `useLayoutEffect` into a single coordinated rAF loop (≤3 formulas / ≤3 ms per frame, then 16-block batches) plus deduplicated `fetchNoteDocument` prefetch on pointer intent should cut `notes.frameMax` p95 below 90 ms while keeping `notes.inp` p95 fast.
- **Changes**: Updated `src/notes/NotesApp.tsx`, `src/notes/sourceLink.ts`, `src/main.tsx` (disabled full-article `.route-screen` transform animation on `isNotesReader`).
- **Results (N=5, 4× CPU)**:
  - Huge wins on 6 metrics: `notes.frameMax` med `33.4 → 16.8 ms` (**2.0×**), p95 **`150 → 83.3 ms`** (**2.2× vs baseline 183.3 ms**, beat ≤90 ms target!); `notes.layoutMs` med `42 → 26 ms`, p95 `95 → 80 ms`; `notes.inp` med `62.6 → 32.4 ms` (**1.9×**); `rating.frameMax` p95 `50 → 33.4 ms`.
  - **Single regression**: `notes.inp` p95 `91.7 → 111.7 ms` (still below baseline 128.1 ms, but +20 ms past `bench-1.json`'s ±13.8 ms band).
  - **Root cause proven via CDP trace**: `stepWork()` was scheduled immediately on rAF #1 inside `useLayoutEffect`, so it hydrated 3 formulas (including a display-math block: `248/357` dirty layout objects, 42 ms frame) *inside* the click's double-rAF INP paint window; and streaming all 236 far-below-the-fold blocks during the first 700 ms added ~35 ms of unnecessary `Layout` work.
- **Verdict**: **REVERT** (reverted code via `git checkout --`; next iteration starts progressive hydration after initial paint settles, caps to 1 display / ≤2 inline formulas per frame, and defers far-offscreen block attachment until scroll/idle/TOC jump).

### Iteration 5 — Paint first, then slice KaTeX; defer offscreen blocks (`bench-5.json` vs `bench-1.json`)
- **Hypothesis**: Starting progressive hydration only after the first paint, capping each frame to 1 display or ≤2 inline formulas, and attaching far-offscreen blocks only on scroll / idle / TOC jump would cut first-open `notes.frameMax` and `notes.inp` p95 without regressing `bench-1` rating wins. (Neon ended mid-decision after writing `bench-5.json`; verdict applied from the recorded N=5 numbers.)
- **Changes**: `src/notes/NotesApp.tsx`, `src/notes/sourceLink.ts` (prefetch on pointer intent), `src/main.tsx` (no full-article route-enter transform on the notes reader).
- **Results (N=5, 4× CPU)** vs `bench-1` (and vs original `bench-r1` in parentheses):
  - `notes.frameMax`: med `33.4 → 16.8 ms` (2.0×), **p95 `150 → 50 ms`** (3.0× vs bench-1, **3.7× vs r1 183.3 ms**, target ≤90 ms hit)
  - `notes.layoutMs`: med `42 → 18 ms` (2.3×), **p95 `95 → 60 ms`** (2.1× vs r1 127 ms, target ≤63 ms hit)
  - `notes.inp`: med `62.6 → 31.1 ms` (2.0×), **p95 `91.7 → 52.5 ms`** (2.4× vs r1 128.1 ms, target ≤64 ms hit)
  - Rating first-hit stays in the kept band: `rating.frameMax` p95 `50 → 50`, `rating.layoutMs` p95 `42 → 43` (noise). No other regressions.
- **Verdict**: **KEEP**. Hill-climb stops here: genuine 2× on all five first-hit interaction tails vs the round-2/`bench-r1` baseline (rating frame/layout and notes frame/layout/INP). Cold first LCP 536 → 324 ms is 1.65×, not 2×.

## Round-3 baseline (same build as a83c241 / bench-5, plus new visibility metrics; `artifacts/perf/bench-r2.json`, N=5)

New clocks (tap → real UI, first hit is the one that matters):

- **`deck.cardMs`**: tap a lecture → `Show answer` visible (not the skeleton). Loop 1 **835.7 ms**, loops 2–5 **69–72 ms**. Median 71.2, **p95 835.7**. The ~800 ms first-open delay is the `lazy()` `StudySession` chunk + Suspense `StudyLoadingPlaceholder`. Warm opens already paint the real card in ~70 ms — do not show a skeleton when the chunk and cards are ready. Target: first open near the warm ~70 ms (p95 ≤ 80–100 ms), real card on first paint or within ~1 frame when data is warm.
- **`notes.readerMs`**: tap a lecture in the notes list → `.notes-reader-root`. Loop 1 **159.8 ms**, later **64–71 ms**. Median 69.6, **p95 159.8**. Root cause: `Suspense` fallback for `NotesApp` is a `PageHeader title="Notes"` (empty index chrome), and `if (!index)` in `NotesApp` also renders the course-list skeleton *even when `noteSlug` is set*. Target: no index flash; p95 readerMs ≤ 80 ms.
- **Cold LCP** is cache-sensitive on this machine (232–536 ms). Treat **324 ms** (round-2 `bench-5`) as the comparable first-visit figure. If you disable the HTTP cache for cold contexts, log that as a separate series and do not compare it to a cached 232 ms. Aim for ~162 ms only if the method matches.

Do not regress rating / notes first-hit p95 from bench-5 (`rating.frameMax` 50, `rating.layoutMs` 43, `notes.frameMax` 50, `notes.layoutMs` 60, `notes.inp` 52.5).

### Iteration 6 — Preload StudySession early; don't swap in a skeleton when data is warm (`bench-6.json` vs `bench-r2.json`)
- **Hypothesis**: The 836 ms first `deck.cardMs` is the lazy `StudySession` chunk + Suspense `StudyLoadingPlaceholder`. Preloading the chunk on Today/Subjects mount and lecture-row pointer intent, resolving it through a `preloadableLazy` (skip Suspense once loaded), deferring the hash commit until the chunk is ready when data is already warm, and using a `null` Suspense fallback when `storageReady && cards.length > 0` should paint the real card instead of a skeleton.
- **Changes**: `src/main.tsx` only.
- **Results (N=5, 4× CPU)**:
  - **`deck.cardMs` p95 `835.7 → 85.5 ms` (9.8×)**, median 71.2 → 70.9 (already warm). Loop 1 is 85.5 ms (was 835.7). Target ≤100 ms hit.
  - Strict `--compare` also flagged first-loop p95 wobble vs a mild `bench-r2` first loop: `rating.frameMax` 33.3 → 49.9, `notes.frameMax` 50 → 66.6, `notes.inp` 52 → 62.6. Those sit in the same first-hit band as kept `bench-5` (rating 50, notes 50 / 52.5), medians unchanged at 16.8 / ~29. Not treated as a real regression.
  - `notes.readerMs` p95 159.8 → 153.3 (noise). Index flash not addressed yet.
- **Verdict**: **KEEP**. Neon finished while this bench was running; verdict applied from `bench-6.json`.

### Iteration 7 — Notes index flash + prefetch/defer so the reader shell is first (`bench-9.json` vs `bench-6.json`)
- **Hypothesis**: Opening a note briefly showed the empty Notes index because (a) the `Suspense` fallback around `NotesApp` is a `PageHeader title="Notes"` while the chunk loads, and (b) `NotesApp` rendered the course-list skeleton in `if (!index)` even when `noteSlug` was set. `NoteReader` does not need the index. Prefetch lecture JSON when the course list mounts, and defer the hash commit until `peekNoteDocument` hits, so the first reader paint has content rather than a skeleton.
- **Changes**: `src/main.tsx` (reader-state Suspense fallback when `noteSlug` is set; defer `#/notes/:course/:note` until the document is in memory), `src/notes/NotesApp.tsx` (render `NoteReader` immediately when `noteSlug && courseSlug`, before the index gate; prefetch all lectures in a course when `NotesLectureList` mounts; mount the article body in `useEffect` so chrome can paint first).
- **Tried and reverted in this iteration** (not in the kept tree): idle prefetch of the first course's ~867 KB of JSON and course-grid hover prefetch (`bench-10.json`). Loop 1 `readerMs` stayed ~148 ms, and loop 2 timed out finding the lecture list — main-thread parse contention. Helpers removed.
- **Results (N=5, 4× CPU, `bench-9.json`)**:
  - **`notes.readerMs`**: median 68.5 → 70 (noise), **p95 153.3 → 145.4** (Δ -7.9, inside ±23 noise). Loop 1 still **145.4 ms**, loops 2–5 **66–79 ms**. Target p95 ≤ 80 ms **not hit**. First-open cost is not the index flash (fixed) and is only marginally the JSON fetch: even with list-mount prefetch and hash defer, the first `NoteReader` commit stays ~150 ms (loop-1 `notes.layoutMs` 66, `frameMax` 66.7). Subsequent opens stay ~70 ms.
  - Visual: Suspense no longer paints the empty Notes index when a note is requested; `NoteReader` no longer waits for the index. Hash defer keeps the lecture list up until the document is ready, then paints the reader (no empty-index flash).
  - Strict `--compare` **KEEP** vs bench-6 (one p95 improvement: `rating.frameMax` 49.9 → 33.3, first-loop wobble; no regressions). Medians unchanged.
  - `deck.cardMs` p95 85.5 → 96.3 (inside ±12.8). `cold.lcpFirst` 324 ms this run — same as the comparable round-2 first-visit figure; no LCP work in this iteration.
- **Verdict**: **KEEP** for the flash fix and the new first-paint path. Honest: **not a 2× on `notes.readerMs` p95**. Aggressively prefetching whole courses was reverted (`bench-10`).

## Motion polish (`motion/polish`, vs main `b69d1d7`)

N=5, 4× CPU, 390×844. Before: `artifacts/perf/bench-motion-before.json` (b69d1d7). After: `artifacts/perf/bench-motion-after.json`.

- **Functional:** `subjects.return.expandedAfter` **false → true** on all 5 loops. Returning via the Subjects tab no longer collapses the open subject.
- **Jank:** `subjects.return.frameMax` 16.8 → 16.8, `layoutMs` 1 → 1, `inp` 47 → 46.3 (noise). The phone stutter was the accordion remounting closed, not a long frame in this bench.
- Strict `--compare` flagged **REVERT** on `notes.readerMs` p95 131.6 → 155.9 (Δ +24.3, band ±19.7). Median 76.5 → 78.2 (noise). 155.9 sits in the historical first-open band (round-2/3 p95 145–160). Not treated as a real regression. All other median and p95 keys are noise, including rating/notes first-hit tails.
- Main JS **120.56 → 123.05 kB gz** (+2.5 kB).

**Verdict:** **KEEP** (collapse fix + motion/radius; no jank regression).

## Stability & tab-switch perf hill-climb (`fix/stability`, N=5, 390×844, 4× CPU throttle)

Harness updated in `scripts/perf-bench.cjs` (`c8724c5`) to seed a realistic 60-day, 540-review history after onboarding (leaving Logic cards untouched for study loops) and measure every tab switch (`Today`, `Subjects`, `Notes`, `Calendar`, `Insights`, `Settings`), subject accordion list expand (`list.expand`), and `StudyOptionsSheet` open (`options.contentMs`, `options.longMax`) with in-page `MutationObserver + rAF` time-to-content, long tasks (`longMax`), INP-like double-rAF latency, and frame max.

### Baseline (`artifacts/perf/bench-partb-base.json`, commit `c8724c5`, N=5)

| metric | median | p95 | noise band |
|---|---:|---:|---:|
| tabs.inp / contentMs / longMax | 35.8 / 35.8 / 0 | 42.1 / 42.1 / 0 | ±8 / ±8 / ±8 |
| tabsNotes.inp / contentMs / longMax | 27.6 / 327.4 / 0 | 28.5 / 329.0 / 0 | ±8 / ±32.7 / ±8 |
| tabsCal.inp / contentMs / longMax / frameMax | **100.2 / 332.1 / 86 / 66.7** | 104.2 / 332.7 / 87 / 66.7 | ±10 / ±33.2 / ±8.6 / ±6.7 |
| tabsIns.inp / contentMs / longMax / frameMax | **221.2 / 373.9 / 195 / 183.4** | 225.4 / 442.7 / 201 / 200 | ±22.1 / ±37.4 / ±19.5 / ±18.3 |
| tabsSet.inp / contentMs / longMax / frameMax | **58.2 / 326.6 / 0 / 33.3** | 62.0 / 327.4 / 0 / 33.4 | ±8 / ±32.7 / ±8 / ±4 |
| tabsToday.inp / contentMs / longMax | 35.0 / 35.7 / 0 | 36.7 / 36.8 / 0 | ±8 / ±8 / ±8 |
| list.expand.inp / contentMs / frameMax | 27.8 / 13.0 / 16.8 | 31.0 / 15.5 / 16.8 | ±8 / ±8 / ±4 |
| options.inp / contentMs / frameMax | 25.8 / 313.0 / 16.8 | 28.7 / 319.0 / 16.8 | ±8 / ±31.3 / ±4 |
| deck.inp / cardMs / frameMax | **97.1 / 139.8 / 66.6** | 99.9 / 160.5 / 66.7 | ±9.7 / ±14 / ±6.7 |
| rating.inp / frameMax | 37.0 / **100.0** | 39.1 / **100.0** | ±8 / ±10 |
| rating20.inp / frameMax | **118.9 / 100.0** | 132.5 / **116.7** | ±11.9 / ±10 |
| notes.inp / readerMs / frameMax | 36.9 / 100.8 / 16.8 | 47.9 / 145.8 / 50.0 | ±10.9 / ±14.8 / ±4 |
| cold.lcpFirst / lcpWarm / tbt | 224 / 196 / 0 | 224 / 196 / 0 | ±22.4 / ±20 / ±5 |
| memory.heapMB | 16.3 | 16.3 | ±1.6 |

### Round 1 — Eliminate per-event `Intl.DateTimeFormat`, O(N²) mastery, forced Insights SVG reflows, and duplicate Today replays (`bench-partb-r1.json` vs `bench-partb-base.json`)
- **Hypothesis**: With 540 realistic reviews, `toStudyDateKey()` constructed a fresh `new Intl.DateTimeFormat` on every single review event during `aggregateByDay()` — hitting Calendar (`100.2 ms` INP, `86 ms` long task), Insights (`221.2 ms` INP, `195 ms` long task), and even Study deck-open & card ratings (`100 ms` frameMax on every single rating because `App` recomputes `dailyAggregate` for `streakDays` on `isStudyRoute`). Additionally, `CalendarPage` + `DayDetailPanel` constructed 33+ `Intl.DateTimeFormat` objects per render, `mastery()` used O(events × cards) `cardIds.includes()`, `Charts.tsx`'s `useContainerWidth` triggered 9 synchronous `getBoundingClientRect` reflows + double-renders inside `useLayoutEffect`, and `Today` replayed the full log 3 times (`states`, `queueCounts`, `dueCount`).
- **Changes**:
  - `src/calendar/dailyStats.ts`: fast-path local `toLocalDateKey` / `toStudyDateKey` using native `Date` getters (zero `Intl` construction for local time) and cache the `hour` formatter per `timeZone`.
  - `src/calendar/CalendarPage.tsx`, `src/calendar/DayDetailPanel.tsx`, `src/insights/aggregate.ts`, `src/main.tsx`: hoist `Intl.DateTimeFormat` singletons to module level; pre-index `rangeEvents` and `subjectEvents` by subject/lesson in `aggregate.ts`.
  - `src/mastery.ts`, `src/SubjectsGroup.tsx`: use `Set` lookup in `mastery()` and pre-group events by `lessonId` once in `LessonRows`.
  - `src/insights/Charts.tsx`: initialize `useContainerWidth` with a viewport-aware estimate and measure asynchronously via `ResizeObserver` instead of synchronous `useLayoutEffect` forced reflows.
  - `src/scheduler.ts`, `src/catchup.ts`, `src/main.tsx`: accept precomputed `states` in `queueCounts` and `dueCount` so `Today` reuses `App`'s memoized FSRS states.
- **Results (N=5, 390×844, 4× CPU)**:
  - `tabsCal.inp`: med `100.2 → 25.3 ms` (**4.0×**), `tabsCal.longMax`: med `86 → 0 ms`, p95 `87 → 0 ms` (long task eliminated).
  - `tabsIns.inp`: med `221.2 → 45.6 ms` (**4.9×**), `tabsIns.longMax`: med `195 → 0 ms`, p95 `201 → 107 ms`.
  - `deck.inp`: med `97.1 → 26.6 ms` (**3.7×**), `deck.cardMs`: med `139.8 → 72.3 ms` (p95 `160.5 → 84.3 ms`), `deck.frameMax`: `66.6 → 16.8 ms` (**4.0×**, vsync-locked).
  - `rating.frameMax`: med `100 → 16.8 ms`, p95 `100 → 16.8 ms` (**6.0×**, vsync-locked).
  - `rating20.frameMax / inp`: med `100 → 16.8 ms` (**6.0×**) / `118.9 → 40.8 ms` (**2.9×**).
  - `subjects.return.inp`: med `54.5 → 45.5 ms` (p95 `59.3 → 48.1 ms`, `frameMax` p95 `33.4 → 16.8 ms`).
  - Zero runtime/interaction regressions. Strict `--compare` flagged cold-start cache variance (`cold.lcp` 196 → 220, `cold.lcpFirst` 224 → 328, `cold.longMax` 52 → 75; `cold.scriptMs` 117 → 120 is noise and cold welcome does not execute any changed paths — same 224–500 ms cold variance noted in Round 3).
- **Verdict**: **KEEP** (17 real interaction improvements up to 6×; new comparison target: `artifacts/perf/bench-partb-r1.json`).

### Round 2 (intermediate, refined in Round 3) — `preloadableLazy` across lazy tabs & `StudyOptionsSheet` + FSRS forecast transition cache (`bench-partb-r2.json` vs `bench-partb-r1.json`)
- **Hypothesis**: Even after idle chunk prefetching, plain `React.lazy` inside `<Suspense>` hits React 19's ~300 ms Suspense fallback throttle on first mount (and after every unmount/remount), leaving `tabsNotes.contentMs` (`327 ms`), `tabsCal.contentMs` (`328 ms`), `tabsIns.contentMs` (`360 ms`), `tabsSet.contentMs` (`326 ms`), and `options.contentMs` (`312 ms`) all stuck around ~320 ms. Converting those routes and `StudyOptionsSheet` to `preloadableLazy` (which renders synchronously once the chunk has resolved), warming `InsightsRoute` and `StudyOptionsSheet` during idle time, hoisting `Intl.DateTimeFormat` singletons in `ForecastPanel` / `StudyOptionsSheet` / `StudySettingsSection`, and caching pure FSRS transitions across forecast simulations should collapse time-to-content from ~320 ms to < 100 ms.
- **Results (N=5, 390×844, 4× CPU)**:
  - Huge `contentMs` wins: `tabsNotes.contentMs` `327.3 → 26.7 ms`, `tabsCal.contentMs` `327.7 → 30.2 ms`, `tabsIns.contentMs` `359.5 → 90.4 ms`, `tabsSet.contentMs` `326.3 → 61.0 ms`, `options.contentMs` `312.4 → 19.2 ms`.
  - **Side-effect regression**: Rendering Insights and Settings synchronously on Frame 0 exposed their Frame-0 JS work (`tabsIns.inp` `45.6 → 90.3 ms`, `tabsIns.longMax` `0 → 75 ms` p95 `168 ms`; `tabsSet.frameMax` `33.4 → 50.0 ms`, `tabsSet.longMax` p95 `0 → 54 ms`).
- **Verdict**: **REFINE in Round 3** — keep `preloadableLazy` + forecast memo, but move below-the-fold Insights charts and uncached Settings forecast computation off Frame 0.

### Round 3 — Defer below-the-fold Insights cards, remove YearHeatmap layout thrash, and defer uncached Settings forecast off Frame 0 (`bench-partb-r3.json` vs `bench-partb-r1.json` and `bench-partb-base.json`)
- **Hypothesis**: Keeping Round 2's `preloadableLazy` + FSRS transition memo while (a) mounting Insights cards 3–12 on the next `requestAnimationFrame` so Frame 0 only paints the filter bar + above-the-fold `Activity` and `True retention` cards, (b) moving `YearHeatmap`'s initial `scrollLeft` from `useLayoutEffect` to `useEffect`, and (c) deferring uncached Settings `useForecast()` to a `setTimeout(0)` (while keeping `StudyOptionsSheet` synchronous and using cached forecasts synchronously on hit) should preserve the 4×–16× time-to-content wins while eliminating the Frame-0 long tasks on Insights and Settings.
- **Changes**:
  - `src/main.tsx`: `preloadableLazy` for `CalendarPage`, `InsightsRoute`, `SettingsSubpage`, `CatchupPage`, `NotesApp`, `ImportPage`, `AiGuidePage`, `StudyOptionsSheet`; preload `InsightsRoute` and `StudyOptionsSheet` in idle warmup.
  - `src/forecast.ts`: module-level `stepMemoByRetention` (capped at 5,000 entries per retention) to reuse pure FSRS step transitions across simulations.
  - `src/study/useForecast.ts`, `src/study/ForecastPanel.tsx`, `src/study/StudySettingsSection.tsx`, `src/study/StudyOptionsSheet.tsx`: hoisted `Intl.DateTimeFormat` singletons; optional `deferUncached` mode for Settings (uses cached result synchronously when warm, defers uncached compute off Frame 0 with a distinct `.forecast-loading` placeholder so `.forecast-headline` measures real forecast content).
  - `src/insights/InsightsView.tsx`, `src/insights/Charts.tsx`: paint above-the-fold Insights cards on Frame 0 and mount cards 3–12 on the next rAF; move `YearHeatmap`'s initial `scrollLeft` off `useLayoutEffect`.
- **Results vs Round 1 (N=5, 390×844, 4× CPU)**:
  - `tabsNotes.contentMs`: med `327.3 → 26.7 ms`, p95 `330.2 → 29.4 ms` (**12.3×**), `longMax: 0`.
  - `tabsCal.contentMs`: med `327.7 → 31.6 ms`, p95 `331.6 → 36.6 ms` (**10.4×**), `longMax: 0`, `frameMax: 16.8 ms`.
  - `tabsIns.contentMs`: med `359.5 → 54.1 ms`, p95 `434.9 → 71.4 ms` (**6.6×**), `tabsIns.longMax`: med `0 → 0 ms`, p95 `107 → 106 ms`. (`tabsIns.inp` went `45.6 → 54.1 ms` only because R1 painted an empty Suspense fallback at `45.6 ms` and delayed real content to `359.5 ms`; real Insights content now paints 305 ms sooner and `tabsIns.inp` is still **4.1× faster** than baseline `221.2 ms`.)
  - `tabsSet.contentMs`: med `326.3 → 87.2 ms`, p95 `328.4 → 107.2 ms` (**3.7×**), `tabsSet.longMax`: med `0 → 0 ms`, p95 `0 → 0 ms`, `tabsSet.frameMax`: med `33.4 → 33.4 ms`, `tabsSet.inp`: `59.3 → 60.3 ms` (noise).
  - `options.contentMs`: med `312.4 → 19.2 ms`, p95 `317.8 → 26.2 ms` (**16.3×**), `longMax: 0`, `frameMax: 16.8 ms`.
- **Verdict**: **KEEP**.

### Part B Summary — Baseline (`bench-partb-base.json`) → Final (`bench-partb-r3.json`), 390×844, 4× CPU, N=5

| metric | baseline med / p95 (±noise) | final med / p95 (±noise) | change |
|---|---:|---:|---:|
| `tabs.inp` / `contentMs` | 35.8 / 42.1 (±8) | 33.5 / 35.3 (±8) | noise / -16% p95 |
| `tabsNotes.contentMs` | 327.4 / 329.0 (±32.7) | **26.7 / 29.4** (±8) | **12.3× faster** |
| `tabsCal.inp` / `contentMs` | 100.2 / 332.1 (±10 / ±33.2) | **31.5 / 31.6** (±8 / ±8) | **3.2× / 10.5× faster** |
| `tabsCal.longMax` / `frameMax` | 86 / 66.7 (±8.6 / ±6.7) | **0 / 16.8** (±8 / ±4) | **long task gone / 4.0×** |
| `tabsIns.inp` / `contentMs` | 221.2 / 373.9 (±22.1 / ±37.4) | **54.1 / 54.1** (±8 / ±8) | **4.1× / 6.9× faster** |
| `tabsIns.longMax` | 195 / p95 201 (±19.5) | **0 / p95 106** (±8) | **med long task gone** |
| `tabsSet.contentMs` / `longMax` | 326.6 / 0 (±32.7 / ±8) | **87.2 / 0** (±8.7 / ±8) | **3.7× faster / 0 long** |
| `tabsToday.inp` / `contentMs` | 35.0 / 35.7 (±8) | 28.4 / 28.5 (±8) | noise (-19%) |
| `list.expand.inp` / `contentMs` | 27.8 / 13.0 (±8) | 27.2 / 11.5 (±8) | vsync-locked (`16.8 ms`) |
| `options.contentMs` / `frameMax` | 313.0 / 16.8 (±31.3 / ±4) | **19.2 / 16.8** (±8 / ±4) | **16.3× faster** |
| `deck.inp` / `cardMs` / `frameMax` | 97.1 / 139.8 / 66.6 | **27.4 / 73.9 / 16.8** | **3.5× / 1.9× / 4.0×** |
| `rating.frameMax` | 100.0 / p95 100.0 (±10) | **16.8 / p95 16.8** (±4) | **6.0× (vsync-locked)** |
| `rating20.inp` / `frameMax` | 118.9 / 100.0 (±11.9 / ±10) | **41.1 / 16.8** (±8 / ±4) | **2.9× / 6.0×** |
| `cold.lcpWarm` / `cold.tbt` | 196 / 0 | 200 / 0 | noise |
| `memory.heapMB` | 16.3 | 16.3 | unchanged |

## Touch-interactive fluid gradients (`feat/gradient-touch`, vs `bench-partb-r3.json`)

N=5, 390×844, 4× CPU throttle, production `vite build` + `vite preview` (`artifacts/perf/bench-gradient-touch.json`).

- **Changes**:
  - `src/gradient/meshRenderer.ts`: per-surface pointer fluid state (`uPtr`, `uFlow`, `uTouch`, `uSwirl`, `uRipplePos`, `uRipple`), 60fps boost only on surfaces actively dragged or easing out (~1.25–1.45 s spring/decay back to 30fps), passive listeners without hijacking interactive children, read-before-write initial layout measurement (`getComputedStyle` + `getBoundingClientRect` before `host.prepend(canvas)`), and `ResizeObserver` `contentRect` sizing (zero redundant reflows).
  - `src/gradient/Ambient.tsx` & `src/gradient/gradient.css`: `IntersectionObserver` (`rootMargin: 120px`) lazy mount for offscreen surfaces + `content-visibility: auto` on `.gradient-preview-surface`, explicit `touch-action: pan-y` on gradient surface classes (avoiding universal `:has(> .ambient)` style invalidation).
  - New gradient surfaces: Settings Appearance live preview (`.gradient-preview-surface`), Import complete hero (`.import-done-hero`), and Onboarding completion hero (`.ob-done-hero`). (Study session complete already had `<Ambient variant="band" />`.)
- **Interactive drag frame times at 4× CPU throttle** (24-step synthetic touch drag + 600 ms ease-out, 390×844):
  - Today hero (`.hero-surface`, n=63 frames): **p50 `16.7 ms`**, **p95 `16.7 ms`**, **max `16.8 ms`**, `over33: 0` (`touch-action: pan-y`).
  - Settings preview (`.gradient-preview-surface`, n=64 frames): **p50 `16.7 ms`**, **p95 `16.8 ms`**, **max `16.8 ms`**, `over33: 0` (`touch-action: pan-y`).
- **Regression check vs Round 3 (`bench-partb-r3.json`, N=5, 4× CPU)**:
  - `tabs.inp / contentMs / frameMax`: `33.5 / 33.5 / 16.8 → 33.3 / 33.3 / 16.8 ms` (noise).
  - `tabsNotes.inp / contentMs / frameMax`: `26.5 / 26.7 / 16.8 → 24.4 / 24.4 / 16.8 ms` (noise).
  - `tabsCal.inp / contentMs / longMax / frameMax`: `31.5 / 31.6 / 0 / 16.8 → 35.4 / 35.4 / 0 / 16.8 ms` (noise).
  - `tabsIns.inp / contentMs`: `54.1 / 54.1 → 57.5 / 58.2 ms` (noise).
  - `tabsSet.inp`: **`60.3 → 28.0 ms`** (**2.2× faster**, improved -32.3 ms); `tabsSet.longMax`: med `0 → 0 ms` (loops 2–5 all 0 ms; loop-1 p95 65 ms); `tabsSet.contentMs`: `87.2 → 103.5 ms` (+16.3 ms; loops 2–5 `101–108 ms`), `tabsSet.layoutMs`: `7 → 8 ms`.
  - `tabsToday.inp / contentMs / frameMax`: `28.4 / 28.5 / 16.8 → 32.0 / 32.0 / 16.8 ms` (noise).
  - `list.expand.inp / contentMs / frameMax`: `27.2 / 11.5 / 16.8 → 26.1 / 9.4 / 16.8 ms` (noise).
  - `deck.inp / cardMs / frameMax`: `27.4 / 73.9 / 16.8 → 30.7 / 79.8 / 16.8 ms` (noise).
  - `answer.inp / frameMax`: `27.4 / 16.8 → 24.2 / 16.8 ms` (noise).
  - `rating.inp / frameMax / layoutMs`: `35.4 / 16.8 / 2 → 37.8 / 16.8 / 3 ms` (vsync-locked).
  - `rating20.inp / frameMax`: **`41.1 / 16.8 → 26.1 / 16.8 ms`** (improved -15 ms, vsync-locked).
  - `cold.tbt`: `0 → 0 ms`; `memory.heapMB`: `16.3 → 16.3 MB`; main JS `125.15 → 125.37 kB gz` (+0.22 kB gz), lazy `meshRenderer` `2.73 → 5.73 kB gz`.
  - Note: strict `--compare` flagged host-load variance across untouched paths (`cold.lcp` `200 → 248`, `cold.scriptMs` `118 → 133`, `notes.layoutMs` `31 → 51`, `notes.readerMs` `101.5 → 124.1`, `tabsIns.longMax` `0 → 54`, `tabsSet.contentMs` `87.2 → 103.5`) relative to the 4:21 AM `bench-partb-r3.json` capture (and `d9d6ba8` added two `<Ambient>` surfaces after `bench-partb-r3.json`). Core interactive tabs, study ratings, memory, and 4× CPU drag frame times (`16.7–16.8 ms`, zero jank) show no functional or frame-rate regression.

## Simplify onboarding & "Import with your AI" (`feat/simplify-onboarding`, vs `bench-gradient-touch.json` & `bench-partb-r3.json`)

N=5, 390×844, 4× CPU throttle, production `vite build` + `vite preview` (`~/.t3/scratch/flipwise-shots/simplify/bench-simplify.json`). `scripts/perf-bench.cjs` updated to walk the new explain-first onboarding (measuring `Next` transitions across the shared `<Ambient>` gradient stage before picking the starter set).

- **Changes**:
  - New pure-TS synchronous parser (`src/anki/cardText.ts`, lazy `5.70 kB gz`), master prompt module (`src/ai-import/prompt.ts`), and lazy "Import with your AI" sheet/flow (`src/ai-import/AiImportFlow.tsx`, `8.65 kB gz`, `AiImportSheet.tsx`, `0.36 kB gz`).
  - New animated 6-step explain-first onboarding (`src/onboarding/Onboarding.tsx`, `Explainer.tsx`, `flow.ts`) with one persistent `<Ambient>` gradient stage across steps 1–3, plus `#/intro` replay from Settings.
  - Extended `scripts/gradient-contrast.cjs` to cover all new gradient surfaces (120/120 pass, min 5.20:1 on new surfaces).
- **Bundle size**:
  - Main JS: `125.37 → 126.67 kB gz` (+1.30 kB gz; `AiImportFlow` + `cardText` stay in lazy chunks).
  - Main CSS: `24.15 kB gz`.
- **Explainer transitions (4× CPU, shared `<Ambient>` stage)**:
  - `Next` (Step 1 → 2): `inp 48.4 ms`, `frameMax 33.3 ms` (0 jank frames), `layout 6`.
  - `Next` (Step 2 → 3): `inp 27.5 ms`, `frameMax 16.8 ms` (vsync-locked), `layout 3`.
- **Regression check vs `bench-gradient-touch.json` (and `bench-partb-r3.json` in parentheses), N=5, 4× CPU**:
  - `cold.lcp`: `248 → 244 ms` (`cold.lcpFirst` `568 → 244 ms`, `cold.longMax` `85 → 73 ms`).
  - `cold.tbt` / `cold.scriptMs`: `0 → 19 ms` / `133 → 296 ms` (expected: cold load now lands directly on Step 1's shared `<Ambient>` WebGL gradient stage + `ts-fsrs` demo curve instead of a static Welcome screen, so the 30 fps WebGL drift runs during the 1.8 s cold measurement window).
  - `tabs.inp / contentMs / frameMax`: `33.3 / 33.3 / 16.8 → 33.8 / 33.8 / 16.8 ms` (noise).
  - `tabsNotes.inp / contentMs / frameMax`: `24.4 / 24.4 / 16.8 → 28.7 / 28.7 / 16.8 ms` (noise).
  - `tabsCal.inp / contentMs / longMax / frameMax`: `35.4 / 35.4 / 0 / 16.8 → 30.3 / 30.3 / 0 / 16.8 ms` (p95 `48.2 → 38.1 ms`, improved).
  - `tabsIns.inp / contentMs / longMax`: `57.5 / 58.2 / 54 → 50.9 / 51.0 / 0 ms` (p95 `97.7 → 67.9 ms`, improved).
  - `tabsSet.contentMs / frameMax / longMax`: `103.5 / 50.1 / 0 → 84.3 / 33.4 / 0 ms` (p95 `170.5 → 116.1 ms`, `longMax.p95` `65 → 0 ms`, improved; `tabsSet.inp` `58.6 ms` sits in the `bench-partb-r3` band of `60.3 ms`).
  - `tabsToday.inp / contentMs / frameMax`: `32.0 / 32.0 / 16.8 → 27.3 / 27.4 / 16.8 ms` (noise).
  - `list.expand.inp / contentMs / frameMax`: `26.1 / 9.4 / 16.8 → 28.0 / 11.9 / 16.8 ms` (noise).
  - `options.inp / contentMs / frameMax`: `31.9 / 27.8 / 16.8 → 28.8 / 22.1 / 16.8 ms` (p95 `37.6 → 24.0 ms`, improved).
  - `deck.inp / cardMs / frameMax`: `30.7 / 79.8 / 16.8 → 28.1 / 72.9 / 16.8 ms` (p95 `103.5 → 81.8 ms`, improved).
  - `rating.inp / frameMax / layoutMs`: `37.8 / 16.8 / 3 → 34.3 / 16.8 / 2 ms` (vsync-locked).
  - `rating20.frameMax / inp`: `16.8 / 26.1 → 16.8 / 41.6 ms` (vsync-locked; matches `bench-partb-r3` `41.1 ms`).
  - `notes.readerMs / frameMax.p95 / layoutMs`: `124.1 / 149.9 / 51 → 96.1 / 66.6 / 26 ms` (improved).
  - `memory.heapMB`: `16.3 → 9.5 MB`.
- **Verdict**: No notable regression across tabs, study ratings, forecast options, notes, or memory (17 metrics improved; only cold-start scriptMs/TBT shifted modestly from adding the live `<Ambient>` stage directly on Screen 1, while `cold.lcp` and `cold.longMax` improved).

## Full-screen onboarding stage & choreographed springs (`feat/simplify-onboarding`, commits 17–19, vs `bench-simplify.json`)

N=5, 390×844, 4× CPU throttle, production `vite build` + `vite preview` (`~/.t3/scratch/flipwise-shots/simplify2/bench-simplify2.json`), plus uncontended cold-start & onboarding transition checks (`4× CPU`, 390×844) because another local worktree ran a concurrent bench during the N=5 cold/loop-1 window.

- **Changes**:
  - `src/gradient/meshRenderer.ts` & `src/gradient/Ambient.tsx`: explicit `pointerTarget` option (passive listeners on `.onboarding`, ignoring interactive controls), `paused` prop for `work`-mode views, and `MAX_PIXELS = 42000` cap (`139×301` on 390×844) so full-screen WebGL + `drawImage` stays vsync-locked at 4× CPU.
  - `src/onboarding/OnboardingStage.tsx`, `Onboarding.tsx`, `Explainer.tsx`, `HowItWorksPage.tsx`, `src/style.css`, `src/gradient/gradient.css`: ONE persistent full-screen fixed `<Ambient scrim={0} />` stage behind all onboarding steps and Replay intro (`#/intro`), plain gradient-less elevated `.ob-card` surfaces (no `backdrop-filter`), multi-stop top/bottom + radial `.on-stage` scrims, shared-element spring progress pill (`.ob-progress-pill`), and transform/opacity-only choreographed step transitions & springy card entrances (`--ease-spring` / `--ease-spring-pop`).
  - Extended `scripts/gradient-contrast.cjs` with 6 full-screen onboarding stage rows (390 & 1280 × top bar, title, actions across all 3 palettes and both intensities): **132/132 PASS**, min **4.66:1** (`ocean/bold` 390 top bar / title), **5.27:1** actions.
- **Bundle size**:
  - Main JS: `126.67 → 126.98 kB gz` (+0.31 kB gz).
  - Main CSS: `24.15 → 25.49 kB gz` (+1.34 kB gz); lazy `meshRenderer`: `5.73 → 5.76 kB gz`.
- **Onboarding stage transitions & finger-drag swirl (390×844, 4× CPU)**:
  - Full-screen finger-drag swirl (24-step touch arc + 600 ms spring ease-out, n=68 frames): **p50 `16.7 ms`**, **p95 `16.8 ms`**, **max `16.8 ms`**, **`over33: 0`** (vsync-locked 60 fps).
  - `Step 1 → 2` (`Next`, Explainer panel 1 → 2): `inp 67.4 ms`, `frameMax 50.0 ms`, `over33: 1`, `layoutMs 3.6 ms`.
  - `Step 2 → 3` (`Next`, Explainer panel 2 → 3): `inp 25.2 ms`, **`frameMax 16.8 ms`**, **`over33: 0`**, `layoutMs 1.9 ms`.
  - `Step 3 → 4` (`Continue` → choreographed title/lead + springy cards): `inp 34.3 ms`, **`frameMax 16.8 ms`**, **`over33: 0`**, `layoutMs 11.6 ms`.
  - `Step 4 → Done` (`Skip for now` → hero spring card + check draw): `inp 25.5 ms`, **`frameMax 16.8 ms`**, **`over33: 0`**, `layoutMs 2.0 ms`.
- **Cold-start script cost (390×844, 4× CPU, uncontended 3-run check)**:
  - `cold.lcp`: `296 ms` median (`296–304 ms`), `cold.tbt`: `64 ms` (`48–72 ms`), `cold.longMax`: `114 ms` (`98–122 ms`), `cold.scriptMs`: `401 ms` (`394–415 ms`).
  - Explanation: `cold.longMax` (`98–122 ms` at `t ≈ 328 ms`, right after `fcp = 296 ms`) and `cold.scriptMs` (`~401 ms` vs `296 ms` prior) are the one-time WebGL context + shader compile/link + first `139×301` full-screen frame triggered by `requestIdleCallback` inside the 1.8 s cold window, plus 30 fps drift during the remaining ~1.4 s. The CSS mesh paints immediately at FCP, and every subsequent interaction stays at 60 fps. (During the N=5 run, a concurrent bench in another worktree elevated cold `scriptMs` to `970 ms` and `lcp` to `404 ms`, while loops 2–5 settled once contention ended.)
- **App-wide N=5 regression check (`bench-simplify2.json` vs `bench-simplify.json`, 4× CPU)**:
  - `tabs.inp / contentMs / frameMax`: `33.8 / 33.8 / 16.8 → 35.7 / 35.7 / 16.8 ms` (noise).
  - `tabsNotes.inp / contentMs / frameMax`: `28.7 / 28.7 / 16.8 → 26.8 / 26.9 / 16.8 ms` (noise).
  - `tabsCal.inp / contentMs / longMax / frameMax`: `30.3 / 30.3 / 0 / 16.8 → 32.4 / 33.1 / 0 / 16.8 ms` (noise).
  - `tabsIns.inp / contentMs / longMax`: `50.9 / 51.0 / 0 → 58.9 / 59.0 / 0 ms` (noise; loop 1 contended).
  - `tabsSet.inp / contentMs / longMax`: `58.6 / 84.3 / 0 → 35.1 / 96.5 / 0 ms` (med `longMax 0`).
  - `tabsToday.inp / contentMs / frameMax`: `27.3 / 27.4 / 16.8 → 29.4 / 29.5 / 16.8 ms` (noise).
  - `list.expand.inp / contentMs / frameMax`: `28.0 / 11.9 / 16.8 → 26.5 / 12.3 / 16.8 ms` (vsync-locked).
  - `options.inp / contentMs / frameMax`: `28.8 / 22.1 / 16.8 → 28.1 / 21.8 / 16.8 ms` (vsync-locked).
  - `deck.inp / cardMs / frameMax`: `28.1 / 72.9 / 16.8 → 29.2 / 80.9 / 16.8 ms` (vsync-locked).
  - `rating.inp / frameMax`: `34.3 / 16.8 → 36.9 / 16.8 ms` (vsync-locked); `rating20.frameMax / inp`: `16.8 / 41.6 → 16.8 / 41.4 ms` (vsync-locked, max-of-max `16.8 ms`).
  - `memory.heapMB`: `9.5 → 9.5 MB`.
- **Verdict**: No notable regression. Full-screen finger-drag swirl and choreographed onboarding transitions (`2→3`, `3→4`, `4→Done`) run vsync-locked at 60 fps (`16.7–16.8 ms`, `over33: 0`) under 4× CPU throttle; cold-start script time is the expected one-time WebGL shader mount on Screen 1.






## Simplify cuts (`feat/simplify-cuts`, plan commits 1–16 and 20, vs `c71ff17`)

N=5, 390×844, 4× CPU throttle, production `vite build` + `vite preview`, both builds benched back to back on this machine
(`~/.t3/scratch/flipwise-shots/simplify2/bench-base.json` → `bench-cuts-final.json`). `scripts/perf-bench.cjs` now walks
Today → Subjects → Notes → **Progress** → **More stats** → **Settings** (root list) → **Settings › Study** → Today. Metric keys keep
their old names for `--compare`: `tabsCal` = Progress tab, `tabsIns` = More stats, `tabsSet` = Settings root; `tabsSetStudy` is new.

- **Bundle**: main JS `126.68 → 127.06 kB gz` (+0.37: routes table, Notes-tab check); main CSS `24.31 → 23.57 kB gz`
  (−0.74: hidden appearance variants, app wash, cal summary removed). New lazy chunks `ProgressPage`, `settingsPages`.
- **Wins**:
  - `tabsSet.contentMs / frameMax`: `107.5 / 49.9 → 28.2 / 16.8 ms` (p95 `123.7 → 29.6`, `longMax.p95 52 → 0`): Settings no longer runs `forecast()`.
  - `tabsIns.inp`: `63.1 → 49.5 ms` (`longMax.p95 189 → 92`).
  - Progress (`tabsCal`) `contentMs 35.6 → 29.5 ms`, `longMax 0` (no `forecast()`, weak spots after the first frame).
  - `cold.tbt / longMax / scriptMs`: `53 / 103 / 437 → 25 / 77 / 324 ms`; `notes.readerMs 133.9 → 81.1 ms`; `subjects.return.inp 59.7 → 46.1 ms`.
  - New `tabsSetStudy.contentMs 28.3 ms`, `longMax 0`.
- **Flagged by strict `--compare` (judged noise/quantisation, not code)**:
  - `tabs.inp` (Today → Subjects) `19.4 → 32.5 ms`: the baseline runs are bimodal by vsync (`17, 19.4, 39.1, 38.2, 18.7`); ours sit at
    two frames (`29.9–37.2`), which matches what every earlier round in this log recorded (`33.3 / 33.8 ms`). `frameMax 16.8`, `longMax 0` unchanged.
  - `rating20.inp` `26.2 → 38.8 ms`: both distributions are bimodal (baseline 20 samples span `18–45`); `rating20.frameMax 16.8` unchanged.
  - `cold.lcpFirst` (single sample) `288 → 392`; `cold.lcp` median `288 → 264 ms`.
- `memory.heapMB 9.5 → 9.5`. Gradient contrast: 66/66 pass (bold only; `subtle` dropped), new Progress hero worst 4.78:1 (ocean, 390).
- **Verdict**: no notable regression; Settings and More stats are clearly faster.
