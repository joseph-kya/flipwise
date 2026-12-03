# Navigation structure

Status: audit of `main` at f1f048b, with the small fixes from `fix/stability` applied.
Routing is a hand-rolled hash router in `src/main.tsx` (`location.hash` → `parts[]` → one big
conditional). Every screen is a page in the hash, except three things that live in React state:
the **Study options sheet**, the **note overlay** (a note opened from a card) and **onboarding**.

## 1. Current map

### Tabs (bottom tab bar on phone, top bar on wide screens)

| Tab | Route | Shows |
| --- | --- | --- |
| Today | `#/` | Due summary + **Study** button, "Catch up on N due cards" row (only when the backlog is large), Subjects list (collapsible) with "See all" |
| Subjects | `#/subjects` | The same Subjects list, plus an **Import** button |
| Notes | `#/notes` | Lecture-note courses |
| Calendar | `#/calendar` and `#/insights` | A Calendar / Insights segmented switch at the top; both light up the Calendar tab |
| Settings | `#/settings` | One long page: Account, Appearance, Study (presets, limits, live forecast, per-course rows), Data, About |

Tapping a tab always goes to its root (iOS "pop to root" behaviour). The tab bar is hidden while
a study card is on screen, during an active catch-up, and while the note overlay is open.

### Pushed pages (have a back link at the top)

| Route | In from | Back goes to |
| --- | --- | --- |
| `#/subjects/<id>` | Subject row (Today or Subjects), Calendar day detail | Subjects |
| `#/study/<subject>/<lesson\|all>` | Lesson rows, "Study all", Insights rows (weak lessons, leeches) | the subject page |
| `#/study/global/all` | Today → Study | **was:** the subject of whatever card is showing. **now:** Today |
| `#/catchup/global/all` | Today → Catch up row | Today |
| `#/catchup/<subject>/<lesson\|all>` | Subject page → Catch up, Study header → Catch up | the subject page |
| `#/notes/<course>` | Notes index | Notes |
| `#/notes/<course>/<note>[#heading]` | Course page, prev/next links, TOC | the course |
| `#/insights/<chart>` | Insights cards | Insights |
| `#/how-it-works` | Settings → About | Settings |
| `#/import` | Subjects → Import, Settings → Data → Import | **was:** no back link (dead end except the tab bar). **now:** whichever of the two opened it |
| `#/ai-guide` | Settings → Data, Import → "Need a deck?" | **was:** no back link. **now:** Import or Settings, whichever opened it |

### Sheets and overlays (not in the URL)

| What | Opened from | Closed by |
| --- | --- | --- |
| Study options sheet (course or lesson pace, limits, forecast) | Subject page header, lesson row "…", Study header, "All caught up", Settings → Study → course row | swipe down / scrim / Done |
| Note overlay (full-screen reader) | A card's source reference during study | "Back to study", Escape. **Now also closes on any route change**, so it can't float over a different screen |
| Session complete sheet | End of a study session | **Done** (was always `#/subjects`; **now** Today for global study, the subject page otherwise), Study again, View calendar |
| Onboarding / welcome | First run, Settings → About → Show welcome again | Its own finish button |

### Exits from study

- Back link (top left) → now origin-aware (see above).
- "All caught up" → **Back to Today** / **Back to <subject>** (was always "Back to subjects").
- Study header → **Catch up** pushes `#/catchup/...`; its back goes to the subject page, not back
  into study.

## 2. Black screen on Settings: root cause (found while reading, not fixed here)

Confirmed with a repro test (TZ=Europe/Vienna):

1. Settings renders `StudySettingsSection`, which calls `useForecast` → `forecast()`
   (`src/forecast.ts`) **synchronously during render** (the `useState` initialiser).
2. For every card still in a *learning* step, `forecast()` simulates "Good" at
   `noonOf(studyDayStart(today), 0)`, i.e. **noon of the current study day**.
3. The study day rolls over at **04:00**. Between midnight and 04:00 the study day is still
   *yesterday*, so "noon of the study day" is yesterday noon, which is **before** the card's
   `last_review` (e.g. 02:00 today).
4. ts-fsrs measures elapsed time in UTC calendar days; the gap is −1, and `next_state` throws
   `FSRSValidationError: Invalid delta_t "-1"`.
5. There is no error boundary anywhere, so React 19 unmounts the whole root → blank (black in
   dark mode) screen.

Same crash, same cause, on every other screen that runs the forecast: the **Study options sheet**
(Subject page "Study options", lesson "…", Study header, "All caught up", Settings course rows).
That matches "some other menus". It stops after 04:00, which is why it looks random.

