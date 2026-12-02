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
