# Game mode › Puppy

## Earning paws

You earn paws from recorded reviews of your study cards, including eligible reviews from before you adopted your puppy.

| Rating | Base paws per card per study day |
| --- | ---: |
| Again | 1 |
| Hard | 2 |
| Good | 3 |
| Easy | 3 |

- A card’s first recorded review adds **1 paw**. If you retry a card on the same day, a higher rating can bring that card’s points up to the new rating’s value. For example, Again followed by Good earns 3 base paws altogether.
- Reviewing **20 different cards** in a study day adds **12 paws**.
- Your study day starts at **4 a.m. local time**. Each consecutive day with an eligible review adds about **8⅓ percentage points** to that day’s multiplier. The first day pays 100%, and the seventh day and beyond pay 150%. A missed day restarts the multiplier.
- The first **75 base and first-review paws** in a day count in full. Additional paws earn progressively less, approaching **45 extra**. The goal bonus and streak multiplier apply afterward. The final result rounds down to a whole paw.
- A day with 40–120 distinct Good reviews on previously studied cards earns roughly **106–124 paws** on day one or **159–186 paws** with a full streak. A bowl of kibble costs 20 paws. The current wardrobe prices range from 80 to 250 paws.
- Practice-only answers, the sample decks, synthetic demo history, and historical reviews brought in by an Anki import earn zero paws. Anki history still counts when deciding whether you have previously reviewed a card. Undo recalculates earnings from the remaining reviews.

## Caring for your puppy

A new puppy starts at **100 fullness**. Fullness falls by **35 points per 24 hours**, including when the app is closed or you switch to Classic mode.

| Fullness | Mood |
| --- | --- |
| 70–100 | Happy |
| 40 to below 70 | Content |
| 15 to below 40 | Hungry |
| Below 15 | Thin |
| At 0 for at least 48 hours | Starving |

A full puppy becomes hungry after about **41 hours** and reaches zero after about **69 hours**. Thinness gradually increases below 15 fullness and reaches its maximum after approximately **58 hours** in that range. Keeping fullness at 15 or above for **24 hours** restores a severely thin puppy’s appearance. Food raises fullness right away.

After **72 hours** without a meal or bath, the puppy gets stinky. Meals before that point restart the timer. A bubble bath clears the stink and restarts the timer. Your puppy is always there when you get back, even after a long break.

## Integration and storage

- Call `useGame(log, timeZone?)` with the app’s current live review log, including the new array after an answer, undo, or sync. The hook returns `state`, `balance`, `today`, `condition`, and `actions`. `condition` is `null` before adoption. Hook actions are synchronous and throw `GameActionError` on rejected operations. Use `pawsForReview(logBeforeAnswer, review, now?, timeZone?)` for a toast after the app successfully saves an answer. Skip a zero award.
- `earnedPaws` uses the calendar’s `toStudyDateKey`. With the same live log, cutoff, and time zone, devices compute the same totals. By default the calendar follows the device’s time zone, so devices in different zones can group reviews differently. Both points functions accept an explicit IANA time zone for callers that use a common zone. Above 75 raw paws, the additional credit is `45 × overflow / (overflow + 60)`.
- Browser storage keeps one immutable action per key and a receipt indicating whether the action reached the cloud. Unavailable browser storage falls back to in-memory state. The sync outbox and cursor are account-scoped. The first binding can bring along a guest puppy. Switching accounts opens the new account’s puppy and preserves the previous one with its outbox.
- The existing account sync cycle pulls and pushes immutable documents at `users/{uid}/puppy/{eventId}`. The current owner-only Firestore rule covers these paths. Each device unions actions by ID and replays them in timestamp and ID order. Mode, puppy identity, and each wardrobe slot take the latest applicable action. Care actions replay in order and purchases retain the price paid. Sync uses the same server-timestamp overlap as review sync and advances the game cursor only after locally storing the pulled actions.
- Spending is checked against the balance visible to the device at purchase time. If two devices spend the same paws offline, both purchases survive and the balance can go below zero until more study covers it. An undo can also lower the balance below zero. If two devices use the last portion offline, the first feed in replay order consumes it and the second stays in the ledger without consuming another portion.

## Art, animation, and offline caching

- The room backdrop (`src/game/art/Room.tsx`) uses responsive 3D soft-clay WebP crops (`room-phone.webp` for portrait mobile, `room-desktop.webp` for viewports `>= 768px`) with subtle CSS dust motes.
- The default breed (`golden`, “Honey”) renders as a layered 3D soft-clay cutout rig (`src/game/art/GoldenClayPuppy.tsx`) behind the shared `Puppy` interface: separate body (`full`/`thin`/`starving`), tail, far ear, head, near ear, blinkable eyes/brows or closed eyelids, mouth/lick tongue, and front turnaround (`spin`/`celebrate`) layers in explicit back-to-front anatomical order (`GOLDEN_LAYER_ORDER`).
- Every clay WebP layer is color-decontaminated along its outer matte and encoded with exact foreground RGB bleed into transparent pixels so silhouettes stay free of white halos on both the warm room backdrop and dark surfaces. Articulated joints (`GOLDEN_JOINT_OVERLAPS`) include overlap padding behind neighboring layers (extended neck ruff behind the head, rounded temple backing behind both ears, and an extended tail root behind the rump), and every animated part uses viewport-independent percentage pivots (`GOLDEN_RIG_PIVOTS`) that stay inside its joint overlap zone across phone and desktop sizes.
- CSS animations (breathing, mood-driven and excited tail wags, ear twitches/perks, blinking, head tilts, pointer-tracked petting lean via `--pet-lean`, belly roll, chomp, mlem, bath/shake with head-anchored foam, and aligned profile-to-front turnaround) run on `transform` and `opacity` only, respect `prefers-reduced-motion` and the app’s `full`/`reduced`/`off` motion setting, and pause automatically when scrolled offscreen or when the tab is hidden.
- Cosmetics (`neck`, `head`, `face`) stay anchored to the head layer on profile poses (inheriting head droop, tilt, and petting lean) and switch to centered front anchors during `spin`/`celebrate`.
- Other breeds (`cocoa`, `spotty`) remain on the existing SVG renderer behind the same `Puppy` props until swapped in a follow-up PR.
- Clay WebP assets are emitted as hashed files under `dist/assets/*.webp` (never base64-inlined into JS) and excluded from the service worker’s install-time precache. Only the active viewport’s room crop and current mood/action layers are fetched on first view; once fetched, the service worker caches them in `flipwise-runtime-v2` for offline use.