Other places that can hit the same −1: `step()` in `forecast()` re-anchors memoised cards and is
fine, but `replay()` / `usageToday()` in `scheduler.ts` replay the log in stored order, so an
out-of-order log (sync merge, clock skew between devices) would throw the same error on *every*
screen. `insights/aggregate.ts` sorts first and is safe.

Not explained by the code: Joseph says "going back worked". A plain unmount removes the hashchange
listener, so a back gesture alone shouldn't recover; most likely iOS reloaded the standalone page.

Hand-off for the bug-fix pass: never schedule a card at a time before its `last_review` (clamp
`at` to `max(at, last_review)` in `schedule()` or in the forecast), sort/clamp in `replay`, and add
an error boundary around each route screen and each sheet with a "Something went wrong, go back"
fallback so one broken screen can never take the app down.

## 3. Problems found

Fixed in this branch (low risk):

1. **Global study's back link went to a random subject.** Start from Today, tap back, land on
   the subject of the card that happened to be showing. Now goes back to Today.
2. **Session complete "Done" always went to Subjects**, even when you started on Today. Now
   returns to where you started. Same for "All caught up".
3. **Import and Make-decks-with-AI were dead ends** with no back link; the only way out was the
   tab bar. Both now have a back link to whichever screen opened them.
4. **The note overlay could outlive its screen.** It lives in React state, not the URL, so a
   route change (Android back, a link) left it covering the wrong page. It now closes on any
   route change.

Not fixed (need a decision, see proposals):

5. **Settings is one very long page** with five unrelated jobs: account, look and feel, study
   pace with a live simulation, data import/export, about. Appearance alone is four groups.
   It's also the heaviest screen (it's where the crash lives).
6. **Study pace has two homes**: Settings → Study and the Study options sheet edit overlapping
   things (global presets vs per-course pace), and Settings → course row opens the sheet *on top
   of* Settings. Two ways in, two different shapes.
7. **Today and Subjects show the same list.** Today's "Subjects" section is the Subjects tab
   again, with "See all" going to an identical list plus an Import button.
8. **Insights hides inside the Calendar tab** behind a segmented switch. It's a separate
   destination with its own drill-down pages; nothing on the tab bar says it exists.
9. **Catch up is three different things**: a row on Today (only above a backlog threshold), a
   button on the subject page, and a button inside study. From study it pushes a new page whose
   back goes to the subject page, not back to study.
10. **Note links inside the overlay replace the note** (no stack), so "Back to study" from a
    second note skips the first one. Fine for now, worth knowing.
11. **Import has two entries** (Subjects header and Settings → Data), which is why it needs an
    origin-aware back at all.

## 4. Proposed map

```
Today       Study button · Catch up (when behind) · today's subjects with due cards only
Subjects    all subjects → subject page → lesson → study
              subject page: Study all · Catch up · Study options (sheet)
              header: Import (one home for importing)
Notes       courses → course → note  (card reference opens the same reader as a sheet)
Progress    Calendar | Insights  (renamed tab, same content)
Settings    short root list, each row pushes a page:
              Account
              Appearance        (theme, surface, reading & motion, gradients)
              Study pace        (presets, global limits, forecast; course rows open the sheet)
              Data              (export, demo data, AI deck guide)
              About             (how it works, welcome, version)
```

## Proposals (need Joseph's yes)

1. **Split Settings into a short list of sub-pages** (`#/settings/appearance`,
   `#/settings/study`, `#/settings/data`, `#/settings/about`), each with a back link to Settings.
   Root shows one row per area with a one-line summary ("Dark · Gradients on"). Shorter screens,
   and the forecast only runs when you open Study pace.
2. **Rename the Calendar tab to "Progress"** and keep the Calendar / Insights switch inside it.
   Same content, honest label.
3. **Make Today about today**: show only subjects with cards due, drop the duplicate full list
   and the "See all" button (Subjects tab already does that).
4. **One home for Import**: the Subjects header. Settings → Data keeps export and demo data,
   and links to Import instead of being a second entry with its own back path.
5. **Catch up from study returns to study** (or open it as a sheet over study) instead of
   pushing a page whose back goes to the subject.
6. **Put the note overlay in history** (push a `?note=` state) so the iOS/Android back gesture
   closes the note instead of leaving study, and links inside it stack.
7. **Move route parsing out of `main.tsx`** into one `routes.ts` that maps hash → screen, title,
   parent and tab. Back links, tab highlighting and screen transitions would then come from one
   table instead of being hand-written per page (the bugs above were all hand-written backs).
