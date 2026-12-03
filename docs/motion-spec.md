# Flipwise motion and corners

Implementation proposal for `motion/polish` at `b69d1d7`; mobile baseline 390px. Calm, immediate feedback; no decorative motion on repeated study actions. No runtime changes in this document.

## Radius tokens

Replace scattered radii with this proposed scale; current `sm: 10px`, `md: 14px` become slightly softer:

```css
--radius-xs: 10px;       /* code, tiny rectangular marks */
--radius-sm: 16px;       /* inputs, search, small popovers */
--radius-md: 28px;       /* grouped list containers */
--radius-lg: 32px;       /* cards and large study surfaces */
--radius-sheet: 40px;    /* sheet corners (top on mobile; all sides on desktop) */
--radius-tile: 14px;     /* 40px icon tiles; squircle where supported */
--radius-tile-sm: 10px;  /* 28px tiles */
--radius-tile-lg: 18px;  /* 56px tiles */
--radius-rating: 20px;   /* Again / Hard / Good / Easy */
--radius-pill: 999px;    /* buttons, chips, tracks, handles */
--radius-circle: 50%;    /* circular icon buttons, dots, avatars */
```

Size selects the radius, not component nesting depth. Keep icon tiles proportional: 28/40/56px tiles use 7/10/14px radii. Do not make ordinary buttons pills. Sheet desktop dialogs use `lg` on all corners.

For nested surfaces sharing a contour, **outer radius = inner radius + inset** (padding plus border measured between their edges). Example: 24px outer, 12px inset → 12px inner. Derive locally with `max(0px, calc(var(--outer-radius) - var(--inset)))`; do not force unrelated child controls to follow this rule. This is exact for circular corners, a visual approximation for squircles.

Apple continuous corners are the visual reference, not a promise of identical geometry. Use ordinary `border-radius` as the complete fallback. Optionally apply `@supports (corner-shape: squircle) { … { corner-shape: squircle; } }` only to cards, groups, tiles and dialogs, with matching shapes on nested clipped surfaces. Keep circles/pills round. No SVG masks, JS corner generation, or animated radii. Check both shapes at 390px before adoption; CSS squircles are not Apple's proprietary curve. [Corner-shape reference](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/corner-shape).

## Motion tokens and policy

```css
--dur-press: 80ms;    /* pointer-down acknowledgement */
--dur-fast: 150ms;    /* release, chevrons, local state */
--dur-base: 200ms;    /* disclosure, screen crossfade */
--dur-sheet: 280ms;   /* sheet entry; exit 200ms */
--ease-out: cubic-bezier(.23, 1, .32, 1);
--ease-move: cubic-bezier(.65, 0, .35, 1);
--ease-sheet: cubic-bezier(.32, .72, 0, 1);
--press-scale: .97;
```

Use existing `resolveMotion` as authority: off wins; in-app reduced or OS `prefers-reduced-motion` yields reduced; otherwise full. React, WAAPI, CSS and View Transitions must all honor the effective mode and cancel running effects when it changes.

- **Full:** tokens above; no delays before tap feedback or state updates. Fast release feels spring-like without overshoot. Retarget transitions from current values; cancel stale WAAPI effects.
- **Reduced:** no scale, travel, rotation, stagger, springs, animated height or scroll. Optional opacity-only fade ≤100ms; pressed color/opacity changes immediately. Preserve switch position transforms needed to express state.
- **Off:** all animation/transition durations zero, including pseudo-elements and route snapshots; immediate state and feedback. Never depend on `animationend` for correctness.

## Interaction decisions

