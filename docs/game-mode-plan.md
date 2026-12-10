# Flipwise Game Mode — Research & Plan

> **Scope:** Research and implementation plan only. No runtime code changes in this document.
>
> **Key codebase finding up front:** A virtual-pet **Game mode › Puppy** already exists on `main` (`src/game/`, `docs/game-mode.md`). It rewards real study reviews with "paws" to feed, bathe, and dress a puppy, and already syncs via Firestore. What does **not** exist yet is a playable deck-progression loop (deck/player levels, in-session combos, and boss rounds). Also note: Flipwise persists locally with **raw IndexedDB** (`src/reviewStorage.ts`, DB `flipwise`) and `localStorage` — **not Dexie** (`package.json` has no Dexie dependency).

---

## 1. What exists today

### 1.1 Existing Game Mode (`Game mode › Puppy`)

Yes — a game mode already exists and is wired into onboarding, `Today`, `StudySession`, `CatchupPage`, `Settings › Game mode` (`#/settings/game`), and cloud sync. `ModePicker.tsx` also lists **Garden** and **Aquarium** as locked "Coming soon" stubs.

| File | One-line behaviour |
| --- | --- |
| `docs/game-mode.md` | Spec for paw earning formulas, puppy fullness/stink decay, and Firestore `puppy` ledger sync. |
| `src/game/catalog.ts` | Defines stable IDs for 3 breeds (`golden`, `cocoa`, `spotty`), 5 moods, 5 food/bath items, and 6 cosmetics across 3 slots (`neck`, `head`, `face`). |
| `src/game/points.ts` | Pure paw calculator from live `ReviewEvent[]`: Again=1, Hard=2, Good/Easy=3 per card/day (max rating wins), +1 first review, +12 at 20 distinct cards, soft cap at 75 raw paws (`+45 × overflow / (overflow + 60)`), and 7-day streak multiplier up to 1.5×; excludes demo, Anki-imported, and practice answers. |
| `src/game/state.ts` | Pure event-sourced reducer (`adopt`, `mode`, `purchase`, `feed`, `equip`) with hybrid-clock ordering, fullness decay (`-35/day`), hunger/thinness/starving/stink timers (puppy never dies), and deterministic ledger merge. |
| `src/game/persistence.ts` | Per-event `localStorage` store (`flipwise.puppy.v1.*`) with cross-tab `storage` sync, per-UID profile isolation, guest carry-over on first sign-in, and cloud confirmation receipts. |
| `src/game/sync.ts` | Incremental pull/push of immutable event docs at `users/{uid}/puppy/{eventId}` with 2-minute `SKEW_WINDOW_MS` overlap and 500-write batching; wired into `src/sync/account.ts`. |
| `src/game/store.ts` | `useGame(log, timeZone?)` React hook (`useSyncExternalStore` + 60s condition timer) returning state, paw balance, lifetime/today earnings, condition, and synchronous actions. |
| `src/game/sound.ts` | Zero-asset Web Audio API synthesizer for 9 cues (`yip`, `happy-bark`, `giggle`, `munch`, `gulp`, `splash`, `sparkle`, `whimper`, `snore`) with gesture unlock and `flipwise.game.sound.v1` mute toggle. |
| `src/game/art/Puppy.tsx` | Hand-authored inline SVG puppy sprite supporting 3 coats, 5 moods, thin/starving silhouettes, and 19 CSS-driven actions. |
| `src/game/art/Cosmetic.tsx` | Inline SVG cosmetic overlays positioned on the puppy's `neck`, `head`, and `face` slots. |
| `src/game/art/ItemArt.tsx` | Inline SVG icons for every food, bath, and wardrobe item in the shop and bag. |
| `src/game/art/Room.tsx` | Inline SVG + CSS room backdrop (arched window, framed print, potted plant, drifting motes) framing the puppy stage. |
| `src/game/art/PuppyStage.tsx` | Interactive pet stage with tap-streak reactions (single/double/triple tap + sneeze on 7th), continuous drag-to-pet head lean (`--pet-lean`), choreographed gift/feed/bath beat timelines, and SVG particle bursts. |
| `src/game/art/game-art.css` | CSS keyframe animations (`transform`/`opacity`) for puppy/room idle & reaction states, gated by `:root[data-motion="reduced"|"off"]` and `@media (prefers-reduced-motion: reduce)`. |
| `src/game/ui/GameHome.tsx` | Today-tab layout in Game mode: paw HUD, fullness meter, sound toggle, puppy room stage, bag/shop/explainer sheets, and study area wrapper. |
| `src/game/ui/ModePicker.tsx` | Onboarding & Settings picker for Focus (`classic`) vs Game mode, with celebration burst, game list, breed selector, and puppy naming. |
| `src/game/ui/SessionPaws.tsx` | End-of-session reward card animating `+N paws` via `AnimatedNumber` and showing a hungry nudge when applicable. |
| `src/game/ui/PawsExplainer.tsx` | Bottom sheet explaining paw earning rules, streak bonus, soft cap, and care costs. |
| `src/game/ui/GameSound.tsx` | 44×44px sound mute/unmute button wired to `useSoundOn()`. |
| `src/game/ui/PawGlyph.tsx` | Reusable inline SVG paw icon. |
| `src/game/ui/applyChoice.ts` | Applies `ModePicker` selection without re-adopting an already-adopted puppy. |
| `src/game/ui/game-ui.css` | Responsive styles for Game mode HUD, sheets, shop/inventory grids, 44px touch targets, and reduced-motion overrides. |

### 1.2 Swipe "Quick Catch-up" Mode

| File | One-line behaviour |
| --- | --- |
| `src/catchup.ts` | Builds a fast-pass queue (most overdue due cards first; optional non-due practice cards with `everything = true`) and exports `catchupAnswer()`, which logs a real FSRS review (`knew → good`, `missed → again`) **only if the card is still due at answer time** (`isDueState`), returning `null` (practice-only) otherwise. |
| `src/CatchupPage.tsx` | Swipeable card stack (`SWIPE_COMMIT = 0.32`, `FLICK_VELOCITY = 0.5 px/ms`, velocity-seeded `springSamples` WAAPI release), tap-to-flip, `Space`/`1`/`2`/`Cmd+Z` shortcuts, full undo (including review tombstone removal), `AccuracyRing`, and `SessionPaws` summary. |

