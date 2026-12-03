# In-app AI: the optional power-up

Status: **design only**. No feature code, no UI. Written 3 December 2026 on `docs/ai-features`
(off `feat/simplify-onboarding` at 188fdc1).

Sources: every fact about models, limits, terms, OAuth and key storage comes from the research
brief dated 3 December 2026 (kept outside the repo; its source list links the official pages). Anything that
brief does not support is marked **unverified**. Free-tier Gemini request limits are **third-party
readings, not a contract**: Google no longer publishes them, says "actual capacity may vary", and
they can differ by account. This document never treats them as constants.

Related: [`simplify-audit.md`](simplify-audit.md) (onboarding redesign, "Import with your AI"),
[`ai-import-prompt.md`](ai-import-prompt.md) (the external deck-writing prompt),
[`sync-model.md`](sync-model.md) (what Firebase syncs today).

---

## The idea in one paragraph

Flipwise is a flashcard app first. It already works with no AI at all, and making decks already
happens **outside** the app: the student pastes our prompt into ChatGPT, Claude or Gemini, sends
their slides, and pastes the `FLIPWISE CARDS v1` block back. That stays. What we add is a small,
optional **power-up** that uses a cheap model for three things a strong external chat can't do
well because it can't see your deck or your schedule: **short multiple-choice quizzes**, a
**"Test me" page** that checks answers written in your own words, and **chat with your cards and
notes**. The student brings the AI (their own Google AI Studio key, or later an OpenRouter
account). Flipwise never holds a shared key and never pays for anyone's quota. If the student
never turns it on, nothing is missing from studying.

Three design rules follow from that and run through every section:

1. **Core study never waits on AI.** No feature that exists today moves behind the power-up.
2. **The cheap model does small, bounded jobs.** Deck generation is big, open-ended and quality
   sensitive; it stays with the strongest model the student already uses outside Flipwise.
3. **Say what leaves the device, every time it matters.** Lecture notes are personal; free-tier
   AI services have weaker data terms than paid ones.

---

## 1. No-key experience

### What works perfectly with no key

Everything that exists today, unchanged:

- **Studying**: Today, due cards, FSRS scheduling, ratings, catch-up, per-course pace and exam
  dates.
- **Getting cards in**: "Import with your AI" (the external prompt, paste or `.txt`, preview,
  confirm), Anki `.apkg` import, the AI & Robotics starter set.
- **Notes**: the bundled notes reader and card → source links.
- **Progress**: calendar, streaks, insights, forecast.
- **Sync**: Google sign-in and Firebase sync, which is separate from AI and needs no AI key.

We can also make part of the new features **work without a key**, so the locked state is a
"more" and not a "nothing":

| Feature | No key (local, free, offline) | With power-up |
|---|---|---|
| Quick quiz | MCQ built from the deck itself: the right answer is the card's back, the three wrong options are backs of *other cards in the same lecture* (similar length, same tags where possible). Works well for definitions and terms; weak for formulas and long answers. | The model writes a real question stem and **plausible** distractors (common misconceptions), in one structured-output request per quiz. |
| Test me | Type your answer, then see the card's answer and grade yourself (the honest Flipwise way). | The model compares your words to the card's answer and says what was right, what was missing, and suggests a rating. |
| Search / chat | Keyword search over cards and notes. | Chat that answers **from your cards and notes**, with links to the cards it used. Later: semantic search via embeddings (section 8). |

The no-key quiz and Test me are worth building even if the power-up never ships: they're new ways
to practise that cost nothing and send nothing anywhere.

### How locked power-up features look

- They appear **only where they'd naturally live** (a "Quiz me" button on a lecture, an "Ask"
  field on a course), never as a gate in front of Study.
- They are visible, with a small spark badge, and **usable in their no-key form** where one exists
  (above). The AI-only part shows a one-line, kind note and a link, not a modal and not a paywall.
- No nagging: the note shows at most on the first visit to each feature, then collapses to the
  badge. No red, no "Upgrade", no counters of what you're "missing".

Proposed copy for the inline note:

> **Smarter quizzes are a power-up.** Quizzes already work from your own cards. With an AI key,
> Flipwise can also write trickier wrong answers. [Learn about the power-up]

> **Ask your cards anything.** This needs the optional AI power-up. Your study doesn't. [Set it up · 2 min]

For "Test me":

> Write your answer, then compare it with the card. Turn on the AI power-up if you'd like
> feedback on what you wrote.

---

## 2. Power-up setup flow