| Interaction / current behavior | Proposed behavior |
| --- | --- |
| Buttons, lesson links, rating controls; existing spring helper overshoots to 1.04 | Pointer-down scale .97 in 80ms; release to 1 in 150ms ease-out. Cancelled pointers reset. No bounce or competing CSS/WAAPI transforms. Keep fixed hit areas ≥44×44px around animated visuals; keyboard activation immediate with visible focus. |
| Subject expand/collapse; current display toggle plus entry fade | Default: immediate layout change, 150ms opacity on explicit opening and 150ms chevron rotation. No lesson stagger or close delay. Keep expensive mastery derivation out of animation frames. Only if phone profiling passes, trial 200ms grid rows 0fr↔1fr, with inner `min-height: 0; overflow: hidden`; retain content through close, then hide/inert it. Grid interpolation performs layout every frame. Reversal must continue from current progress. |
| Return to Subjects after opening/leaving a study set; `SubjectGroup.openIds` initializes empty | **Priority fix:** hoist expanded ID set above route lifetime (optionally session storage for reload), keyed by stable subject IDs. Capture Subjects scroll offset and anchor before navigation. Render restored expansion on the first commit, then restore actual scroll container before paint once content exists; avoid racing global scroll-to-top. Use instant scroll, clamp if content changed, remove deleted IDs. Do not animate collapse, expansion, chevron, list entry or route entry on this return. Never restore via a post-paint toggle. Restore focus without scrolling. |
| StudyOptionsSheet and shared Sheet; immediate unmount on close | Animate sheet translateY(100%)→0 over 280ms; backdrop opacity in parallel over 150ms. Exit 200ms, retaining portal until complete with cancellation-safe cleanup. Centered dialogs use opacity + scale .98→1 over 200ms. Content enters as one unit. Trap focus, lock background scroll, restore trigger focus; keep Done/Escape/backdrop dismissal. |
| Sheet drag (enhancement) | Start on ≥44px handle/header target; capture pointer, track translation 1:1 with no transition and no per-frame React state. Preserve content scrolling. Dismiss at 30% sheet height or downward velocity ≥.5px/ms after ≥12px travel; otherwise spring back using existing velocity-seeded helper, tuned to settle around 250–300ms without visible bounce. Catch an interrupted spring at its current position; handle pointercancel. Reduced/off snap on release; direct manipulation remains functional. |
| Hash-route screen/tab changes | Optional same-document `document.startViewTransition`, feature-detected and full-mode only; commit destination React DOM inside update callback before capture. Crossfade content 150–200ms, keep tab bar stationary. Skip older pending transition on rapid navigation. Unsupported: immediate navigation. Never combine route keyframes and snapshots. Return-to-Subjects bypasses both. |
| Switches, segmented controls, selected calendar day | Commit state immediately; translate thumb/indicator 150ms ease-out, no stretch/bounce. Static color update or ≤150ms local color transition. Keep labels stable and ≥44px targets even when visual controls are smaller. |
| List additions/removals, loading and study progression | Stable ID keys; local added row opacity + ≤4px translate over 150ms, removal fade ≤150ms if needed. No whole-list replay on filter/log updates. Default no stagger; occasional newly revealed short list max 4 items ×20ms, total ≤240ms. Repeated ratings/card advancement never wait for entrance animation. Preserve existing efficient transform card motion; skip celebration effects in reduced/off. |

## Performance gate and alternatives

Transform/opacity are the default; no animated blur, shadows, padding, margins, width, or persistent blanket `will-change`. Use temporary promotion only after profiling; avoid inherited CSS variables updated per drag frame. No new animation dependency required.

`interpolate-size: allow-keywords` plus `height: 0↔auto` is an alternative experiment, scoped to the disclosure and feature-detected, not a second simultaneous animation. It still performs layout and has limited availability; keep instant layout fallback. Clip-path is also measurement-gated, not assumed compositor-only. [Intrinsic-size reference](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/interpolate-size).

Before enabling any layout animation or route snapshots, profile Joseph's phone with the largest subject and rapid toggles. Target ≤16.7ms frames at 60Hz (≤8.3ms at 120Hz), no repeated missed frames or animation-induced long tasks. If it fails, retain immediate layout plus local opacity. Verify expand → study → back preserves expansion and scroll without a visible intermediate frame; also rapid reversal, sheet drag/scroll cancellation, all three motion modes, OS preference changes, and unsupported enhancement fallbacks. These are acceptance checks, not claims of measured performance.