### 1.3 Quiz & Practice Flows

| File | One-line behaviour |
| --- | --- |
| `src/quiz/local.ts` | Offline multiple-choice generator (`makeQuestion`, `distractors`, `gradeQuestion`) selecting up to 3 same-lesson distractors ranked by shared tags and answer length; skips table-like answers and has **zero** scheduler/review-storage dependency. |
| `src/quiz/aiQuiz.ts` | Optional AI-generated 5-question MCQ round (`makeAiQuiz`) grounded in matching lecture slide notes, placing the real card back as the correct option; never writes reviews. |
| `src/quiz/AiTestRound.tsx` | Optional AI free-text answer grader (`gradeAnswer`) returning `verdict` (`correct`/`partial`/`wrong`), feedback, and a suggested FSRS rating. |
| `src/quiz/PracticePage.tsx` | Hosts `#/practice/quiz` (MCQ, strictly schedule-free with local score counter), `#/practice/test` (typed recall + optional AI feedback, **logs real FSRS ratings** via `ratingEvent`), `#/practice/card` (single-card review), and `#/practice/search` (search + bulk actions). |
| `src/quiz/PracticeHeader.tsx` | Shared header, progress bar, and answer-reveal chrome for practice modes. |
| `src/quiz/PracticeBackdrop.tsx` | Ambient background layer for full-screen practice routes. |
| `src/quiz/useAiReady.ts` | Checks whether a user-configured AI provider is ready for optional AI quiz/grading upgrades. |

### 1.4 Streaks, Stats, Mastery, Celebrations & Core Wiring

| File | One-line behaviour |
| --- | --- |
| `src/calendar/dailyStats.ts` | Local `04:00` study-day bucketing (`toStudyDateKey`), day/week/month aggregates, `streak()` (current + longest consecutive days, alive if today or yesterday has reviews, shown from `MIN_STREAK = 2`), and 0–4 heatmap intensity levels. |
| `src/calendar/CalendarPage.tsx` | Monthly activity heatmap grid with selectable days. |
| `src/calendar/DayDetailPanel.tsx` | Per-day breakdown of cards studied, accuracy, duration, and subjects. |
| `src/progress/ProgressPage.tsx` | Progress tab displaying exam-date "On track?" pace or Streak + monthly summary, Weak spots (lessons <85% accuracy in 30d + leeches), Activity calendar, and link to More stats. |
| `src/insights/aggregate.ts` | Computes data for 12 analytics charts (`heatmap`, `reviews`, `time`, `retention`, `forecast`, `states`, `distributions`, `hourly`, `subjects`, `streaks`, `leeches`, `answer-time`) and `weakSpots()`. |
| `src/insights/Charts.tsx` | SVG chart renderers for the 12 Insights views. |
| `src/insights/InsightsView.tsx` | Range/subject-filtered overview of all Insights charts (`#/progress/stats`). |
| `src/insights/InsightDetailPage.tsx` | Expanded single-chart view (`#/progress/stats/<chart>`). |
| `src/mastery.ts` | Computes per-lecture mastery score from each card's latest review (`easy = 1`, `good = 0.75`, else `0`) mapped to `Not started` / `Shaky` / `Solid` / `Aced`. |
| `src/sessionStats.ts` | Summarizes a study session's count, pass-rate accuracy (`Hard` counts as pass), mistakes, and total duration. |
| `src/study/StudySession.tsx` | Core FSRS 4-button study session (`Again`/`Hard`/`Good`/`Easy`) with end-of-session `ConfettiBurst`, `AccuracyRing`, streak readout, and `SessionPaws` reward. |
| `src/motion.tsx` | Shared motion primitives: `AnimatedNumber`, `AccuracyRing`, `ConfettiBurst` (28-particle canvas burst, `motion === 'full'` only), `animateButtonSpring`, `animateCardExit`, and `springSamples` (60Hz damped spring for WAAPI). |
| `src/scheduler.ts` | `ts-fsrs` replay engine (`replay(log)`), `ratingEvent()`, `isDueState()`, `isStudyEligible()`, `isLeech()`, and study-day boundaries. |
| `src/main.tsx` | Top-level router wiring `useGame`, `GameHome`, `ModePicker`, Today streak pill (`>= 2 days`), `StudySession`, `CatchupPage`, and `PracticePage`. |
| `src/routes.ts` | Pure hash-route table (`today`, `subjects`, `subject`, `practice`, `study`, `catchup`, `notes`, `progress`, `stats`, `settings` including `#/settings/game`). |
| `src/reviewStorage.ts` | Raw IndexedDB (`flipwise`) atomic transaction store for `events`, `decks`, and `sync` metadata + cross-tab change notifications. |
| `build/serviceWorker.ts` & `src/pwa/swVersion.ts` | Build-time service worker generator precaching shell assets and bundled notes while keeping large assets (`starter/*.json`, `.wasm`) in `RUNTIME_CACHE`. |

---

## 2. Skills research

### 2.1 Inventory across installed skill directories

Four host directories were audited (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, `~/.cursor/skills`) plus the repo-local `./skills/` folder:

- **Mirrored across all 4 global directories (16 skills):** `animate`, `animation-performance`, `animation-vocabulary`, `apple-design`, `awesome-design-md`, `choreograph`, `create-verification-skill`, `design-taste-frontend` (symlink → `taste-skill`), `emil-design-eng`, `find-animation-opportunities`, `frontend-design`, `gestures`, `improve-animations`, `react-bits`, `review-animations`, `taste-skill`.
- **Present in `~/.claude/skills` only (7 skills + 1 sync metadata folder):** `grill-me`, `grilling`, `hallmark`, `img2threejs`, `impeccable`, `swiss-design`, `ui-ux-pro-max` (`synced/` is a sync bucket directory with no `SKILL.md`).
- **Present in `~/.codex/skills` only (2 content skills):** `slides-to-anki`, `slides-to-notes`.
- **Repo-local (`./skills/`):** `flipwise-deck-maker` (flashcard/Anki `.apkg` generation).
- **Notable gap:** There is **no dedicated `game-feel` / `juice` skill** and **no `react-three-fiber` (R3F) skill** installed in any of the four directories. The only 3D skill is `img2threejs` (plain Three.js procedural code, Claude-only).