The setup lives at **Settings → AI power-up** (`#/settings/ai`, matching the audit's route plan).
Every locked feature's "Set it up" link opens the same page.

### 2.1 What makes this hard, honestly

From the research:

- There is **no official "Sign in with Google" flow that hands a Gemini key to a third-party
  app**. The student has to copy a key from AI Studio and paste it. We can only make that as
  short and clear as possible.
- The official starting point is **https://aistudio.google.com/apikey**. New users get a project
  and a key created automatically and can copy it from that page. A first-time personal Gmail
  user with a Google session is looking at roughly **3–6 clicks** after the page loads (inferred
  from the official UI description; **unverified as a stopwatch figure**).
- **School and Workspace accounts** may be blocked by an administrator from creating projects or
  keys. A personal Google account is the usual workaround.
- The Gemini API is for people **18 or older**, and API clients must not be directed at, or
  likely accessed by, people under 18.
- Users with existing Google Cloud projects may need to **import a project**, and imported
  projects may need **verification** before they can use the free tier.
- In the EEA there is a **terms question** we haven't resolved (section 4). The setup flow must
  leave room for whatever answer we choose (for example a "paid key" confirmation).

### 2.2 The BYOK flow, screen by screen

Design goal: **one screen in Flipwise, one tab in AI Studio, one paste.** The student should never
need to read Google's docs.

**Screen A: "AI power-up" (Settings)**, when off

> ### AI power-up
> Optional. Flipwise works fully without it.
>
> With your own free Google AI key, Flipwise can:
> - write multiple-choice quizzes from your cards
> - give feedback on answers you write in Test me
> - answer questions using your cards and notes
>
> Making decks stays the same: use "Import with your AI" with the AI you already use.
>
> **[ Set up with Google AI Studio ]**
> Connect OpenRouter instead (if offered, see section 3)
>
> <small>Your key stays on this device. What you ask is sent to Google. [What gets sent?]</small>

**Screen B: "Before you start"** (one sheet, three short checks; nothing to read twice)

> ### Before you start
> - **You need to be 18 or older.** Google's AI terms require it.
> - **Use a personal Google account.** School and work accounts often can't create AI keys.
> - **It's free to start.** Google's free tier has daily limits. On the free tier Google may use
>   what you send to improve its products, so don't paste anything private. (EEA copy: see 4.4.)
>
> ☐ I'm 18 or older
>
> **[ Open Google AI Studio ↗ ]**

The button opens `https://aistudio.google.com/apikey` in a new tab (on an installed iOS PWA this
opens Safari; Flipwise stays where it was). The sheet switches to Screen C at the same moment, so
when the student comes back the paste field is already waiting.

**Screen C: "Paste your key"** (shown while they're in the other tab)

> ### In AI Studio
> 1. Sign in with your personal Google account and accept the terms if asked.
> 2. If you see a key, tap **Copy**. If not, tap **Create API key**, then **Copy**.
> 3. Come back here and paste it.
>
> [ Paste your key here ················ ] **[ Paste ]**
>
> <small>Stuck on "permission denied" or a blank page? You're probably on a school or work
> account. Switch to a personal Google account in AI Studio and try again.</small>

Details that make this easy:

- **A "Paste" button** that reads the clipboard (with the browser's permission prompt), plus a
  normal text field as fallback. Trim whitespace and stray quotes. Mask the key after paste
  (show the last 4 characters).
- **Check automatically on paste**; no "Save" button to find.
- If the student returns with an empty clipboard, show the steps again with "Open AI Studio again".
- Don't validate the key's *format* strictly: new AI Studio keys have been "authorization keys"
  since 28 May 2026, and the exact prefix is **unverified**. Let the server decide.

**The "is this key valid?" check.** It must not spend the student's scarce daily generate quota.
Proposal: call the Gemini API's **model list endpoint** with the key in the `x-goog-api-key`
header (never `?key=` in the URL, where it ends up in logs and history). That answers three
questions at once: the key works, CORS works from this browser, and **which of our model IDs this
key can see** (so we know whether `gemini-4-hydrogen` is available). Whether a list call counts
against any daily limit is **unverified**; the quota names reported by third parties are
`GenerateRequests…`, which suggests it doesn't. Fallback if listing fails for non-auth reasons:
one tiny `generateContent` on `gemini-3.5-flash-lite` (costs one request from its larger budget).

Result states:

| Result | What the student sees |
|---|---|
| Works | ✓ **Connected.** Hydrogen for chat, Flash-Lite for quizzes. You can change this any time. **[ Done ]** |
| 400/401/403 bad key | That key didn't work. Copy it again from AI Studio. Make sure you copied the whole key. |
| 403 with a project/permission message | Your account can't use this key yet. School or work accounts are often blocked. Try a personal account. If you imported an older Google Cloud project, it may need verification in AI Studio. |
| Region error | Google's AI isn't available where you are right now. |
| Network / CORS failure | We couldn't reach Google from this browser. Check your connection and try again. |
| 429 already | The key works, but today's free limit is already used up. It resets at 09:00 (your time). |

**Screen D: "Connected"** shows the per-feature model picker with defaults already chosen
(section 6), today's usage (section 7), and two links: "What gets sent?" and "Remove key".

Click count, best case for a first-time personal Gmail user: Flipwise (Set up → tick 18+ → Open
AI Studio) + AI Studio (accept terms → Copy) + Flipwise (Paste) ≈ **6 taps** and zero typing.

### 2.3 Optional key hardening (advanced, collapsed by default)

Google recommends restricting keys by HTTP referrer and to the Gemini API only. For a BYOK PWA
that means restricting to the Flipwise origin. It's real protection (a leaked key won't work from
other sites; referrers can be faked outside a browser, so it's not total) but it adds Cloud
console steps most students won't manage. Put it in an "Advanced: lock your key to Flipwise"
disclosure with exact steps, not in the main flow. The exact console clicks for the new
authorization keys are **unverified** in the research and need a walkthrough before we write them.

### 2.4 OpenRouter connect path (second option, see section 3 for when)

OpenRouter has the only well-documented **"connect your account, no copy-paste"** flow: OAuth
with PKCE.

1. Flipwise creates a random `code_verifier`, keeps it in `sessionStorage` (the official example),
   and derives `code_challenge` = base64url(SHA-256(verifier)).
2. The student taps **Connect OpenRouter** and goes to
   `https://openrouter.ai/auth?callback_url=<flipwise URL>&code_challenge=…&code_challenge_method=S256`,
   with an optional prefilled key `limit` and `expiration` (`1-day` is one of the allowed values).
3. They log in to OpenRouter and approve. OpenRouter redirects back with a one-use `code` that
   expires in 10 minutes.
4. Flipwise posts `{ code, code_verifier, code_challenge_method: "S256" }` to
   `https://openrouter.ai/api/v1/auth/keys` and receives the key.

Proposed copy:

> ### Connect OpenRouter
> OpenRouter gives you free AI models without copying a key. The free limit is small:
> **50 requests a day across all free models**, or 1,000 if you've bought at least $10 of
> OpenRouter credit.
>
> **[ Connect OpenRouter ↗ ]**
>
> <small>Flipwise keeps the connection only while the app is open. You'll reconnect with one tap
> next time.</small>

That last line is the storage rule in section 9: OpenRouter says the key must **not** be stored in
`localStorage`, `sessionStorage`, IndexedDB or JS-readable cookies.

---

## 3. BYOK (Gemini) vs OpenRouter

### 3.1 The comparison

| | Gemini BYOK (AI Studio key) | OpenRouter (OAuth PKCE) |
|---|---|---|
| **Getting connected** | Copy-paste a key. About 6 taps; school accounts often blocked; 18+. | One-tap connect, no paste. Needs an OpenRouter account. |
| **Daily free capacity** | Not published. Third-party readings: ~20 requests/day each for `gemini-4-hydrogen` and `gemini-3.8-flash` (Hydrogen evidence is thin), ~500/day for `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite`. **Unofficial, may vary by account.** Quota is per project, per model. | **Official**: 50 requests/day **total** across all `:free` models; 1,000/day once the account has bought ≥ $10 of credit (5.5% fee, $0.80 minimum). Failed attempts count. |
| **Reset** | Midnight Pacific (09:00 Vienna in winter, 08:00 while the US is on PDT) | Midnight UTC |
| **Reading usage** | No official API for the live table. Count locally; a 429 body may say which quota was hit (unofficial). | Official: `GET /api/v1/key` → `free_model_daily_requests { limit, remaining, used }`, and `X-RateLimit-*` headers on 429. |
| **Model quality for our jobs** | Known models with official structured output, thinking levels, PDF input. | Free models' quality for quizzes and tutoring is **unverified**; OpenRouter itself says free models are "usually not suitable for production". Gemma 4 is the known quantity. |
| **Key storage rule** | Google: never expose keys client-side in production; recommends a backend proxy or Firebase AI Logic. A BYOK browser key contradicts that blanket rule (section 9). | OpenRouter: store encrypted server-side or in an OS keychain; **never** in browser storage. |
| **Data use (free)** | Free-tier content may be used to improve Google products, with human review. EEA/CH/UK users are told paid data terms apply even to unpaid quota (section 4). | Depends on the model's provider. One free model (`liquid/lfm-3-1.7b:free`) says prompts may be retained for training. Per-model terms beyond that are **unverified**. |
| **EEA terms** | Sharp, unresolved clause (section 4). | Google's Gemini API clause doesn't apply directly; OpenRouter's own terms for an EEA consumer app are **unverified** (not covered by the research). |
| **Browser calls (CORS)** | Works for `generateContent` (third-party survey, 26 Oct 2026). | Works with `Authorization: Bearer` (same survey). Model list is public. |

### 3.2 What OpenRouter's free tier could actually enable

50 requests a day, shared by every feature, with failures counted. In practice:

- **Quizzes: yes, if batched.** One request = one 5-question quiz. 10 quizzes a day is 10 requests.
- **Test me: yes, if graded in one batch** at the end of a round (one request grades 10 answers),
  not one request per answer.
- **Chat: barely.** Each turn is a request. A 15-turn conversation eats a third of the day.
- **Embeddings: no.** The research found OpenRouter's embedding models listed at $0 but without a
  `:free` suffix, so they may need a funded account; we shouldn't plan on them.

Model choice on OpenRouter: pin `google/gemma-4-31b-it:free` (or `gemma-4-26b-a4b-it:free`) rather
than the `openrouter/free` auto-router, so quality and output format don't change between calls.
Whether these free routes honour strict JSON-schema structured output is **unverified**; the quiz
parser must validate and retry once. Exclude `liquid/lfm-3-1.7b:free` (training retention) and
`scaledown/toolcall:free` (returns only tool calls).

### 3.3 The key-storage problem, and Firebase

A client-only PWA has no OS keychain. Firebase is already in the stack, so it's tempting to say
"store the key in Firestore". Be honest about what that buys:

- **Storing the raw key in Firestore** protects nothing. The same browser code that reads it back
  is the code an attacker would exploit, and now the key also sits in a cloud database, readable
  by anyone with access to that Firebase project. **Don't.**
- **Storing a passphrase-encrypted key in Firestore** (Web Crypto, passphrase never leaves the
  device) is fine for *sync convenience*: the key follows the student to their other devices.
  But it is still decrypted and used in the browser, so it's not what OpenRouter means by
  "encrypted server-side".
- **A real sealed store** means a server that holds the key and makes the AI call itself, so
  browser code never sees it. With Firebase that's a Cloud Function proxy. That puts **Joseph in
  the request path for every student**: hosting cost, uptime, abuse handling, and handling
  students' notes on his infrastructure. Whether Cloud Functions are available on the current
  Spark plan is **unverified** in the research (our sync design deliberately stays inside Spark).
  It is also not "free AI": the student still brings the key and quota.
- **Firebase AI Logic** removes the paste step entirely, but usage runs on **Joseph's** project:
  one shared free quota for every user, or his bill on Blaze, plus App Check. The research is
  explicit that this is not a way to offer free AI without taking on the cost, and the EEA
  paid-services clause still applies.

**There is no keyless in-app AI on iPhone.** Chrome's on-device Gemini Nano (Prompt API) doesn't
run on iOS or Android Chrome. In-browser models via WebGPU on iOS 26 Safari are small and
reportedly crash tabs above a ~1.5–2 GB memory budget (unofficial). A Flipwise-hosted proxy with a
shared key isn't free either: it's Joseph's bill and Joseph's abuse problem. So the options are
"student brings an AI" or "no AI", and the no-AI version must be good (section 1).

### 3.4 Recommendation

**Gemini BYOK is the primary path. OpenRouter is a later, secondary option, kept in memory only.**

Why Gemini first:

1. **Headroom where it matters.** If the third-party readings are anywhere near right, Flash-Lite
   on a personal key gives a student hundreds of quiz requests a day; OpenRouter gives 50 for
   *everything*. Quizzes and Test me are the features students will use daily, and they're the
   ones that need volume.
2. **Known models with the capabilities we need**: structured output for MCQ, thinking levels to
   keep cheap calls cheap, PDF input, and a matching embedding model on the same key.
3. **One key does all of it**, including embeddings (section 8), which OpenRouter's free tier
   doesn't offer.

Why OpenRouter is second and not dropped:

- It's the **only no-paste connect** found, and it's a fallback for students whose Google account
  can't make a key (school accounts) or who don't want to give Google their notes on the free tier.
- It's **not** subject to the Gemini API's EEA clause directly, which may matter (section 4), though
  its own terms for our case are unverified.
- Its storage rule is satisfiable by **not storing**: keep the key in memory only, request a short
  `expiration` (`1-day`) at connect time, and reconnect with one tap on the next launch (the user
  is usually still logged in to OpenRouter). That's a real UX cost on iOS, where the PWA is
  frequently reloaded, which is why it's second.

What would flip this: if the EEA answer (section 4) rules out free Gemini keys for EEA students and
we don't want to require paid keys, OpenRouter (or a paid-key-only Gemini path) becomes the only
option for Joseph's own main audience.

---

## 4. EEA terms risk

> **Legal uncertainty, not advice.** Nothing here is a legal conclusion. Joseph should decide with
> qualified advice if needed.

### 4.1 The facts

- Joseph is in **Austria**; Flipwise is a **public PWA**; many users will be in the EEA. Austria
  and the other EEA states, the UK and Switzerland are on Google's list of available regions.
- Google's Gemini API Additional Terms (effective 23 March 2026) say:
  - "**You may use only Paid Services when making API Clients available to users in the European
    Economic Area, Switzerland, or the United Kingdom.**"
  - Paid Service, for the API, means access "through a Cloud Project associated with an active
    billing account."
  - For users in the EEA/CH/UK, the **paid data-use terms apply to all Services**, including
    unpaid quota.
  - The API is "for developers building … for professional or business purposes, **not for
    consumer use**."
  - Users must be **18+**; API clients must not be directed at, or likely accessed by, under-18s.
- Whether a BYOK, client-only app (the student's own key, calls straight from their device to
  Google) counts as Flipwise "making API Clients available to users" is **unclear**. A developer
  asked exactly this on Google's forum; a Google staff reply on 23 November 2026 declined to give
  legal guidance and pointed back to the terms.

### 4.2 Why it's not obviously fine

A plain reading of the clause doesn't carve out BYOK. Flipwise would be the "API client", offered
publicly, to EEA users, used with free (unpaid) quota. The "not for consumer use" line and the
under-18 line also sit awkwardly with a student study app, regardless of who holds the key.

### 4.3 Why it's not obviously forbidden

In BYOK, each student creates their own project, accepts Google's terms themselves as the
developer of record for that key, and calls Google from their own device. One could read that as
the student being the API customer and Flipwise being a tool, like a code editor plug-in. Google
hasn't confirmed or rejected that reading.

### 4.4 Mitigation options (not a recommendation)

| Option | What it means | Cost to students | Cost to Joseph |
|---|---|---|---|
| **A. Paid-key-only in the EEA/CH/UK** | Setup asks EEA users to confirm the key's project has active billing ("Paid Services"). Paid usage is not free per request (Flash-Lite input from $0.25–$0.30 per 1M tokens), but quizzes are small. Flipwise can't verify billing status (**unverified** whether any API reveals it), so it's self-attested. | A billing account with a card; small charges. Many students won't. | Low engineering; residual risk if self-attestation is not enough. |
| **B. Geo gate** | Offer Gemini BYOK only outside the EEA/CH/UK. Detection by browser locale/time zone is easy and imprecise; IP geo needs a service. | EEA students (most of Joseph's) get no Gemini power-up. | Low engineering; awkward for an Austrian product. |
| **C. Age gate** | 18+ confirmation in setup (planned anyway). Addresses only the age clause. | One checkbox. | Trivial; doesn't settle "likely accessed by" under-18s. |
| **D. OpenRouter for EEA** | EEA students connect OpenRouter instead. Avoids the Gemini clause; OpenRouter's own terms for this case are **unverified**. Gemma via OpenRouter is still a Google model under someone else's hosting terms (**unverified** how that interacts). | 50/day cap; reconnect per session. | Medium engineering. |
| **E. Delay launch** | Ship the no-key features (section 1) now; hold the power-up until clarified. | They wait. | None. |
| **F. Seek counsel / ask Google directly** | Get a written opinion, or ask via an official channel rather than the forum. | None. | Time, possibly money. |
| **G. On-device only where possible** | Chrome's Prompt API (desktop only) needs no key and sends nothing after download. Its own terms aren't in the research (**unverified**). | Desktop Chrome users only; no iPhone. | Medium; quality **unverified**. |

These can combine (e.g. C everywhere + A in the EEA, or E now and F in parallel).

EEA copy, if option A is chosen, replaces the free-tier bullet on Screen B:

> **In the EU, UK and Switzerland, use a key with billing turned on.** Google's terms ask apps
> like Flipwise to use paid AI access for users here. Paid use costs a little per request and
> Google doesn't use it to improve its products.
> ☐ My key's Google Cloud project has billing turned on

---

## 5. Features per tier

### 5.1 Model facts we design around

All four Gemini models below are on the free tier and officially support **structured outputs**
(JSON schema), function calling, thinking and **PDF input**. Context windows are ~1M tokens;
max output 65,536 tokens.

| Model ID | Role | Thinking levels (official) | Paid price in/out per 1M (official) | Unofficial free RPM / RPD |
|---|---|---|---|---|
| `gemini-4-hydrogen` | Google's "start here" general model (GA 12 Nov 2026) | `low`, `medium`, `high` (default), `xhigh` | $1.50 / $7.50 | ~5 / ~20 (**one source only; others say "varies by account"**) |
| `gemini-3.8-flash` | Previous-gen Flash, mid option | `minimal` **not supported** (errors) | $0.75 / $3.75 until 31 Dec 2026, then $1.50 / $7.50 | ~5 / ~20 |
| `gemini-3.5-flash-lite` | Google's high-volume / low-cost pick | `minimal` (default), `low`, `medium`, `high` | $0.30 / $2.50 | ~15 (one source says 10) / ~500 |
| `gemini-3.1-flash-lite` | Older Lite, same unofficial budget | (not stated in research) | $0.25 / $1.50 (text) | ~15 or 10 / ~500 |
| `gemini-embedding-2` | Embeddings (section 8) | n/a | $0.20 per 1M text tokens | ~100 / ~1,000 (single source) |

Not usable on the free tier: `gemini-4-carbon`, `gemini-4-neon`, `gemini-omni-1.2-flash`,
`genie-4`. Grounding with Google Search: not on the free API tier. There is **no** "3.9 Flash" or
"3.9 Flash-Lite"; we don't ship such a label.

### 5.2 The features

**Quick quiz (MCQ)**: "Quiz me on this lecture"

- *What*: 5 questions, 4 options each, from the cards of one lecture (or the student's weak
  cards). Graded instantly on the device.
- *How*: **one request per quiz**, structured output with a schema (`stem`, `options[4]`,
  `correctIndex`, `sourceCardId`, short `why`). The app checks the JSON, drops malformed items,
  and never shows an item whose `sourceCardId` isn't in the deck. Only the selected cards' text is
  sent.
- *Model*: `gemini-3.5-flash-lite`, thinking `minimal` or `low`. MCQ from given cards is a
  bounded rewrite job; it's where the ~500/day budget pays off.
- *FSRS*: quiz answers **don't** count as reviews (they'd distort scheduling; an MCQ is
  recognition, not recall). A missed quiz item offers "Study this card now".

**Test me**: free-recall check

- *What*: the student sees a prompt (the card front, or a reworded version), types an answer in
  their own words, and gets feedback: correct / partly / missed, what was missing, and a
  **suggested** rating (Again/Hard/Good). The student confirms the rating, so FSRS still gets an
  honest human signal.
- *How*: answers collected through a round of ~10 cards, then **graded in one request** (batch).
  Per-answer grading is offered as a setting for students with headroom.
- *Model*: default `gemini-3.5-flash-lite` with thinking `low`. Students who want stricter
  grading can pick Hydrogen in Settings and accept fewer rounds per day.

**Chat with your cards and notes**

- *What*: "Explain the difference between X and Y", "Why is this card's answer true?", "Give me
  an example". Answers come **from the student's cards and notes**, with links to the cards used.
  If the material doesn't cover it, the model says so and may add general context, labelled as
  such.
- *What "notes" means today*: card fields (front, back, extra) plus the bundled notes reader for
  AI&R students. Flipwise doesn't store lecture PDFs (deck generation is external). A later option:
  attach a PDF to *one* chat session (the models support PDF input), sent to Google for that turn,
  never stored.
- *How*: retrieve the most relevant cards/note chunks locally (keyword search first, embeddings
  later, section 8), send only those plus the question. Cap context to a few thousand tokens.
- *Model*: `gemini-4-hydrogen` with thinking `low` or `medium` (not the default `high`; we don't
  need deep reasoning for "explain this card" and lower thinking keeps replies fast). This is the
  scarce budget (~20/day if the readings hold), and chat is where quality is most visible.
- Cards from chat: a "Make a card from this" action adds a draft card to the lecture. That's a
  single card, not deck generation.

**Not in the power-up, by design**: generating decks from slides. The external import prompt
asks the strongest model the student has to read whole lectures, follow 40 lines of quality
rules, and produce dozens of cards. A Flash-Lite model on a 500/day budget is the wrong tool, and
pulling it in-app would make the import path worse, not better.

### 5.3 OpenRouter tier (if offered)

| Feature | On OpenRouter `:free` | Model |
|---|---|---|
| Quick quiz | Yes, batched (1 request per quiz) | `google/gemma-4-31b-it:free` |
| Test me | Yes, batch grading only | same |
| Chat | Limited; show the shared counter prominently | same |
| Embeddings / semantic search | No | n/a |

Quality of Gemma 4 vs Flash-Lite for these jobs is **unverified**. Before shipping, run a small
in-house eval (e.g. 50 cards across 3 subjects; judge MCQ validity and grading agreement by hand).

---

## 6. Settings: per-feature model picker

### 6.1 Shape

Under **Settings → AI power-up**, once connected:

```
AI power-up                                   On ●
Google AI Studio key  ••••3fQk               Change · Remove

Models
  Chat with cards        Gemini 4 Hydrogen        ›
  Quizzes                Gemini 3.5 Flash-Lite    ›
  Test me                Gemini 3.5 Flash-Lite    ›
  Search (embeddings)    Gemini Embedding 2   Off ›

Today (resets 09:00)
  Chat        6 of ~20
  Quizzes    14 of ~500
  ...

[What gets sent?]   [Use smaller models when I run out ✓]
```

The **On** switch is the power-up toggle the brief asks for: off keeps the key but hides AI
actions and makes no calls.

### 6.2 Defaults

| Feature | Default | Fallback chain (on 429 or unavailable) |
|---|---|---|
| Chat | `gemini-4-hydrogen` if the key's model list includes it | → `gemini-3.8-flash` → `gemini-3.5-flash-lite` |
| Quizzes | `gemini-3.5-flash-lite` | → `gemini-3.1-flash-lite` |
| Test me | `gemini-3.5-flash-lite` | → `gemini-3.1-flash-lite` |
| Embeddings | `gemini-embedding-2` at 768 dimensions, **off** until the student turns on semantic search | none (fall back to keyword search) |

Each picker lists only models the key can see, and only free-tier-capable ones (Carbon, Neon,
Omni, Genie are hidden). The choice syncs with the existing settings record; the key does not.

### 6.3 The tradeoff, in plain words (picker sheet copy)

> **Bigger models think better but you get fewer uses a day.**
> Hydrogen is Google's strongest free model. It's best for explaining things, but Google gives
> free keys only a small daily allowance, around 20 messages by most reports.
> Flash-Lite is lighter and faster. It's great for quizzes, and free keys get far more of it,
> around 500 a day by most reports.
> Google doesn't publish exact free limits, and they can change. Your real limits are in
> Google AI Studio.

---

## 7. Usage accounting and limit UX

### 7.1 What we can know

- **Gemini**: there's no official API that returns the live free-tier table for a project. The
  source of truth is AI Studio's UI. What the app can know: how many requests **it** made, per
  model, since the last reset; and, when a 429 arrives, its body may include a `QuotaFailure`
  with the quota name and value (third-party observation, not documented).
- **OpenRouter**: official. `GET /api/v1/key` returns `used / limit / remaining` for free models.

### 7.2 Local counters

- Count per **model**, per **reset window**, on the device (IndexedDB, alongside other local
  data). Count successful calls and 429s separately.
- **Gemini window**: midnight in `America/Los_Angeles`, computed with the time-zone database, not
  a fixed offset. For Vienna that's 09:00 in winter and 08:00 while the US is on daylight time
  (and for a couple of weeks in spring and autumn when US and EU clocks change on different dates,
  it differs again; the time-zone database handles it).
- **OpenRouter window**: midnight UTC (01:00 Vienna winter, 02:00 summer).
- **Expected caps** come from a small table in the app labelled "estimates", seeded with the
  unofficial numbers, and **overwritten per user** when a 429 body reports a value. The
  student can also type their real limit from AI Studio ("Set my limit").

### 7.3 Be honest that counters drift

The counter can be wrong, and the UI should say so once, plainly:

- Limits are **per Google Cloud project, not per key**. If the student uses the same project in
  another app or in AI Studio itself, Google counts that too; Flipwise can't see it.
- Two devices with the same key each count only their own calls (we don't sync counters in v1).
- The numbers are third-party readings and "actual capacity may vary".

So the UI shows **"used here today"** confidently and **"about N left"** softly ("about", "~").
The real stop signal is a 429.

### 7.4 What the student sees

- **Normal**: nothing. Usage lives in Settings, not on study screens.
- **Near the estimate (≥ 80%)**: a quiet line under the AI action: "About 4 chat messages left
  today. Resets at 09:00."
- **429 on a feature with a fallback** (and fallback on): retry once on the next model in the
  chain and show a small chip on the answer: "Answered with Flash-Lite. Hydrogen's free limit is
  used up until 09:00." No error dialog.
- **429 with RPM, not RPD** (per-minute; the body or a burst pattern tells us): wait and retry
  silently with backoff once; if it fails, "Too many requests at once. Try again in a minute."
- **Out for the day on everything**:

  > **You've used today's free AI.**
  > It comes back at 09:00. Everything else in Flipwise works as usual, and quizzes still work
  > from your own cards.
  > [ Practise without AI ] [ See usage ]

- **OpenRouter**: same patterns, using the official counter, and one extra line the first time:
  "Free OpenRouter models share 50 requests a day. Failed requests count too."

Never retry in a loop on 429s (on OpenRouter, failures count against the cap).

---

## 8. Embeddings

### 8.1 What they'd do for Flipwise

With `gemini-embedding-2` each card (and note chunk) becomes a vector; similar meaning → nearby
vectors. That enables:

1. **Retrieval for chat** (the main reason). Embed the question, take the nearest 8–15 cards or
   chunks, send only those. We never send the whole vault per turn. That keeps prompts small
   (input tokens per minute are limited too), keeps answers anchored to the student's material,
   and sends less of their notes to Google.
2. **Semantic search**: "how does a neuron fire" finds "action potential". Works with no chat
   model at all, so it's useful even for students who never use chat.
3. **Duplicate warnings at import**: "You already have a card about this" when a pasted card is
   very close to an existing one.
4. **Quiz targeting**: pick cards near a weak topic or a "test me on X" prompt.
5. **Grouping** messy imports by topic (official clustering task prefix).

### 8.2 Facts we design around

- Official: input up to **8,192 tokens**; output 128–3,072 dimensions, recommended **768**, 1,536 or
  3,072; Embedding 2 normalises truncated sizes itself. Free of charge on the free tier.
- Official task prefixes: documents as `title: {title} | text: {content}`, queries as
  `task: search result | query: {content}`.
- Unofficial: ~100 requests/min, ~1,000/day, with an extra per-user quota dimension (single
  source). Free-tier embedding content **is** used to improve Google products.

### 8.3 What to embed

- **Cards**: one vector per card: `title: <course> › <lecture> | text: <front> — <back> <extra>`.
  Re-embed only when the card text changes (store a hash).
- **Notes**: bundled notes split into ~300–500-token chunks on heading boundaries, one vector per
  chunk. Only for students who have them.
- **Not** embedded: review history, settings, anything outside card/note text.

Budget: at ~1,000 requests/day, a 2,000-card vault indexes over two days if each request carries
one text. Whether one request can carry several texts is **unverified** in the research; if it
can, it's minutes. So indexing is **incremental and resumable**: per course, newest lectures
first, paused on 429, resumed after reset. Show progress: "Search index: 1,240 of 2,000 cards".

### 8.4 Where vectors live

**Local IndexedDB only.** 768 floats × 4 bytes ≈ 3 KB per card; 2,000 cards ≈ 6 MB, fine on a
phone. (Quantising to int8 cuts that to ~1.5 MB if ever needed.) Brute-force cosine similarity
over a few thousand vectors is fast in plain JS; no vector database needed.

Not synced in v1: vectors are rebuildable from the cards, Firestore documents are capped at 1 MiB,
and the sync design stays inside Spark's free limits. A second device re-indexes on its own.

We **don't** use Google's managed File Search: it stores the student's material on Google's side
in their project (1 GB free-tier store), whereas the local index keeps everything on the device
and only sends retrieved snippets at chat time.

### 8.5 Privacy

Embedding means sending **every embedded card's text to Google once** (and again when it
changes). That's more data leaving the device than chat retrieval alone. So:

- Semantic search is **off by default**, with its own switch and its own sentence: "To build the
  search index, Flipwise sends the text of your cards to Google once. On free keys, Google may
  use it to improve its products."
- Until it's on, chat retrieval uses **local keyword search** (works fine for most questions that
  reuse the card's words).
- "Delete search index" removes vectors locally (Google's copy, under free-tier terms, is outside
  our control; say so).

---

## 9. Privacy and key storage

### 9.1 What goes where

| Data | Stays on device | Sent to Google (Gemini BYOK) | Sent to OpenRouter |
|---|---|---|---|
| Cards, notes, review history | ✓ always (and Firebase if signed in, as today) | Only the cards/chunks used for a quiz, a Test me round, a chat turn, or indexing | Same, minus indexing |
| Student's typed answers (Test me) | ✓ | ✓ for grading | ✓ for grading |
| Chat messages | ✓ (local history, deletable) | ✓ | ✓ |
| API key | ✓ | ✓ as a header on each call | ✓ as a header |
| Usage counters, model choices | ✓ (model choices sync with settings) | ✗ | ✗ |
| Anything to Joseph / Flipwise servers | ✗ (no AI proxy, no analytics of prompts) | | |

**Data use**, from the official pricing and terms pages:

- **Free Gemini tier**: Google may use prompts and responses to improve its products, and human
  reviewers may read them after detaching them from the account. Google says not to send
  sensitive or personal information.
- **Paid Gemini tier**: not used to improve products; processed under the Data Processing
  Addendum.
- **EEA/CH/UK users**: Google's terms say the paid data-use terms apply to all services,
  including unpaid quota. (This is better for students in the EEA, but sits next to the
  unresolved paid-services clause in section 4.)
- **OpenRouter**: depends on the underlying provider; at least one free model says it retains data
  for training. Not fully covered by the research.

The "What gets sent?" sheet says this in four lines, region-aware:

> **What gets sent?**
> Only what each feature needs: the cards in a quiz, your answers in Test me, your chat message
> and the few cards it matches. Flipwise itself never sees it.
> It goes straight from this device to Google, using your key.
> On a free key outside the EU, Google may use it to improve its products, so keep private
> details out of your cards and questions. *(EU/UK/CH variant: Google's terms say it won't use
> it to improve products here.)*

### 9.2 Key storage options

| Option | Protects against | Doesn't protect against | UX |
|---|---|---|---|
| **Memory only** | Anything at rest | XSS while the app is open | Re-paste every launch. Unacceptable for Gemini; fine for OpenRouter (one-tap reconnect). |
| **IndexedDB, plain** | Nothing beyond the browser's origin isolation | Any script on the origin (XSS, malicious dependency), anyone with the unlocked device | Paste once per device. |
| **IndexedDB, passphrase-encrypted** (Web Crypto) | Disk/backup extraction, casual device access | XSS while unlocked; weak passphrases | Passphrase on each launch, or per session. Most students won't want it. |
| **Firestore, passphrase-encrypted** | Same as above, plus follows the student to their other devices | Same; and a cloud copy exists | Paste once, unlock elsewhere with the passphrase. |
| **Firestore, raw** | Nothing | Everything above, plus anyone with Firebase project access | **Don't.** |
| **Server proxy (Cloud Function) holds key** | Browser-side theft | Joseph's infra becomes the trust point | Smooth for students; cost, uptime and data-handling burden on Joseph. |

**Proposal for Gemini v1**: plain IndexedDB on this device, **with the student's informed choice**
("Remember this key on this device" on by default; off = memory only), plus:

- Recommend the referrer restriction (section 2.3) in the advanced disclosure.
- A strict Content Security Policy and a short dependency list on pages that touch the key
  (it's an XSS defence for everything, not just the key). Whether GitHub Pages lets us set CSP
  headers is **unverified**; a `<meta>` CSP is the usual fallback.
- **Never log the key**: no `console` output, no error reports containing request headers, no key
  in URLs (`x-goog-api-key` header, not `?key=`), masked in the UI after paste.
- **Never sync the raw key.** It stays out of the settings record and out of Firestore. Passphrase-
  encrypted sync is a possible later addition if students ask for it.
- "Remove key" deletes it locally and tells the student how to delete it in AI Studio too.

We should state openly that this is the classic BYOK pattern and that Google's own guidance says
not to put keys in client-side code in production. The mitigation is that each key is the
student's own, scoped by them, used only with their consent, never shipped in the app.

**Proposal for OpenRouter**: **memory only**, `expiration=1-day` requested at connect, reconnect
per launch. This follows OpenRouter's rule without a server. The `code_verifier` lives in
`sessionStorage` for the few seconds of the OAuth round-trip, as in OpenRouter's own example.

---

## 10. Onboarding copy for the power-up

### Where it goes

**Not a new onboarding step.** The intro already has 3 explainer panels, the "Bring your lectures
in" chooser, sign-in, and "You're set". The power-up involves an age check, a Google account
detour and terms; dropping that into a first run would push a student away before their first
review. Instead:

1. **One line on "You're set"**, under the existing lead, with a quiet link (not a button):

   > Want quizzes and a study chat later? There's an optional AI power-up in Settings. You don't
   > need it to study.

2. **In "Bring your lectures in"**, nothing changes. The AI card there stays about
   **making decks with the AI you already use**. Mixing in "AI key" would confuse two different
   things. If anything, one clarifying sentence on the "Import with your AI" page footer:

   > This uses your own ChatGPT, Claude or Gemini. Flipwise doesn't need an AI key for it.

3. **Contextual discovery**: the first time a student finishes a lecture's due cards, a one-time
   tip under the Done screen:

   > Nice. Want a 5-question quiz on this lecture? [Quiz me] (works with or without the AI power-up)

4. **Settings → AI power-up** is the full explanation (Screen A in section 2.2).

5. **Replay intro** stays about studying. No AI panel.

### The power-up explanation (Settings, also reused as a sheet from any "Learn about" link)

> ### AI power-up (optional)
> Flipwise is built to work without AI. Your cards, schedule, notes and progress never need it.
>
> If you'd like a bit more, connect your own AI key and Flipwise can:
> - **Quiz you**: 5 quick multiple-choice questions on any lecture.
> - **Check your answers**: write what you remember, get told what you missed.
> - **Explain things**: ask about your cards and get answers based on them.
>
> **Making decks doesn't change.** Keep using "Import with your AI" with ChatGPT, Claude or
> Gemini. They're better at reading whole lectures than the small models used here.
>
> It's your key and your free allowance. Flipwise never sees what you send and doesn't pay for
> or share anyone's AI. [Set up with Google AI Studio]

---

## 11. Phased build plan

Effort: S < ½ day, M 1–3 days, L 4+ days. No code in this phase.

### Can ship without resolving the EEA question (no external AI calls)

| Phase | Work | Effort |
|---|---|---|
| **0a** | **No-key quiz**: MCQ from deck (distractors = sibling cards' backs, length/tag matched), local grading, "study this card" on misses. | M |
| **0b** | **No-key Test me**: type, reveal, self-grade, feeds the normal rating. | S–M |
| **0c** | **Keyword search** across cards and bundled notes (also the future chat retriever). | M |
| **0d** | **Settings → AI power-up** page in its *locked* state (explanation, "coming soon" or hidden behind a flag), plus the onboarding "You're set" line, also flag-gated. | S |
| **0e** | **Eval harness (offline, dev only)**: a fixed set of cards + expected MCQ/grading judgements, to compare models before we pick defaults. Joseph runs it with his own key. | S–M |

### Should wait for Joseph's EEA decision

| Phase | Work | Effort |
|---|---|---|
| **1** | Gemini BYOK core: setup Screens A–D, key validation via model list, storage (IndexedDB + memory option), region/age/paid-key copy per the decision, "What gets sent?" sheet, Remove key. | M (2–3 days) |
| **2** | Usage accounting: per-model counters, Pacific reset, 429 parsing, fallback chain, "out for today" states, Settings usage view, per-feature model picker. | M (2–3 days) |
| **3** | AI quiz (structured output, validation, fallback to no-key quiz). | M |
| **4** | AI Test me (batch grading, suggested rating, student confirms). | M |
| **5** | Chat with cards and notes using keyword retrieval; card citations; "make a card from this". | L (4–5 days) |
| **6** | Embeddings: opt-in, incremental indexer, IndexedDB vectors, semantic search, chat retrieval switch, duplicate warning at import. | L |
| **7** | OpenRouter PKCE connect, memory-only key, official usage endpoint, Gemma pinning, batch-only features. Only after the Gemma eval. | M |
| **Spike** | Chrome Prompt API on desktop as a keyless tier for quizzes. Needs a quality check and a look at its terms. | S (spike) |

Order rationale: 0a–0c give every student something new with no risk. 1 and 2 are the foundation
every AI feature needs, and the usage UX must exist **before** the first feature, because the
first thing a free-tier student will hit is a limit. Quizzes come before chat because they're
cheaper, bounded, and easier to validate.

---

## Open decisions for Joseph

1. **EEA stance.** Which of the section 4.4 options (or combination): paid-key-only in the EEA,
   geo gate, OpenRouter for EEA, delay, or get advice first? This gates phases 1–7.
2. **Under-18 users.** A self-declared 18+ checkbox in setup is planned. Is that acceptable to you
   for a student app, or should the power-up only appear when the user has confirmed age
   elsewhere (e.g. during sign-in)?
3. **Ship the no-key quiz and Test me first (phase 0)?** Recommended; they're valuable on their
   own and carry no terms risk.
4. **Key storage default.** Plain IndexedDB with "remember on this device" on by default, or
   memory-only by default with remembering as an opt-in?
5. **OpenRouter at all?** Keep it as a later, memory-only second option (recommended), or drop it
   to keep the surface small?
6. **Chat default model.** Hydrogen with thinking `low`/`medium` (recommended), knowing its free
   budget is ~20/day by thin unofficial evidence, or 3.8 Flash (same budget, older)?
7. **Should quiz/Test me results ever touch FSRS?** Proposal: quizzes never; Test me only via the
   student's confirmed rating.
8. **Embeddings opt-in.** Agree that semantic search is off by default because it uploads every
   card once?
9. **Server-side anything?** Confirm no Flipwise-hosted proxy, no Firebase AI Logic, no shared
   key, i.e. Flipwise pays for no AI, at least for v1.
10. **PDF in chat.** Allow attaching a lecture PDF to a single chat session (sent to Google for
    that session, never stored), or keep chat strictly to cards and notes?
