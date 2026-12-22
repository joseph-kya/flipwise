# Game mode

Game mode adds a puppy to Today. Every subject uses the same cards, schedule and review flow as Focus mode. Paws unlock accessories only.

## Your puppy

Choose Honey, Mocha or Pepper when you turn on Game mode. Select the puppy’s name on Today to change the name or coat. Switching coats or returning from Focus mode keeps your balance, wardrobe and outfit.

- **Pet** the puppy by tapping, stroking or activating its button with the keyboard. **Treat** gives a free biscuit. Both interactions are local, with no ledger writes, hunger timer or care obligations.
- **Style** opens the wardrobe and shows your balance and today’s earnings. Select an accessory to preview it for free. Only **Unlock and wear** spends paws, at the price shown. You can wear or remove owned items for free.
- The puppy can wear one item in each of three slots. Changing one slot leaves the others alone.

| Slot | Accessories and prices in paws |
| --- | --- |
| Neck | Knit Scarf (80), Star Bandana (90), Velvet Bow Tie (100) |
| Head | Cozy Beret (120), Golden Crown (200) |
| Face | Aviator Goggles (150) |

## Earning paws

The live review log determines earnings, including eligible reviews from before you turned on Game mode. Undoing a review recalculates the total. Practice answers, sample decks, demo history and imported Anki reviews earn no paws. Imported reviews still establish whether a card has been seen before.

Each study day begins at 4 a.m. in the study time zone. The calculation runs in this order.

1. Count the best rating for each card that day. Again earns 1 paw, Hard earns 2, and Good or Easy earns 3. Add 1 for each card’s first recorded review.
2. Count the first 75 paws in full. For the amount above 75, add `45 × overflow / (overflow + 60)`.
3. Add 12 paws for reviewing at least 20 distinct cards that day.
4. Multiply by the streak bonus and round down. The multiplier grows linearly from 1 on day one to 1.5 on day seven and stays there for longer streaks.

## Rendering and motion

`Room` selects a day or night room to match the theme, with a portrait crop below 480px. `Puppy` layers a contact shadow, a complete clay pose and fitted accessories. `PuppyStage` preloads the active coat’s expressions and anchors tilt and press feedback at the paws. Breathing pauses when the puppy is offscreen or the tab is hidden.

With `prefers-reduced-motion: reduce` or Flipwise’s reduced or off setting, the puppy responds with a static expression and heart. Screen readers receive a short status message for petting and treats.

## Storage and sync

`useGame(log, timeZone?)` returns `state`, `balance`, `earnedTotal`, `today` and `actions`. Balance is lifetime earnings minus recorded spending. The v1 ledger keeps one immutable event per local key under `flipwise.puppy.v1.*` and per cloud document at `users/{uid}/puppy/{eventId}`. Replay deduplicates by ID and orders by timestamp, then ID.

- `adopt` and `updatePuppy` write an `adopt` event. Later adoptions preserve the original adoption time and outfit. `setMode` writes a `mode` event.
- `buyAndEquip` writes a cosmetic `purchase` followed by `equip`. Both `equip` and `unequip` use the same event shape, with a null item ID to clear a slot.
- Older food purchases still count at the price paid. Legacy `feed` events retain their `fullness` and `cleans` fields and consume legacy inventory on replay. Free biscuits leave that inventory untouched.
- Replay resolves retired accessory IDs for ownership and equipment without rewriting the original events or queuing a migration.

| Stored ID | Current accessory ID |
| --- | --- |
| `bandana-red` | `bandana-star` |
| `collar-gold` | `scarf-knit` |
| `party-hat` | `beret` |
| `grad-cap` | `crown-gold` |
| `glasses` | `goggles` |