### 2.2 Deep dive: skills most relevant to Game Mode

#### A. Emil Kowalski Motion Pack (`animate`, `choreograph`, `gestures`, `animation-performance`) — **Top recommendation**
Together with `emil-design-eng` and `review-animations`, this pack directly solves **game-feel / juice without sluggishness or frame drops**:

1. **`animate`** — Enforces the *frequency gate*: actions triggered 100+ times/day (keyboard rating shortcuts, rapid card flips) get **zero or near-imperceptible motion**; the delight budget belongs to occasional/rare moments (combo milestones, boss clears, level-ups). Mandates composite-only properties (`transform`, `opacity`), strong `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` (never `ease-in` on UI), never `scale(0)`, cheapest tool first (CSS → WAAPI → Motion), and shipping reduced-motion/hover gating together with every animation.
2. **`choreograph`** — Prevents "queue-like" slow rewards. Casts moving elements into **Lead / Support / Decoration / Static**, runs paired beats **together** by default, caps product staggers to 30–80ms (total <300ms, non-uniform), requires every sequence to survive interruption, and forbids blocking interaction while a celebration plays. Directly governs Boss HP bar drop + hit feedback + combo callout + end-of-round reward reveal.
3. **`gestures`** — Codifies the **Track vs. Release** split: 1:1 `transform` during pointer drag with zero React state per `pointermove` and zero parent-inherited CSS variables (the exact bug that caused Vaul drag lag), then velocity-seeded spring on release with distance *or* velocity commit thresholds, rubber-banding at bounds, interruptibility (no CSS `@keyframes` on gesture targets), `touch-action`, ≥44×44px hitboxes, and real-phone testing. Directly applies to Catch-up and Boss Round swipe cards.
4. **`animation-performance`** — Enforces the **16.7ms (60Hz) / 8.3ms (120Hz)** frame budget on mid-range phones: composite-only tier (`transform`, `opacity`), `filter: drop-shadow()` instead of animated `box-shadow`, CSS/WAAPI off-main-thread drivers over `requestAnimationFrame` during state/hydration work, keeping animated `blur()` <20px (or avoiding it entirely on Safari), and naming the exact pipeline cause before touching `will-change`. Directly prevents the Chrome/Arc lag seen on the earlier cinematic site.

#### B. Game-feel / juice patterns (synthesized from installed skills + existing Flipwise primitives)
Because no standalone `game-feel` skill exists, pair:
- **Emil motion pack** (`animate` + `choreograph` + `gestures` + `animation-performance`) for crisp anticipation, impact, and interruptible follow-through;
- **`apple-design`** for physical momentum, spring feel, and optical polish on mobile web;
- **Existing `src/game/sound.ts`** (Web Audio synth) + **`src/motion.tsx`** (`springSamples`, `ConfettiBurst`, `AnimatedNumber`) for audio-visual hit confirmation with zero external audio files.

#### C. React Bits (`react-bits`)
- Open-source copy-owned React components (MIT + Commons Clause; free shadcn/jsrepo registry at `reactbits.dev/r/{name}.json`; do not use paid Pro).
- **When to use / skip for Flipwise:** Useful only as a lightweight reference or selective install for 1–2 small pure-CSS/TS micro-interactions (e.g., spark burst or rolling counter) if we want an alternative to our existing `AnimatedNumber` / `ConfettiBurst`. **Avoid** its WebGL/shader backgrounds (`ogl`/`three`) and GSAP-dependent components — its own `SKILL.md` cautions *"at most one heavy WebGL background per page, lazy-mounted; pause off-screen"* and Flipwise already ships its own zero-dep `src/gradient/Ambient.tsx` and `src/motion.tsx`.

#### D. Three.js / React Three Fiber & `img2threejs` (`~/.claude/skills/img2threejs/SKILL.md`)
- **What `img2threejs` (v2.0.0, Apache-2.0) actually does:** It is a strict, deterministic **code-only procedural Three.js** sculpting harness — pure Python stdlib `forge/` checklist gates (`state.py`, `next.py`), `object-sculpt-spec.json`, locked build passes (`blockout → structure → form → material → lighting → interaction → optimization`), triangle-budget tiers (`low ≤6k`, `standard ≤60k`), and automated multi-angle visual/geometry gates (turntable, self-intersection, attachment anchor, chirality, scalp exposure, Divine Eye interior-difference). It emits **plain Three.js `Group` factories** (not React Three Fiber), and explicitly notes: *"Image-to-mesh systems emit a static mesh with no skeleton, so their output is never animation-ready however good it looks."* (Animated rigs require an optional `plugin-character` Stage R harness via the `img2` CLI.)
- **Fit for Flipwise Game Mode:** **Do not use for v1.** Even though procedural TS factories avoid multi-MB GLB downloads, they still require bundling `three` (~150–160 kB gz), spinning up a WebGL context on iPhone, and paying a multi-pass sculpt/review cost per prop/creature. Keep `img2threejs` strictly as an optional future path if Joseph ever wants a dedicated lazy-loaded 3D trophy viewer.

### 2.3 Other installed design & verification skills

