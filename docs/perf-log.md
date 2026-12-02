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

(append one section per hypothesis)
