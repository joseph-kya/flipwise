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

## Boss rounds (practice only)

Boss rounds (`src/game/boss.ts`) challenge you on any deck or subject with at least **5 eligible cards** (non-suspended, non-buried). They are strictly **practice only** and **subject-agnostic**:

- **Generic card selection (5–10 cards):** Round length scales with deck size (`min(10, max(5, eligibleCount))`). Cards are prioritized solely from generic FSRS and review-history signals: leeches (`lapses >= 8`) and repeat failures (`Again`/lapses), high-difficulty or low-stability studied cards, currently due and most-overdue cards, and remaining studied/new cards.
- **Hybrid card format:** Clean, short, non-table answers appear as multiple-choice quick hits via `src/quiz/local.ts` using distractors from the deck's eligible siblings. Table-formatted, long, or multi-step answers fall back to tap-to-reveal / swipe recall (`Knew it` / `Didn’t know`).
- **Boss HP & win rules:** Each selected card contributes `10` Boss HP. Correct answers chip `10` HP and build an in-round visual combo multiplier (`1.25×` at 3, `1.5×` at 5, `2×` at 10). Missed answers deal **zero self-damage** and re-queue that card **once** at the end of the round. Defeating the Boss requires clearing every card to `0` HP with at least **75% accuracy**.
- **Zero FSRS writes & zero paws:** Answering a card in a Boss round — even a currently due or overdue card — **never** emits a `ReviewEvent`, never alters FSRS memory state, and awards **0 paws**.
- **Cosmetic-only rewards:** Boss clears and milestone trophies/wearables (`BOSS_REWARDS` in `src/game/catalog.ts`) are persisted on the existing append-only Puppy ledger as zero-price `{ kind: 'purchase', itemId, itemKind: 'cosmetic', price: 0 }` events (`boss-clear:<scopeId>` and reward IDs). Older clients already accept and retain these events in `readGameEvent` without crashing, dropping data, or changing paw balance. No new sync collection or IndexedDB store is used.
- **UI, entry points & controls (`src/game/ui/BossRoundPage.tsx`):**
  - Route: `#/game/boss/:subjectId/:lessonId` (`lessonId` defaults to `all` for a whole subject). Lazy-loaded on demand.
  - One-tap entries appear in Game mode only: a recommended **Boss round** chip on `GameHome` (prioritising uncleared decks with due or struggling cards) and a **Boss round** tile on subject/deck practice strips and lecture options sheets whenever a scope has at least 5 eligible cards.
  - Every Boss screen is explicitly labelled **“Practice only — doesn’t affect your schedule”** and displays a subject-agnostic Boss Tier crest (`Tier 1`–`Tier 3`) with a `scaleX`-transformed HP bar.
  - Keyboard shortcuts: `1`–`4` or `A`–`D` for multiple-choice hits, `Space` / `Enter` to reveal recall answers or continue, `1` / `←` (`Didn’t know`) and `2` / `→` (`Knew it`) after reveal, and `R` on summary screens to replay.
  - Motion respects `full` / `reduced` / `off` + `prefers-reduced-motion`: `full` plays a brief transform-only emblem hit recoil, `scaleX` HP bar transition, and victory entrance + `ConfettiBurst`; `reduced` and `off` disable all of those beats.
  - Unlocked Boss wearables (`Champion Ribbon`, `Mastery Crown`) can be equipped straight from the victory card or from the puppy’s Wardrobe; earned crests (`Challenger Crest`, `Grand Crest`) appear under Trophies in the puppy’s Bag.

## Integration and storage

- Call `useGame(log, timeZone?)` with the app’s current live review log, including the new array after an answer, undo, or sync. The hook returns `state`, `balance`, `today`, `condition`, and `actions`. `condition` is `null` before adoption. Hook actions are synchronous and throw `GameActionError` on rejected operations. Use `pawsForReview(logBeforeAnswer, review, now?, timeZone?)` for a toast after the app successfully saves an answer. Skip a zero award.
- `earnedPaws` uses the calendar’s `toStudyDateKey`. With the same live log, cutoff, and time zone, devices compute the same totals. By default the calendar follows the device’s time zone, so devices in different zones can group reviews differently. Both points functions accept an explicit IANA time zone for callers that use a common zone. Above 75 raw paws, the additional credit is `45 × overflow / (overflow + 60)`.
- Browser storage keeps one immutable action per key and a receipt indicating whether the action reached the cloud. Unavailable browser storage falls back to in-memory state. The sync outbox and cursor are account-scoped. The first binding can bring along a guest puppy. Switching accounts opens the new account’s puppy and preserves the previous one with its outbox.
- The existing account sync cycle pulls and pushes immutable documents at `users/{uid}/puppy/{eventId}`. The current owner-only Firestore rule covers these paths. Each device unions actions by ID and replays them in timestamp and ID order. Mode, puppy identity, and each wardrobe slot take the latest applicable action. Care actions replay in order and purchases retain the price paid. Sync uses the same server-timestamp overlap as review sync and advances the game cursor only after locally storing the pulled actions.
- Spending is checked against the balance visible to the device at purchase time. If two devices spend the same paws offline, both purchases survive and the balance can go below zero until more study covers it. An undo can also lower the balance below zero. If two devices use the last portion offline, the first feed in replay order consumes it and the second stays in the ledger without consuming another portion.