| Skill | Locations | Purpose | Use for Game Mode? |
| --- | --- | --- | --- |
| `apple-design` | All 4 | Apple-grade mobile web touch, springs, translucency, and typography. | **Yes** — aligns with Flipwise's iOS-native phone-first feel (`docs/DESIGN.md`). |
| `emil-design-eng` | All 4 | High-craft component details, invisible polish, restraint. | **Yes** — pairs with the motion pack. |
| `impeccable` | Claude only | Full frontend design/audit/simplify/polish workflow for product UI & mobile screens. | **Yes** — strong fit for cutting clutter and auditing phone layouts. |
| `review-animations` | All 4 | Strict post-implementation motion critique against Emil's bar. | **Yes** — run before merging each UI PR. |
| `find-animation-opportunities` / `improve-animations` | All 4 | Read-only audits proposing exact motion upgrades or cuts. | **Optional** — useful during PR polish. |
| `animation-vocabulary` | All 4 | Reverse-lookup glossary for naming motion behaviors cleanly. | **Optional** — communication aid. |
| `ui-ux-pro-max` | Claude only | Broad UI/UX, accessibility, responsive, and design-system reference. | **Optional** — secondary check for accessibility/contrast. |
| `create-verification-skill` | All 4 | Builds scripted end-to-end verification harnesses for the app. | **Yes** — great for verifying Boss Rounds + sync + reduced motion. |
| `frontend-design` | All 4 | General distinctive visual direction. | **Low** — Flipwise already has an established design system (`docs/DESIGN.md`, `docs/motion-spec.md`). |
| `awesome-design-md` | All 4 | Reference library of 84 public `DESIGN.md` systems. | **No** — Flipwise already has its own visual identity. |
| `hallmark` | Claude only | Marketing websites & greenfield pages (explicitly says never use on existing design unless asked). | **No** — wrong surface (marketing vs. study PWA). |
| `taste-skill` (`design-taste-frontend`) | All 4 | Anti-slop marketing website builder (figma.com / x.ai style). | **No** — marketing sites, not mobile study UI. |
| `swiss-design` | Claude only | Swiss / International Typographic Style agency web idioms. | **No** — conflicts with Flipwise's warm game/puppy aesthetic. |

---

## 3. Art and 3D pipeline research

### 3.1 Known baseline: Nano Banana 3 (`gemini-nano-banana-3`)
From prior tests on this project:
- **Works:** Returns clean, genuine **transparent PNG cutouts** (alpha channel intact).
- **Did not work:** Layered SVG output failed to produce usable structured vectors; lettering/typography had to be hand-authored as SVG/HTML.
- *(Note: `gemini-nano-banana-3` was not directly exposed as a tool in this planning session, so test image generation was skipped as instructed.)*

### 3.2 Multi-view turnaround → Image-to-3D tool comparison

If we generate front/side/back character or prop turnarounds with Nano Banana 3 and feed them into an image-to-3D generator, here is how current tools compare (verified via web search; unverified Apple Silicon throughput benchmarks are flagged explicitly):

