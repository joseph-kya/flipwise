# Game mode › Companion

Game mode adds a warm, cozy 3D soft-clay puppy companion to the Today screen while keeping every card, schedule, and review flow identical to Focus mode. Everything in Game mode is subject- and major-agnostic.

## Earning paws

You earn paws automatically from recorded reviews of your cards, including eligible reviews from before you switched on Game mode.

| Rating | Base paws per card per study day |
| --- | ---: |
| Again | 1 |
| Hard | 2 |
| Good | 3 |
| Easy | 3 |

- A card’s first recorded review adds **1 paw**. Retrying a card on the same day upgrades its credit to the highest rating achieved.
- Reviewing **20 different cards** in a study day adds **12 paws**.
- Study days begin at **4 a.m. local time**. Consecutive study days scale earnings smoothly from **100%** on day 1 up to **150%** on day 7 and beyond.
- The first **75 raw paws** in a day count in full; additional paws taper smoothly (`45 × overflow / (overflow + 60)`) so steady daily study stays rewarding.
- Practice-only answers, sample decks, synthetic demo history, and historical Anki-imported reviews earn zero paws. Undoing a review recalculates earnings from the remaining log.

## Companion moods, treats, and style

Your companion stays warm, encouraging, and cozy — there are no punishment states, stink timers, or baths.

- A newly adopted companion starts at **100 fullness**, drifting gently down by **35 points per 24 hours**:
  - **70–100**: **Happy**
  - **40–69**: **Cozy**
  - **0–39**: **Hungry** (ready for a treat)
- **1-tap Treats** (`Crunchy Biscuit` 8 · `Hearty Bowl` 20 · `Feast Platter` 50): tapping a treat buys and feeds immediately with a joyful reaction. Any unused food portion left in a pre-overhaul inventory is consumed first at zero extra cost.
- **1-tap Style** (`Knit Scarf` 80 · `Star Bandana` 90 · `Velvet Bow Tie` 100 · `Cozy Beret` 120 · `Aviator Goggles` 150 · `Golden Crown` 200): tapping an unowned accessory unlocks and equips it immediately; tapping an owned accessory toggles **Wear / Wearing**.
- **Switch companion anytime**: choose between **Honey** (`golden`), **Mocha** (`cocoa`), and **Pepper** (`spotty`) or rename your companion in the **Buddy** tab or in **Settings › Game mode**. Switching preserves your paw balance, fullness, and unlocked accessories.

## Integration, legacy compatibility, and sync

- Call `useGame(log, timeZone?)` with the app’s live review log. The hook returns `state`, `balance`, `earnedTotal`, `today`, `condition`, and `actions` (`adopt`, `updatePuppy`, `setMode`, `treat`, `buyAndEquip`, `buy`, `feed`, `equip`, `unequip`).
- Browser storage persists one immutable action per key (`flipwise.puppy.v1.*`) with an account-scoped sync outbox and cursor, syncing immutable documents at `users/{uid}/puppy/{eventId}`.
- 1-tap `treat` and `buyAndEquip` emit standard v1 `purchase` + `feed` / `equip` ledger events, and `updatePuppy` emits a standard v1 `adopt` event — preserving 100% backward and forward compatibility with existing Firestore sync and per-record LWW replay.
- Legacy ledger events from pre-overhaul devices (`grad-cap`, `bandana-red`, `collar-gold`, `party-hat`, `glasses`, `bath`, `bone`) replay cleanly without losing paw balance or unlocked items (`grad-cap` → `crown-gold`, `bandana-red` → `bandana-star`, `collar-gold` → `scarf-knit`, `party-hat` → `beret`, `glasses` → `goggles`).

## 3D soft-clay art, motion, and offline caching

- **Rooms (`src/game/art/Room.tsx`)**: matched 3D soft-clay rooms for both **Light Mode** (sunlit day room) and **Dark Mode** (lamp-lit starry night room) across phone (`< 768px`) and desktop (`>= 768px`) crops, with a soft top atmospheric scrim on mobile for high-contrast study typography.
- **Companions (`src/game/art/Puppy.tsx`)**: all three breeds (**Honey**, **Mocha**, **Pepper**) share one unified whole-pose 3D soft-clay renderer with smooth cross-faded expressions (`idle`, `happy`, `cozy`), grounded contact shadows, and snugly anchored 3D clay accessories (`CLAY_COSMETIC_ANCHORS`) — zero cutout seams or flat SVG mismatches.
- **Motion (`src/game/art/PuppyStage.tsx`, `game-art.css`)**: gentle breathing, pointer-tracked 3D perspective tilt via direct compositor transform writes, squash-and-stretch press feedback, joyful hops, petting hearts, and treat toss choreography. All motion uses `transform` and `opacity`, pauses when offscreen or hidden, and adapts cleanly to `prefers-reduced-motion` and Flipwise’s `reduced`/`off` motion setting.
- **Caching**: WebP assets emit as hashed external files under `dist/assets/*.webp` (never base64-inlined into JS) and cache on demand via the service worker runtime cache.