| Tool | Free? | Local or Cloud | Open weights? | License | Runs on Apple Silicon Mac? | Multi-view input? | Output formats & PBR / normals |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Hunyuan3D 2.0 (`2mv`) & 2.1** ([Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2), [Hunyuan3D-2.1](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1)) | Weights free; 2.5 is paid cloud API only | 2.0/2.1 local (or hosted); 2.5 cloud | 2.0 & 2.1: **Yes**; 2.5: **No** | **Tencent Hunyuan 3D Community License** — **explicitly excludes EU, UK, and South Korea**; separate commercial license >1M MAU | Official repo is CUDA-first (`nvdiffrast`, custom kernels). Community PyTorch MPS & MLX ports (`Hunyuan3D-MLX`, ComfyUI nodes) exist; needs 16–32GB+ unified RAM. Exact speed on Joseph's Mac **unverified**. | **Yes** (`2mv` & 2.1 PBR pipeline) | **GLB, OBJ**; 2.1 generates full **PBR** (albedo, metallic, roughness, normal maps). |
| **Microsoft TRELLIS & TRELLIS.2** ([microsoft/TRELLIS](https://github.com/microsoft/TRELLIS)) | **Yes** (self-hosted) | Local (plus 3rd-party cloud demos) | **Yes** | **MIT** for core code & weights *(note: optional CUDA rasterizer submodules like `nvdiffrast`/`diffoctreerast` have separate licenses)* | Official stack targets NVIDIA CUDA (24GB+ VRAM typical). Community MPS ports (`trellis-silicon`) substitute Metal sparse-conv kernels on 32GB+ M-series Macs; stability/speed **unverified** here. | TRELLIS 1: **Yes**; TRELLIS.2 focuses on single-image O-Voxels (multi-view support in 2.0 **unverified**). | **GLB, OBJ, PLY, 3DGS**; TRELLIS.2 bakes native **PBR** (albedo, roughness, metallic, alpha/opacity + surface detail/normals). |
| **Tripo Open Weights: TripoSR & TripoSG** ([TripoSR](https://github.com/VAST-AI-Research/TripoSR), [TripoSG](https://github.com/VAST-AI-Research/TripoSG)) | **Yes** | Local | **Yes** | **MIT** (free commercial use, no attribution royalties) | **Yes** via PyTorch MPS (`pipe.to("mps")`). TripoSR is very light; TripoSG (1.5B) recommends ≥16GB unified RAM. Real-world Mac timing **unverified**. | Single-image natively (multi-view needs upstream adapters like MV-Adapter) | **GLB, OBJ**. TripoSR = basic vertex colors/textures; TripoSG = strong geometry, requires separate texturing/baking (Blender/ComfyUI) for full PBR/normals. |
| **Tripo Studio (Cloud)** ([tripo3d.ai/pricing](https://www.tripo3d.ai/pricing)) | Freemium: 200 credits/mo (older export model, public outputs) | Cloud (browser/API) | **No** | Free tier: **attribution required**, IP stays with Tripo. Commercial ownership requires paid plan (~$5–$20/mo) or paid API. | Browser/API (works from any Mac) | **Yes** (cloud studio supports front/side/back) | **GLB, FBX, OBJ, USDZ** + PBR & normal maps (higher quality on paid tiers). |
| **Meshy** ([meshy.ai/pricing](https://www.meshy.ai/pricing)) | Freemium: 100 credits/mo, **heavily gated downloads** (~10/mo **untextured** Meshy 6 Lite only; textured flagship exports require paid ~$10–$20/mo) | Cloud (browser/API) | **No** | Free tier: **CC BY 4.0** (attribution required). Paid: private commercial ownership. | Browser/API (works from any Mac) | **Yes** (tier-dependent) | **GLB, FBX, OBJ, USDZ, STL** + embedded PBR (albedo, roughness, normal) on paid exports. |
| **Hyper3D Rodin** ([hyper3d.ai](https://hyper3d.ai/)) | Limited free preview credits; commercial exports paid | Cloud (browser/API, e.g., fal.ai) | **No** | Proprietary; unrestricted commercial rights require paid tier/API | Browser/API | **Yes** (Gen-2.5 accepts up to 5 multi-view images) | **GLB, GLTF, FBX, OBJ, USDZ, STL** + clean quad topology + full PBR & normal maps. |
| **InstantMesh** ([TencentARC/InstantMesh](https://github.com/TencentARC/InstantMesh)) | **Yes** | Local | **Yes** | **Apache-2.0** | CUDA-first; requires community MPS workarounds on ≥16GB Apple Silicon. Speed/reliability **unverified**. | Single-image (uses internal multi-view diffusion) | **GLB, OBJ** with basic UV/vertex colors; weak PBR/normal maps without manual cleanup. |

**License warning:** Hunyuan3D 2.0/2.1's community license explicitly excludes the **EU, UK, and South Korea**. Do **not** build Flipwise assets on Hunyuan3D weights if developing or distributing from Europe.

### 3.3 Textures, normal maps, and why runtime 3D hurts a mobile study PWA

1. **Static meshes aren't animation-ready:** Every image-to-3D model above outputs a static mesh with no rig or blendshapes. Making a character react to streaks/taps/boss hits still requires auto-rigging, weight-paint cleanup, and animation clips in Blender.
2. **Bundle & memory tax on iPhone:**
   - `three` core adds **~150–160 kB gzipped** (~600 kB parsed), and `@react-three/fiber` + `@react-three/drei` push baseline 3D JS to **~190–220 kB gzipped** — more than doubling Flipwise's entire current main JS bundle (**~123 kB gz**, per `docs/perf-log.md`).
   - Raw AI `.glb` exports are commonly 5–25 MB due to dense triangles and 2K/4K PNG maps. Running safely inside iOS Safari's strict tab VRAM ceiling requires post-processing every asset through `gltf-transform` with **Meshopt** (`EXT_meshopt_compression`, much faster/lighter decode than Draco WASM) + **KTX2 / Basis Universal** (ASTC GPU-compressed textures so PNGs don't decompress into tab-crashing VRAM) + capping maps to 512–1024px, plus shipping Basis/Meshopt WASM decoders.
   - Normal maps only pay off under dynamic 3D lighting; on a small mobile study card, a live WebGL context adds shader compile hitches, thermal/battery drain, and complexity with minimal learning benefit.
3. **Service worker & iOS storage realities:**
   - Flipwise's `build/serviceWorker.ts` (`src/pwa/swVersion.ts`) currently precaches **all** `.png` and `.svg` files in `public/` at install time. Dropping multi-MB assets into precache would stall PWA installs on cellular connections.
   - Under [WebKit's storage policy](https://webkit.org/blog/10226/full-third-party-cookie-blocking-and-more/), regular Safari browser tabs evict script-writable storage (Cache API + IndexedDB) after **7 days of Safari use without interacting with the origin**, while **Home Screen PWAs are exempt** when used from the Home Screen (though iOS can still evict caches under low disk pressure). Keeping game assets tiny and runtime-cached makes silent recovery instant.

### 3.4 2.5D Parallax from Layered Transparent PNG/WebP Cutouts (cheaper option)

- Generate 2–4 clean transparent PNG layers per scene/boss using **Nano Banana 3** (e.g., background plate, midground prop/silhouette, foreground emblem/character), convert to **alpha WebP** sized for mobile `@2x` (typically **20–60 KB per layer**, ~80–150 KB per scene vs. 1–5 MB per GLB).
- Keep all **lettering, badges, HP bars, numbers, and UI icons as crisp hand-authored HTML/SVG** (never AI-rendered text).
- Animate depth and hit reactions strictly with **compositor-only `transform: translate3d(...) scale(...) rotate(...)` and `opacity`** — zero animated `blur()`, `box-shadow`, `top`/`left`, `width`/`height`, or parent-inherited CSS variables updated per frame.
- **Hide offscreen layers:** unmount inactive stages on route change, pause looping CSS animations when `document.hidden` or offscreen (`IntersectionObserver`), and never stack full-viewport blended layers — directly preventing the Chrome/Arc lag seen on the earlier cinematic site.

### 3.5 Recommended Pipeline (ONE clear choice)

> **Recommendation: Hybrid Inline SVG (interactive puppy, HUD, icons, lettering — extending `src/game/art/`) + 2.5D Layered Transparent WebP Cutouts (generated via Nano Banana 3 → converted to mobile-sized alpha WebP) for Boss Emblems & Unlockable Room Themes. Zero runtime Three.js / WebGL in v1.**

Why this wins for Flipwise (React 19, TS, Vite, raw IndexedDB, GitHub Pages, mobile-first offline PWA):

| Criterion | Chosen 2.5D WebP + SVG Pipeline | Runtime Three.js / R3F + GLB |
| --- | --- | --- |
| **JS bundle delta** | **0 kB** new deps (lazy game UI chunk ~15–25 kB gz) | **+150–220 kB gz** + WASM decoders |
| **iPhone load & frame time** | Instant paint (<100ms target in `docs/perf-log.md`); 80–150 KB/scene | Shader compile + WASM decode + 1–5 MB/model |
| **Offline SW caching** | Route `public/game/*.webp` through `RUNTIME_CACHE` (on-demand cache-first / SWR, <2 MB total); zero install-time bloat | Large GLBs + decoders bloat cache & risk iOS memory eviction |
| **Chrome / Arc / iOS perf rule** | 100% `transform` + `opacity`; offscreen layers hidden/unmounted; zero WebGL context | High GPU/VRAM cost; multi-layer compositing + WebGL risk |
| **Cost & licensing** | Free/existing Nano Banana 3 + own SVG; zero subscriptions or EU license traps | Cloud tools gate textured downloads behind paid tiers; Hunyuan3D excludes EU |

*Future escape hatch (post-v1 only):* If a 3D collectible/trophy room is ever desired, use **Microsoft TRELLIS (MIT)** or **TripoSG (MIT)** (never Hunyuan3D due to EU restriction) → Blender + `gltf-transform` (Meshopt + KTX2) *or* a procedural `img2threejs` factory, lazy-loaded behind a single opt-in route.

---

## 4. Game-mode design

### 4.1 Design Philosophy (General + Steve Jobs simplicity)

Flipwise is a calm, fast spaced-repetition tool first. Game mode extends the existing **Game mode › Puppy** (no separate second mode) under two hard product rules:

- **Strictly general (subject- and major-agnostic):** Game mode works identically on **any** deck a user studies — regardless of discipline, major, or language. There must be **no robotics-, course-, or subject-specific themes, characters, level names, or bosses**. Every level, boss encounter, and reward tier is derived solely from generic deck and FSRS data: card `difficulty` and `stability`, `lapses` and leech-like repeat failures, due and overdue cards, and deck size.
- **Steve Jobs simplicity — build on what exists, cut the rest:** Keep **one** currency (**Paws**, earned only from real study reviews), **one** home companion (**Puppy**), and **existing study/catch-up/quiz engines** (`StudySession`, `CatchupPage`, `src/quiz/local.ts`).
- **What we deliberately cut:**
  - No separate game mode alongside Puppy.
  - No energy bars / hearts / lives that punish mistakes or block studying.
  - No countdown timers on flashcards (hurts deep recall and complex cards).
  - No second currency (gems/coins), loot boxes, gacha RNG, or purchasable streak freezes.
  - No bonus paws from combos or Boss rounds (paws stay tied 100% to real FSRS study).
  - No leaderboards or social feeds (preserves offline-first privacy and Firebase Spark quota).
  - No runtime 3D WebGL in v1.

### 4.2 Core Loop: Levels, Streaks, Combos, Boss Rounds, Rewards

1. **Levels (100% derived from generic FSRS & deck data — zero drift, zero extra sync conflicts)**
   - **Study Level (Player):** Derived deterministically from lifetime `earnedTotal` paws (from real study reviews in `src/game/points.ts`), e.g., `level = Math.floor(Math.sqrt(earnedTotal / 40)) + 1`. Because it is derived from the synced `ReviewEvent[]` log, every device computes the exact same level offline and online. Milestone levels (Lv 2, 4, 7, 10…) unlock subject-neutral room backdrops and wardrobe items.
   - **Deck Levels (1–5 per Deck/Subject/Lecture):** Derived strictly from generic FSRS `replay(log)` state (`stability`, `difficulty`, `lapses`), `mastery()` (`src/mastery.ts`), and deck size: Lv 1 (started), Lv 2 (≥25% studied), Lv 3 (≥50% solid stability/mastery), Lv 4 (≥75% solid), Lv 5 (`Aced`, ≥90% solid + at least one Boss clear). Uses neutral numeric tiers (`Lv 1`–`Lv 5`), never subject-themed titles, and appears only when `game.state.mode === 'game'`.

2. **Streaks (unified — zero duplication)**
   - Keep `src/calendar/dailyStats.ts` (`04:00` local study-day cutoff, `MIN_STREAK = 2`) and `src/game/points.ts` (7-day streak multiplier up to 1.5×) as the single streak engine. No second streak counter that can disagree with Calendar or Progress.

3. **In-Session Combos (ephemeral, zero persistence, zero extra paws)**
   - Active in `StudySession`, `CatchupPage`, and **Boss Rounds** when `mode === 'game'`.
   - Consecutive passes increment a session-only combo counter (`3`, `5`, `10`, `20` milestone beats):
     - `Good` / `Easy` (Study), `Knew it` (Catch-up), or correct Boss answer → `combo + 1`.
     - `Hard` (Study) → **holds combo steady** without resetting (matches `sessionStats.ts` pass semantics and preserves Flipwise's *"honest ratings never punish you"* rule).
     - `Again` / missed → gently resets combo to `0` (calm fade, no harsh red shake).
   - **Zero paw inflation:** Combos award **no extra paws**. They drive tactile juice only (subtle spring scale on the combo pill, ascending Web Audio chime pitch in `sound.ts`, puppy cheer on summary, and visual Boss damage multipliers), so learners are never incentivized to spam `Easy`.

4. **Boss Rounds (general, 100% practice-only; built on `src/catchup.ts` + `src/quiz/local.ts`)**
   - **Entry:** One tap (`Boss round`) on any deck/subject/lecture header or from a recommended "Next Boss" chip on `GameHome` (when a deck has ≥5 eligible cards).
   - **Generic deck-data selection (scaled to deck size, 5–10 cards):** Pure selector works on any deck using only generic FSRS and deck signals: (1) leech-like repeat failures and high-`lapses` / high-`difficulty` / low-`stability` cards from `replay(log)` + `weakSpots()`, (2) currently due and most-overdue cards (`isDueState`), and (3) remaining eligible cards in that deck. Round length scales with deck size (`min(10, max(5, eligibleCount))`).
   - **Hybrid card format (reuses existing code, strictly practice-only):**
     - Cards with clean short backs (`makeQuestion()` returns non-null in `src/quiz/local.ts`) appear as **4-choice quick hits**;
     - Long, multi-step, or table-formatted cards fall back to the **tap-to-reveal + swipe/2-button flow** (`Knew it` / `Didn't know`, borrowing the gesture/UI from `CatchupPage` without calling `onAppend`).
   - **Boss encounter presentation:** A compact, **subject-neutral** 2.5D layered stage header at the top of the phone screen (generic boss tier emblem scaled by deck size / lapse pressure + clean `scaleX` HP bar — never tied to a specific subject or major). Correct answers chip Boss HP (`transform` knockback + hit chime); misses deal no self-damage and re-queue that card once at the end of the round so the learner reinforces it.
   - **Win condition & rewards (cosmetics only, zero paws):** Defeat the Boss (reach 0 HP / ≥75% accuracy) → `ConfettiBurst` (`motion === 'full'`), records the deck's Boss Clear, and unlocks **cosmetics only** (trophies, exclusive wardrobe items, or unlockable room themes) in your Puppy's bag/wardrobe — **never extra paws**.

5. **Rewards (integrated with Puppy Wardrobe & Shop)**
   - **Paws** come strictly from real FSRS study reviews (`src/game/points.ts`) and buy food, baths, and standard shop cosmetics.
   - **Boss clears & Study Levels** unlock **cosmetic-only rewards** (trophies, exclusive Puppy wardrobe pieces across `neck`/`head`/`face`, and subject-neutral 2.5D **Room Stage Themes** such as Cozy Room [default], Sunset Balcony, and Starry Loft).

### 4.3 FSRS (`ts-fsrs`) Protection Rules (Strict Contract)

`replay(log)` in `src/scheduler.ts` remains the **sole source of truth** for card memory state (`stability`, `difficulty`, `due`, `lapses`). Game mode never mutates FSRS state directly and never fabricates reviews.

| Flow | Card state at answer time | Writes `ReviewEvent` (affects FSRS)? | Rating logged | Earns Paws? |
| --- | --- | --- | --- | --- |
| **StudySession** | Due or New in queue | **YES** (existing) | `again` / `hard` / `good` / `easy` | **YES** (`points.ts`; combos add 0) |
| **Quick Catch-up** | **Due** (`isDueState(state, at)`) | **YES** (`catchupAnswer()`) | `knew → good`, `missed → again` | **YES** (`points.ts`; combos add 0) |
| **Quick Catch-up** | **Not due** (new / future-due) | **NO** (`null`) | Practice only | No (builds session combo only) |
| **Boss Round — Active-Recall card** | **Any (even if due!)** | **NO — PRACTICE ONLY** | None | **NO** (cosmetics/trophies only) |
| **Boss Round — MCQ card (`local.ts`)** | **Any (even if due!)** | **NO — PRACTICE ONLY** | None | **NO** (cosmetics/trophies only) |
| **Quick Quiz (`#/practice/quiz`)** | Any | **NO** (existing) | None | No |
| **Demo / Sample cards** | Any | Local only (`demo: true`), never synced | Existing | No (`isSyncableReview` = false) |

**Why Boss Rounds are 100% practice-only:** Keeping Boss Rounds strictly decoupled from `ReviewEvent[]` guarantees that playing or replaying a Boss Round can never inflate stability, reset intervals, or create accidental review/undo side effects — even when a card happens to be due. Real due reviews happen in `StudySession` and `CatchupPage`.

### 4.4 Offline Storage & Sync Compatibility (Reuses Puppy Ledger — No New Collection or IDB Store)

Because Boss Rounds are **practice-only** and award **cosmetics/trophies only** (and combos earn zero paws), **no new `RecordCollection` (`game~*`) in `src/sync/merge.ts` and no new IndexedDB object store in `src/reviewStorage.ts` are needed.** The existing append-only Puppy ledger (`users/{uid}/puppy/{eventId}` via `src/game/state.ts`, `src/game/persistence.ts`, `src/game/sync.ts`) already handles offline storage, cross-tab `storage` updates, per-account isolation, guest carry-over, and Firestore sync under existing owner-only `firestore.rules`.

#### Code-verified check: how older clients handle new Puppy ledger data
Inspecting `src/game/state.ts` (`readGameEvent`, `replayEvent`), `src/game/sync.ts` (`cycle`), `src/game/art/Cosmetic.tsx`, and `src/game/art/ItemArt.tsx` reveals two critical facts:

1. **Zero-price `purchase` events are 100% compatible with older clients today:**
   - `readGameEvent()` (`src/game/state.ts:91–94`) accepts `{ id, at, kind: 'purchase', itemId: <any string>, itemKind: 'cosmetic', price: 0 }` (`validTime(0)` is `true`, and `itemId` is deliberately **not** allowlisted against `SHOP_ITEMS` so retired/unknown items are preserved).
   - `replayEvent()` (`src/game/state.ts:144–150`) adds `price` (`0`) to `state.spent` and pushes `itemId` onto `state.owned`.
   - `GameHome.tsx` (`SHOP_ITEMS.filter(...)`), `ItemArt.tsx` (`if (!item) return null`), and `Cosmetic.tsx` (`default: return null`) all ignore unknown `itemId`s without throwing.
   - `equip` events on existing slots (`neck`, `head`, `face`) also validate and render safely (`Cosmetic.tsx` returns `null` for unknown IDs).
   - **Consequence:** Encoding unlocked Boss/level cosmetics, trophies, and even per-deck boss clear markers (`itemId: 'boss-clear:<scopeId>'` or dedicated catalog IDs with `price: 0`) as `{ kind: 'purchase', itemId, itemKind: 'cosmetic', price: 0 }` means **older clients persist them locally, never break, never drop them, and never spend paws.**

2. **Subtle cursor hazard if a brand-new action `kind` or new `equip` slot (`'room'`) is introduced:**
   - In `src/game/state.ts:79–103`, `readGameEvent()` returns `null` for any unrecognized `kind` (e.g., `'boss-clear'`) or unrecognized `slot` (e.g., `'room'` outside `['neck', 'head', 'face']`). Older clients **do not crash** and **do not overwrite or delete** the Firestore document.
   - **However**, in `src/game/sync.ts:14–20`, `cycle()` advances `flipwise.puppy.v1.cursor.<uid>` to `max(doc.srv)` across *all* pulled docs — including ones where `readGameEvent()` returned `null`. If that older device later upgrades to the new app version, its saved `v1` cursor is already past those earlier docs, so incremental pull (`srv > cursor - 2 min`) would skip them.
   - **Safe path:**
     - **Use `{ kind: 'purchase', itemId, itemKind: 'cosmetic', price: 0 }`** for all cosmetic/trophy unlocks and deck boss-clear unlocks (`boss-clear:<scopeId>`), avoiding any new `kind` for unlocks entirely.
     - **If PR 5 adds a new `'room'` slot to `equip` (or if any future PR adds a new `kind`):** bump the local pull cursor key once from `flipwise.puppy.v1.cursor.<uid>` to `flipwise.puppy.v2.cursor.<uid>` (defaulting to `0` on upgraded devices). Because `users/{uid}/puppy/*` is an idempotent append-only union of tiny immutable docs, a single one-time full pull per upgraded device safely backfills any events skipped while the device ran an older build — with zero migration of existing `localStorage` keys, IndexedDB stores, or Firestore docs.

### 4.5 Phone-First UX, Touch Targets & Reduced Motion

- **Phone-first (`390×844` baseline):** All primary actions (swipe zone, 2-button recall, 4-button MCQ options) sit in the lower thumb zone with `env(safe-area-inset-bottom)` clearance; no hover-dependent controls (`@media (hover: hover) and (pointer: fine)` only).
- **44px minimum touch targets:** Every button, MCQ option, sound button, and Boss entry chip enforces `min-height: 44px; min-width: 44px` (using invisible `::before` hit expansion where visual chips are tighter).
- **3-tier motion compliance (`full` / `reduced` / `off` via `resolveMotion` + `prefers-reduced-motion`):**
  - `full`: 2.5D transform-only stage reactions, HP bar `scaleX` transition (`--ease-out`), combo pill spring pop, `ConfettiBurst` on victory.
  - `reduced`: No parallax travel, shake, bounce, or particle/confetti bursts; ≤100ms opacity-only transitions; swipe tracking remains 1:1 (direct manipulation) with instant snap settle on release.
  - `off`: Zero animation/transition durations; immediate numeric/state swaps; progression never waits on `animationend`.
- **Perf budget:** Every UI PR must pass `scripts/perf-bench.cjs` (390×844, 4× CPU throttle) with no regression to rating/card-advance frame times (median 16.8ms, no >50ms long tasks) and offscreen 2.5D layers unmounted or paused via `IntersectionObserver` + `visibilitychange`.

### 4.6 Minimal PR Breakdown (build order, one feature per PR)

Old `feat/game-records-sync` is **dropped** (reuses existing Puppy ledger instead).

| # | Branch | Base | Scope | Done Criteria | Tests |
| --- | --- | --- | --- | --- | --- |
| **1** | `feat/game-levels` | `main` | Add pure `src/game/levels.ts` (Study Level from `earnedTotal` paws + generic Deck Levels 1–5 from `replay(log)` stability/difficulty/lapses, `mastery()`, deck size, and optional cleared boss set); render subtle level badges in `GameHome` and deck/subject rows (Game mode only). | Zero new persisted state; subject-agnostic across any deck; Focus (`classic`) mode unchanged; identical results across devices from the same log. | Unit tests in `src/game/levels.test.ts` covering empty log, varied deck sizes, demo filtering, undo recalculation, and boundary thresholds. |
| **2** | `feat/game-session-combos` | `main` | Add pure ephemeral combo tracker (`src/game/combo.ts`, `Hard` holds, `Again` resets, **0 extra paws**), compact HUD pill, and ascending Web Audio cues in `src/game/sound.ts`; wire into `StudySession` and `CatchupPage` (Game mode only). | Zero FSRS writes and zero extra paws; respects `full`/`reduced`/`off` motion; no rating-next perf regression. | Unit tests (`src/game/combo.test.ts`), `StudySession.test.tsx` & `CatchupPage` tests, plus `scripts/perf-bench.cjs` check. |
| **3** | `feat/game-boss-engine` | `main` | Add pure practice-only Boss Round engine (`src/game/boss.ts`: generic deck-data selector from lapses/leeches, difficulty/stability, due/overdue, scaled to deck size; hybrid `local.ts` MCQ + reveal/swipe step reducer; Boss HP logic) and cosmetic/trophy unlock helpers on the existing Puppy ledger (`src/game/catalog.ts`, `src/game/state.ts`, `src/game/store.ts` using zero-price `purchase` events). | **Zero `ReviewEvent` writes** (even on due cards); **zero paws** awarded; subject-agnostic across any deck; older-client compatibility proven for `price: 0` cosmetic/boss-clear events. | Unit tests in `src/game/boss.test.ts`, `src/game/state.test.ts`, and `src/game/store.test.ts` proving FSRS non-corruption, generic deck-size scaling, table-card fallback to recall, and older-client ledger replay safety. |
| **4** | `feat/game-boss-ui` | `feat/game-boss-engine` | Add lazy-loaded `src/game/ui/BossRoundPage.tsx`, route `#/game/boss/:subjectId/:lessonId` in `src/routes.ts`, one-tap Boss entry on deck/`GameHome`, generic Boss HP header, 44px touch targets, keyboard shortcuts, and victory cosmetic/trophy reveal (also passes cleared boss set into PR 1's Deck Lv 5 once merged). | Works 100% offline on 390×844 on any deck; clearly labelled `Practice only`; respects `full`/`reduced`/`off` motion; never calls `onAppend`. | Component & routing tests (`BossRoundPage.test.tsx`, `routes.test.ts`) + mobile viewport check. |
| **5** | `feat/game-25d-stage-art` | `feat/game-boss-ui` | Add 2–3 unlockable subject-neutral 2.5D room themes & generic Boss stage emblems (Nano Banana 3 transparent WebP cutouts + SVG chrome under `public/game/`), add `'room'` equip slot with one-time `v2` Puppy cursor backfill in `src/game/persistence.ts`, route `public/game/*.webp` to `RUNTIME_CACHE` in `build/serviceWorker.ts`, and add `IntersectionObserver`/`visibilitychange` offscreen pause. | Zero precache bloat; no subject-specific art; works offline after first visit; strictly `transform` + `opacity` animations; offscreen layers hidden/paused; upgraded devices recover prior `'room'` events cleanly; `perf:bench` clean. | `src/pwa/pwa.test.ts` (SW runtime-cache routing), `src/game/persistence.test.ts` (v2 cursor backfill), `GameHome` room-theme equip tests, and `scripts/perf-bench.cjs` before/after comparison. |

---

## 5. Decisions (Joseph, 10 Dec 2026)

1. **Extend Puppy only:** Build levels, combos, and boss rounds into the existing **Game mode › Puppy** — no separate second game mode.
2. **Boss Rounds are strictly practice-only:** Boss Rounds never write FSRS `ReviewEvent` entries, not even for due cards.
3. **Cosmetic-only rewards, zero bonus paws:** Boss clears unlock cosmetics/trophies/room themes only (no paws). In-session combos also give zero extra paws; paws stay earned exclusively from real study reviews.
4. **General across any deck:** Strictly subject- and major-agnostic — no robotics-, course-, or subject-specific themes, characters, level names, or bosses. Levels and Boss Rounds derive solely from generic deck and FSRS data (`difficulty`, `stability`, `lapses`, repeat failures/leeches, due/overdue cards, deck size).
5. **Reuse existing Puppy sync ledger:** Persist cosmetic/trophy unlocks and room themes via `users/{uid}/puppy/{eventId}` (`src/game/state.ts` + `src/game/sync.ts`) — no new `RecordCollection` and no new IndexedDB store.
