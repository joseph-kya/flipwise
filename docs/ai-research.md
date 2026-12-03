# Flipwise in-app AI research brief

**Research date:** 3 December 2026 (Europe/Vienna)  
**Scope:** Sourced facts for an Opus design doc on optional in-app AI (chat with notes/cards, short multiple-choice quizzes, a "test me" page). The app must work fully with no key. Deck generation stays outside the app.  
**Method:** Official docs first. Third-party measurements are labelled and never mixed into official tables. Numbers that could not be confirmed in official docs are marked **unverified**.

This is research, not legal advice. The EEA "Paid Services only" clause in Google's terms is flagged because Flipwise is a public PWA and the owner is in Austria.

---

## 1. Name check: what actually exists

The informal names in the brief map as follows. There is **no** model called "Gemini 3.9 Flash", "3.9 flashlight", or "Gemini Hydrogen 4" as a product string. The real IDs are below.

| Informal name | Exists? | Official model ID | Official page |
|---|---|---|---|
| Gemini 4 Hydrogen / "Hydrogen 4" | Yes. GA 12 November 2026. Default general-purpose Gemini 4 model. | `gemini-4-hydrogen` | [Hydrogen model page](https://aistudio.google.com/docs/models/gemini-4-hydrogen), [changelog](https://aistudio.google.com/docs/changelog), [latest models](https://aistudio.google.com/docs/latest-model) |
| Gemini 3.8 Flash / "Flash 3.8" | Yes. GA 2 September 2026. Previous-generation Flash. | `gemini-3.8-flash` | [3.8 Flash model page](https://aistudio.google.com/docs/models/gemini-3.8-flash) |
| "Gemini 3.9 flashlight" / "3.9 Flash-Lite" | **Not found** in the official models list as of 3 December 2026. Closest high-volume free models are `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite`. | — | [Models list](https://aistudio.google.com/docs/models) |
| Gemini 4 Carbon / Neon | Yes, but **not on the free tier**. | `gemini-4-carbon`, `gemini-4-neon` | [Pricing](https://ai.google.dev/gemini-api/docs/pricing), [models](https://aistudio.google.com/docs/models) |
| Gemini 4 Argon | Deprecated. From 15 December 2026, requests route to Carbon at Carbon rates. Not on the free tier. | `gemini-4-argon` | [Changelog](https://aistudio.google.com/docs/changelog) |

Other official IDs that matter for this brief:

- High-volume / low-cost: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`
- Still listed, older: `gemini-3.6-flash`, `gemini-3-flash-preview`, `gemini-2.5-flash-lite` (2.5 Flash and 2.5 Pro themselves are deprecated and auto-routed as of 1 December 2026)
- Open-weight, hosted, free-tier only (no paid SKU): `gemma-4-26b-a4b-it`, `gemma-4-31b-it`
- Embeddings: `gemini-embedding-2` (current, multimodal), `gemini-embedding-001` (text-only)
- Paid-only, not useful as a free power-up: `gemini-omni-1.2-flash`, `gemini-3.1-pro-preview`, `genie-4`

Google's current "start here" recommendation is `gemini-4-hydrogen` for general work and `gemini-3.5-flash-lite` for high-volume / low-cost work. Source: [Latest Gemini models](https://aistudio.google.com/docs/latest-model).

---

## 2. Gemini API free tier

### 2.1 How quotas work (official)

From [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) (page also at [aistudio.google.com/docs/rate-limits](https://aistudio.google.com/docs/rate-limits)):

- Limits are measured as **RPM** (requests per minute), **TPM** (input tokens per minute), and **RPD** (requests per day). Hitting any one of them returns a rate-limit error.
- Limits are **per Cloud project, not per API key**. Extra keys in the same project do not add quota.
- **RPD resets at midnight Pacific Time** (not the user's local midnight; for Vienna that is 09:00 in winter, 08:00 during PDT).
- Official docs **no longer publish a per-model free-tier RPM/TPM/RPD table**. They say: view your live limits in [Google AI Studio](https://aistudio.google.com), and "Specified rate limits are not guaranteed and actual capacity may vary."
- The Free tier qualification is "Active project or free trial; some projects need verification." No billing account is required.
- The API is for people 18 or older, and API clients must not be directed at people under 18. Source: [Additional Terms](https://aistudio.google.com/docs/terms), effective 23 March 2026.

### 2.2 Official model facts (free of charge, context, paid price, data use)

These figures are from official model and pricing pages. **Free-tier RPM / RPD / TPM are not in this table** because Google no longer publishes them. See §2.3 for unofficial measurements.

| Model ID | On free tier? | Context window | Max output | Paid input / output per 1M tokens | Free-tier content used to improve Google products? | Official source |
|---|---|---|---|---|---|---|
| `gemini-4-hydrogen` | Yes. Changelog: "Available on the free tier." Pricing: input and output "Free of charge." | Unified **1,048,576** tokens | **65,536** default; up to **1,048,576** with long decode | $1.50 / $7.50 | **Yes** on free; **No** on paid | [Hydrogen](https://aistudio.google.com/docs/models/gemini-4-hydrogen), [pricing](https://ai.google.dev/gemini-api/docs/pricing), [changelog 12 Nov 2026](https://aistudio.google.com/docs/changelog) |
| `gemini-3.8-flash` | Yes ("Free of charge") | Input **1,048,576** | **65,536** | $0.75 / $3.75 through 31 Dec 2026; $1.50 / $7.50 from 1 Jan 2027 | Yes / No | [3.8 Flash](https://aistudio.google.com/docs/models/gemini-3.8-flash), [pricing](https://ai.google.dev/gemini-api/docs/pricing) |
| `gemini-3.6-flash` | Yes | Same Flash family; official page lists the same 1M-class paid pricing as 3.8 | Same paid price schedule as 3.8 Flash | Yes / No | [Pricing](https://ai.google.dev/gemini-api/docs/pricing) |
| `gemini-3.5-flash-lite` | Yes | Input **1,048,576** | **65,536** | $0.30 / $2.50 | Yes / No | [3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) |
| `gemini-3.1-flash-lite` | Yes | Input **1,048,576** | **65,536** | $0.25 text/image/video, $0.50 audio / $1.50 output | Yes / No | [3.1 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite) |
| `gemma-4-26b-a4b-it`, `gemma-4-31b-it` | Yes. Official pricing: free-tier only ("Paid Tier: Not available"). | Official Gemma API page does not state a number. Third parties and the OpenRouter catalog report **262,144** input. Treat the window as **unverified from Google's own model card**. | Official output limit not found on the Gemma API page. | No paid SKU | Yes / N/A (no paid SKU) | [Pricing — Gemma 4](https://ai.google.dev/gemini-api/docs/pricing), [Run Gemma with the Gemini API](https://gemma.ai/deployment/gemini-api/) |
| `gemini-4-carbon`, `gemini-4-neon` | **No** ("Not available") | 1M unified | 64K default / 1M long decode | Carbon $4 / $20; Neon $3 / $15 | N/A | [Pricing](https://ai.google.dev/gemini-api/docs/pricing), [latest models](https://aistudio.google.com/docs/latest-model) |
| `gemini-omni-1.2-flash`, `genie-4` | **No** ("Not supported" on Free) | — | — | Paid only | N/A | [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) |

Capabilities that matter for quizzes and chat, all officially supported on Hydrogen, 3.8 Flash, 3.5 Flash-Lite, and 3.1 Flash-Lite: **structured outputs** (JSON schemas for MCQ items), function calling, thinking, PDF input. Source: the model pages linked above.

**Grounding with Google Search is not available on the free API tier** (it can be tried in AI Studio). Source: the same pricing tables.

Hydrogen thinking levels: `low`, `medium`, `high` (default), and `xhigh`. Source: [changelog, 12 Nov 2026](https://aistudio.google.com/docs/changelog).  
3.5 Flash-Lite thinking levels: `minimal` (default), `low`, `medium`, `high`. Source: [latest models](https://aistudio.google.com/docs/latest-model).  
3.8 Flash: `minimal` is **not** supported and returns an error. Source: [3.8 Flash](https://aistudio.google.com/docs/models/gemini-3.8-flash).

### 2.3 Unofficial free-tier RPM / TPM / RPD (not in official docs)

Google removed the public free-tier numbers. The figures below are third-party readings of AI Studio dashboards or of `429` `QuotaFailure` payloads. **They can differ by account and can change without notice. Do not treat them as a contract.**

| Model ID | Unofficial RPM | Unofficial input TPM | Unofficial RPD | Sources | Notes |
|---|---|---|---|---|---|
| `gemini-3.5-flash-lite` | 15 (two sources) or **10** (one source) | 250K | 500 | Dashboard 11 Nov 2026: [gem-back README](https://github.com/Laeyoung/gem-back); 429 probe 2 Sep 2026: [aiplug.work](https://aiplug.work/blog/gemini-free-tier-limits); table 18 Nov 2026: [scriptbyai](https://www.scriptbyai.com/gemini-api-rate-limits/) | **Conflict on RPM (15 vs 10).** RPD 500 is consistent across those sources. [freeinference.dev](https://freeinference.dev/free-gemini-api/) (updated 3 Dec 2026) also lists 15 / 250K / 500. |
| `gemini-3.1-flash-lite` | Same as 3.5 Flash-Lite | 250K | 500 | Same sources | Same RPM conflict. |
| `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-2.5-flash` | 5 | 250K | 20 | gem-back (11 Nov 2026); scriptbyai (18 Nov 2026); aiplug.work measured the then-current Flash models at 5 / 20 on 2 Sep 2026 | Consistent across those unofficial sources. |
| `gemini-4-hydrogen` | 5 | 250K | 20 | scriptbyai only (updated 18 Nov 2026, after Hydrogen's 12 Nov GA) | **Thin evidence.** [freeinference.dev](https://freeinference.dev/free-gemini-api/) (3 Dec 2026) lists Hydrogen but says RPM/TPM/RPD "Varies by account." gem-back's 11 Nov dashboard predates GA, so it does not list Hydrogen. |
| `gemini-embedding-2` | 100 | not stated | 1000 | aiplug.work 429 probe, 2 Sep 2026 | **Unverified elsewhere.** That post says embedding quota is `EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier` (an extra *per-user* dimension vs generate-content). |
| Gemma 4 hosted IDs | 30 RPM and 16K TPM appear on [freeinference.dev](https://freeinference.dev/free-gemini-api/) (3 Dec 2026). RPD figures on third-party pages **disagree** (14.4K vs 1,500). | 16K (third-party) | **Unverified / conflicting** | freeinference.dev; forum anecdotes | Do not rely on a Gemma RPD number until it is read from AI Studio or a `429` body. |

Practical implication if the unofficial Flash / Hydrogen numbers hold: a "chat" model at ~20 RPD is a scarce daily budget; a Flash-Lite model at ~500 RPD is the one that can run lots of short quiz items. That split matches the "stronger model for chat, cheaper/higher-quota model for quizzes" idea, but the exact caps must be read from the user's project or from API errors, not hard-coded as constants.

### 2.4 Data use and training (official)

From [Pricing](https://ai.google.dev/gemini-api/docs/pricing) and [Additional Terms](https://aistudio.google.com/docs/terms) (effective 23 March 2026):

- **Unpaid Services** (AI Studio itself, and unpaid quota on the Gemini API): Google uses submitted content and generated responses "to provide, improve, and develop Google products and services and machine learning technologies." Human reviewers may read, annotate, and process API input and output after detaching it from the account, key, and project. Google tells users not to submit sensitive, confidential, or personal information to Unpaid Services.
- **Paid Services** (API access through a Cloud project with an **active billing account**): Google "doesn't use your prompts … or responses to improve our products," and processes them under the Data Processing Addendum for products where Google is a data processor.
- Every free-tier pricing row checked for Hydrogen, 3.8 Flash, both Flash-Lites, and both embedding models says **Used to improve our products: Yes** on Free, **No** on Paid.

A special EEA/CH/UK data sentence is in §2.5.

### 2.5 Region availability, Austria, and the EEA paid-services rule

**Availability.** Austria is on the official country list. So are the other EU/EEA states and the United Kingdom and Switzerland. Source: [Available regions](https://aistudio.google.com/docs/available-regions) (same list at [ai.google.dev/gemini-api/docs/available-regions](https://ai.google.dev/gemini-api/docs/available-regions)).

**Terms that matter for a public app.** From [Gemini API Additional Terms](https://aistudio.google.com/docs/terms):

1. "You may only access the Services (or make API Clients available to users) within an available region."
2. **"You may use only Paid Services when making API Clients available to users in the European Economic Area, Switzerland, or the United Kingdom."**
3. Paid Service, for the API, means access "through a Cloud Project associated with an active billing account."
4. For users in the EEA, Switzerland, or the UK, "the terms under 'How Google uses Your Data' in 'Paid Services' apply to all Services, including Google AI Studio and unpaid quota in the Gemini API, even though they are offered free of charge."
5. Use is described as "for developers building with Google AI models for professional or business purposes, not for consumer use."
6. Users must be 18 or older; API clients must not be directed at, or likely accessed by, people under 18.

What this means in practice is a design and legal question, not something this brief can settle. A German developer asked Google's forum whether a BYOK Android app, with the key staying on the device and requests going straight to Gemini, may let EEA users use a free-tier key. A Google staff reply on 23 November 2026 declined to give legal guidance and pointed back at the terms, regions list, and API Terms. Source: [forum thread](https://discuss.ai.google.dev/t/gemini-api-terms-eea-users-and-consumers-bringing-their-own-api-key-to-a-third-party-app/203827).

**Flag for Opus:** Flipwise is a public PWA, the owner is in Austria, and many users will be in the EEA. A built-in "paste a free AI Studio key" path may conflict with clause (2) above. Requiring a billing-enabled (Paid Services) key, or not offering Gemini BYOK to EEA users, or getting legal advice, are the kinds of options the design doc should weigh. This is not a recommendation.

---

## 3. Gemini embeddings

### 3.1 Models, dimensions, pricing (official)

Sources: [Embeddings](https://aistudio.google.com/docs/embeddings) (same content at [ai.google.dev/gemini-api/docs/embeddings](https://ai.google.dev/gemini-api/docs/embeddings)), [gemini-embedding-2](https://aistudio.google.com/docs/models/gemini-embedding-2), [pricing](https://ai.google.dev/gemini-api/docs/pricing).

| Model ID | Input | Input token limit | Output dimensions | Free-tier price | Paid price (standard) | Data used to improve products on free tier? |
|---|---|---|---|---|---|---|
| `gemini-embedding-2` (stable, April 2026) | Text, image, video, audio, PDF | **8,192** | Flexible **128–3072**. Default **3072**. Recommended: **768, 1536, or 3072**. Gemini Embedding 2 auto-normalizes truncated sizes. | Free of charge for text, image, audio, and video | Text $0.20 / 1M tokens; image $0.45 / 1M ($0.00012/image); audio $6.50 / 1M ($0.00016/s); video $12.00 / 1M ($0.00079/frame). Batch is 50% of those rates. | Yes |
| `gemini-embedding-001` | Text only | **2,048** | Same 128–3072 / recommended 768, 1536, 3072. Truncated vectors must be normalized by the caller. | Free of charge | $0.15 / 1M tokens | Yes |

Official multimodal caps on `gemini-embedding-2` (inside the 8,192-token total): up to 6 images (PNG, JPEG); audio up to 180 seconds (MP3, WAV); video up to 120 seconds (max 32 frames); PDFs: 1 file per request, up to 6 pages.

**Official free-tier RPM/RPD for embeddings is not published.** The only measurement found is the unofficial 100 RPM / 1,000 RPD figure in §2.3.

Task prefixes matter for quality. For `gemini-embedding-2` retrieval, official examples use `task: search result | query: {content}` on queries and `title: {title} | text: {content}` on documents. Symmetric tasks use prefixes such as `task: classification` and `task: clustering`. Source: [Embeddings](https://aistudio.google.com/docs/embeddings).

### 3.2 How embeddings would help Flipwise

These are standard uses of the official capabilities, not product promises.

1. **Retrieval for "chat with your notes."** Embed each card (front, back, optional extra/notes) and, if the user opts in, chunks of imported notes or lecture PDFs. At question time, embed the question, take the nearest neighbours, and send only those snippets plus the question to the chat model. That keeps prompts short (important if TPM is tight and if unpaid data-use is a concern) and reduces the model inventing answers from outside the deck. Google also offers a managed version of this: the **File Search** tool, which indexes files, retrieves, and cites them. Official limits include a **100 MB** max file size and a **1 GB** total File Search store size on the Free tier (the billed size is "typically approximately 3 times" the input, because embeddings are stored too). File Search is supported on Hydrogen, 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, and 3.1 Flash-Lite. Indexing embeddings are charged at embedding prices (free of charge on the free tier); storage and query-time embeddings are free; retrieved tokens count as ordinary model input. Sources: [File Search](https://ai.google.dev/gemini-api/docs/file-search), [pricing](https://ai.google.dev/gemini-api/docs/pricing). Trade-off: File Search stores the user's material on Google's side, tied to the key's project. A local vector index in IndexedDB keeps data on the device and only sends the retrieved snippets at chat time.

2. **Similar and duplicate cards.** Embed card fronts (and maybe backs). Cosine similarity above a threshold can flag duplicates or near-paraphrases at import time, or offer a "you already have a card about this" warning.

3. **Grouping / clustering.** Official clustering task prefixes support grouping cards into topics or suggesting deck structure, useful after a messy import.

4. **Semantic search.** A search box that uses embeddings will find "action potential" when the student types "how does a neuron fire," which keyword search will miss. This can work even as a non-generative feature (no chat model required) once embeddings exist.

5. **Quiz targeting.** Retrieval can pick cards most related to a weak tag or a "test me on this lecture" prompt, then a Flash-Lite model writes MCQ stems from those cards with structured output.

A 768-dimension vector is the official low-storage recommended size and is plenty for card-scale text. A typical student deck is small enough that all vectors can live on the device.

---

## 4. Calling Gemini from a browser, and storing a user key

### 4.1 CORS: yes, the generateContent API is callable from the browser

A third-party CORS survey on 26 October 2026 (Chromium 156 and Firefox 157) found that `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` answers browser `fetch()` with no proxy when the request sends only `Content-Type` and the key as `x-goog-api-key` or as `?key=`. The OpenAI-compatible Gemini endpoint also allows `Authorization`. Custom headers such as `Api-Revision` fail the preflight (that is a known issue on the newer Interactions API). Sources: [cors.dev survey](https://cors.dev/guides/free-ai-api), [js-genai issue #1723](https://github.com/googleapis/js-genai/issues/1723).

This has not been re-probed in this research run. Treat "CORS works today for `generateContent`" as **well attested but third-party**.

### 4.2 Official key-safety rules

From [Using Gemini API keys](https://ai.google.dev/gemini-api/docs/api-key) (same at [aistudio.google.com/docs/api-key](https://aistudio.google.com/docs/api-key)):

- Treat the key like a password. A leaked key can consume quota, incur charges if billing is on, and access private data (for example files in that project).
- **"Never expose API keys on the client-side"** in production. "Do not use your API key directly in web or mobile apps in production. Keys in client-side code … can be extracted." Official recommended production pattern: a **backend proxy** that holds the key, or (for Google's first-party path) **Firebase AI Logic**.
- Never commit keys to source control.
- Restrict keys: HTTP referrers, IPs, or Android/iOS app restrictions, and restrict the key to the Gemini API.
- Since 28 May 2026, new AI Studio keys are **authorization keys** (bound to a service account, Gemini API only by default, with leaked-key enforcement). Unrestricted standard keys are rejected.
- Google's own web getting-started path says the JS/TS SDK in a web or mobile client is **"only for prototyping"** and tells production apps to move to [Firebase AI Logic](https://firebase.google.com/docs/ai-logic/get-started) or a server-side SDK. Source: [Gemini API and Web apps](https://developers.google.com/learn/pathways/solution-ai-gemini-getting-started-web).

**Best-practice options for a BYOK PWA**, in descending official comfort:

1. User's key never leaves a backend the user controls, or a backend that stores it encrypted and proxies calls (this is also what OpenRouter tells OAuth apps to do; see §6).
2. Firebase AI Logic with App Check: the *app* talks to Firebase; Firebase talks to Gemini with a Google-managed service account. **No Gemini key is pasted.** The **developer pays** (or uses the developer's project free-tier quota, shared across every user). Firebase AI Logic itself is free; Gemini usage follows Gemini pricing; a billing account / Blaze plan is required for paid Gemini tiers. App Check is enforced. Sources: [Firebase AI Logic pricing](https://firebase.google.com/docs/ai-logic/pricing), [App Check](https://firebase.google.com/docs/ai-logic/app-check). This is not a way for Joseph to offer free AI to every user without taking the quota and (for EEA production) likely the bill.
3. Referrer-restricted user key, stored only on the user's device, used only with that user's consent, never shipped in the app binary. This is the classic BYOK pattern and is what [cors.dev](https://cors.dev/guides/free-ai-api) describes as the other legitimate case for a browser call. It still contradicts Google's blanket "never expose keys client-side in production," because any page script or XSS can read a key from `localStorage` / IndexedDB. Mitigations, none of them perfect: HTTP referrer restriction to the GitHub Pages origin, API restriction to Gemini only, store in memory after a paste (lost on reload), or encrypt the key with a user passphrase via Web Crypto before writing it to IndexedDB.

OpenRouter is stricter still: after OAuth it says to store the key "encrypted in a server-side database, or in the OS keychain on desktop and mobile" and **"Never persist it in browser-side storage such as `localStorage`, `sessionStorage`, IndexedDB, or cookies readable by JavaScript."** Source: [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth). A client-only PWA has no OS keychain and no server unless Flipwise uses Firebase (already in the stack) as a sealed store.

---

## 5. Getting a free Gemini API key (non-technical path)

**Official starting URL:** [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey)  
Also documented as the "Create a Gemini API Key" target in [Getting started](https://aistudio.google.com/docs/get-started) and [Using API keys](https://aistudio.google.com/docs/api-key).

### 5.1 Exact official steps

From [Getting started](https://aistudio.google.com/docs/get-started) and [Using API keys](https://aistudio.google.com/docs/api-key):

1. Open [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey) and sign in with a Google account.
2. Accept the Google AI Studio / Gemini API terms if prompted. The user must be 18+.
3. **New users:** "Google AI Studio automatically creates a project and API key for new users. You can copy it from the API keys page."
4. **If a new key is needed:** click **Create API key**, follow the dialog to add a key–project pair, then copy the key.
5. If the user already has Google Cloud projects, they may need to **Import projects** first. Imported or non-Studio projects "may need project verification before they can use the free tier."
6. Google Workspace / school accounts can be blocked from creating projects or keys by an administrator. Official missing permissions include `resourcemanager.projects.create` and `apikeys.keys.create`. A personal Google account is the usual workaround. Source: [Using API keys](https://aistudio.google.com/docs/api-key).

### 5.2 How many clicks?

A first-time personal Gmail user who already has a Google session is typically looking at roughly **3–6 clicks** after the page loads: accept terms (if shown) → (key already there) Copy, **or** Create API key → confirm project → Create → Copy. A new sign-in, a Workspace policy wall, or a project-import / verification flow adds more steps. This click count is inferred from the official UI description, not from a timed walkthrough in this research run (**unverified as a stopwatch figure**).

Third-party writeups such as [Capvoy, paths verified July 2026](https://www.capvoy.com/guides/gemini-api-key) describe the same URL and "Get API key → Create API key" path, and note that some Workspace admins block AI Studio.

### 5.3 Is there a "Sign in with Google" path that avoids copy-paste?

**No official third-party OAuth or "Sign in with Google" flow was found that issues a Gemini API key to a third-party app.** Official authentication for the Gemini Developer API is: create a key in AI Studio (or the Cloud console) and put it in the environment or pass it to a server-side client. Forum threads asking for a sanctioned way to use a consumer Gemini subscription inside a third-party app do not describe such a program. OAuth in the Gemini cookbook is for specific Studio/Cloud developer features, not "connect Flipwise to my Gemini account."

The closest official "no paste, call from the client" path is **Firebase AI Logic**, which uses the *developer's* Firebase project, not the end user's AI Studio key (see §4.2). That does not avoid someone paying for or sharing a quota; it just moves the key off the client.

OpenRouter's OAuth PKCE flow (§6.3) *is* a one-click connect that avoids copy-paste, but it connects an OpenRouter account, not a Gemini key.

---

## 6. OpenRouter

### 6.1 Official free-model limits

Sources: [API credit and rate limits](https://openrouter.ai/docs/api_reference/limits), [FAQ](https://openrouter.ai/docs/faq), [Free variant](https://openrouter.ai/docs/guides/routing/model-variants/free), [Pricing FAQ](https://openrouter.ai/pricing), [Free models collection](https://openrouter.ai/collections/free-models).

| Condition | Requests per minute | Requests per day | Reset |
|---|---|---|---|
| `:free` models, account has purchased **less than ~$10** in credits (the higher cap starts at **9 credits** to absorb fees) | **20** | **50** (total, not per model) | Daily counter resets at **UTC midnight** |
| `:free` models, account has purchased **at least $10** (threshold applied from 9 credits) | **20** | **1,000** | UTC midnight |
| Paid (non-`:free`) models | No plan-based request cap from OpenRouter (provider limits and DDoS protection still apply) | — | — |

Other official details:

- Failed attempts **count** toward the daily free cap. A negative balance blocks free models until credits are added.
- Making more accounts or keys does not raise the cap ("we govern capacity globally").
- FAQ wording: "These models have low rate limits (50 requests per day total) and are **usually not suitable for production use**." New users also get "a small free allowance to test out OpenRouter" (amount not specified in the FAQ).
- Remaining quota can be read with `GET https://openrouter.ai/api/v1/key`, field `free_model_daily_requests: { limit, remaining, used }`. 429 responses on free-model limits include `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset`.
- `openrouter/free` routes a request to a free model that fits it, falling back only to other free models (so a fallback cannot quietly become a paid call).
- IDs ending in `:free` do not require a credit purchase. Other $0 models "can still require a funded account." Source: [Free models collection FAQ](https://openrouter.ai/collections/free-models).
- Buying credits has a **5.5% fee ($0.80 minimum)**. Source: [FAQ](https://openrouter.ai/docs/faq).

### 6.2 Current `:free` chat models (live catalog, 3 December 2026)

Queried from `GET https://openrouter.ai/api/v1/models` during this research. Twelve IDs ended in `:free`:

| Model ID | Context (catalog) | Notes from OpenRouter's collection copy |
|---|---|---|
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 1M | Most-used free model in the trailing 7 days on the [collection page](https://openrouter.ai/collections/free-models) (usage, not a quality score). Open frontier-reasoning MoE. |
| `baidu/ernie-5.5-flash-preview:free` | 1.024M | Second by usage. |
| `nvidia/nemotron-3.5-super-vl:free` | 1M | Multimodal (text, images, documents, video). |
| `nvidia/nemotron-3.5-lightning:free` | 1M | Smaller MoE, high throughput. |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 256K | Multimodal perception model. |
| `particle-ai/particle-1:free` | 1.048M | Agentic coding model. |
| `scaledown/toolcall:free` | 1M | Returns a tool call only, not chat text. Poor fit for quizzes/chat. |
| `liquid/lfm-3-1.7b:free` | 262K | 1.7B compact model. OpenRouter's blurb says prompts and outputs may be retained to train Liquid models. |
| `recursive/flint-v1.1:free` and `~recursive/flint-latest:free` | 262K | Coding-agent MoE. |
| `google/gemma-4-26b-a4b-it:free`, `google/gemma-4-31b-it:free` | 262K | Same Gemma 4 models Google also hosts on the Gemini API. |

The collection page also lists other $0 models (for example Perplexity Decider, Respan Span, NVIDIA embed/rerank). Those did **not** appear with a `:free` suffix in the models API response this run, so they may require a funded account. Do not assume they share the 50 RPD free-variant cap.

**Quality for quiz and chat (honest limit of this research):** no independent, dated quiz-or-tutoring benchmark was found that fairly compares these free models to `gemini-4-hydrogen` or `gemini-3.5-flash-lite`. OpenRouter's own ranking is **usage, not quality**. OpenRouter itself says free models are usually not suitable for production. Gemma 4 on OpenRouter is the same family Google hosts on the Gemini API, which is a reasonable "known quantity" if OpenRouter is used as a fallback. Treat any claim that a given free model is "good enough for MCQs" or "as good as Hydrogen" as **unverified** until Flipwise runs its own eval.

### 6.3 Browser calls and OAuth PKCE

**Browser CORS.** The same 26 October 2026 cors.dev survey found OpenRouter allows cross-origin `fetch()` with `Authorization: Bearer` and `Content-Type`. The unauthenticated `GET /api/v1/models` also sends CORS headers, so a page can list `:free` models itself. Source: [cors.dev](https://cors.dev/guides/free-ai-api).

**OAuth PKCE** (official, avoids copy-paste). Source: [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth).

1. The app generates a random `code_verifier`, stores it (official example: `sessionStorage` or a server session — never in a URL), and derives `code_challenge` = base64url(SHA-256(verifier)).
2. The user is sent to:

   `https://openrouter.ai/auth?callback_url=<YOUR_SITE_URL>&code_challenge=<CODE_CHALLENGE>&code_challenge_method=S256`

   Optional query params can prefill a key credit `limit` and `expiration` (`1-hour`, `1-day`, `7-days`, `30-days`, `90-days`, `180-days`, `1-year`, or `never`). The user can still change those.
3. The user logs in to OpenRouter and authorizes the app. They are redirected to `callback_url` with a single-use `code` that expires in **10 minutes**.
4. The app `POST`s to `https://openrouter.ai/api/v1/auth/keys` with `{ code, code_verifier, code_challenge_method: "S256" }` and receives `{ key }`.
5. That key is tied to the **user's** OpenRouter account. Their requests spend their credits / their free quota. The app never sees their password.

Official storage rule after step 4: encrypt the key in a **server-side database** or the **OS keychain**. Do not persist it in `localStorage`, `sessionStorage`, IndexedDB, or JS-readable cookies. Use `https://` callbacks.

This is the only well-documented "connect your account, don't paste a key" path found in this research.

---

## 7. Truly keyless options (no user key, no Joseph-paid cloud quota)

The baseline is already keyless: Flipwise works as a flashcard app with no AI. Anything below is an optional on-device enhancement.

### 7.1 Chrome built-in Prompt API (Gemini Nano)

Source: [Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api), last updated 21 October 2026.

- API: `LanguageModel.availability()`, `LanguageModel.create()`, `session.prompt()`. Shipping on the web in **Chrome 148**, in extensions since Chrome 138.
- The model is on-device Gemini Nano. After the first download, **no data is sent to Google or any third party**, and no key is needed.
- **Hardware gate:** Windows 10/11, macOS 13+, Linux, or ChromeOS on Chromebook Plus (platform 16389.0.0+). **Chrome for Android, iOS, and non-Plus Chromebooks are not supported.**
- Storage: at least **22 GB** free on the profile volume (model is evicted if free space falls below 10 GB). GPU with **more than 4 GB** VRAM, or CPU with **16 GB RAM and 4+ cores**. First download needs an unmetered network.
- Not available in Web Workers. Default: top-level windows and same-origin iframes.

**Verdict for Flipwise:** useful as a progressive enhancement on desktop Chrome. It does **not** cover iPhone Safari, which is a core client for a student PWA. Quality of Nano vs Hydrogen / Flash-Lite was not independently measured here (**unverified**).

### 7.2 WebLLM and Transformers.js

- **Safari 26** (iOS 26, iPadOS 26, macOS, visionOS) ships **WebGPU**, enabled in the release, and WebKit explicitly lists Transformers.js among frameworks that work. Source: [WebKit Features in Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) (15 September 2025).
- In principle, WebLLM ([mlc-ai/web-llm](https://github.com/mlc-ai/web-llm/)) and Transformers.js can run a small WASM/WebGPU model in the tab with no key.
- In practice, **iPhone Safari memory is the limiter**. A WebLLM issue reports tab crashes when loading larger models on iOS 26 Safari. Community writeups describe a roughly **1.5–2 GB** WebContent budget; exceeding it can kill the tab with no catchable error. These memory numbers are **unofficial**. Sources: [web-llm#753](https://github.com/mlc-ai/web-llm/issues/753), informal demos such as [LFM3 in iPhone Safari](https://kealjones.com/lm-experiments/demos/lfm3-webllm/).
- Models small enough to fit (for example sub-1B or heavily quantized 1–2B class) are a different quality tier from Gemini 4 Hydrogen or 3.8 Flash. No Flipwise-specific eval was run. Download size and first-load UX on a phone plan are also issues.
- Safari Lockdown Mode and older iOS (pre-26) will not have this path.

**Verdict:** technically possible as a best-effort, low-quality, "no key" mode on recent desktop browsers and, with a very small model, some iOS 26 devices. Not a substitute for a cloud Flash / Hydrogen key if the product goal is reliable chat-with-notes and decent MCQs. Would need a real device test before any promise is made.

### 7.3 What is not a keyless free lunch

- **Firebase AI Logic** removes the *paste a key* step for end users, but usage still hits **Joseph's** Firebase/Google project (shared free quota, or his bill on Blaze). App Check is required. See §4.2. The EEA Paid Services rule still applies if the app is an API client offered to EEA users.
- **A Flipwise-hosted proxy** with a shared Google or OpenRouter key has the same cost and terms problem, plus a shared-key abuse problem.
- **Ollama** is local and free, but it is a native desktop daemon, not something a student can use from iPhone Safari.

---

## 8. Showing usage and limits in the app (facts the design can use)

**Gemini**

- Official source of truth for a given project: the AI Studio rate-limit / usage UI. Official docs do not give a developer API that returns the user's RPM/RPD table.
- Unofficial but useful: a `429` body can include `google.rpc.QuotaFailure` with `quotaValue` for `GenerateRequestsPerMinutePerProjectPerModel-FreeTier` and `GenerateRequestsPerDayPerProjectPerModel-FreeTier` ([aiplug.work](https://aiplug.work/blog/gemini-free-tier-limits), 2 Sep 2026). The app can also count successful calls locally and warn before a known unofficial cap, as long as the UI treats those caps as estimates.
- Reset time to show users: **midnight Pacific**, not Vienna midnight.

**OpenRouter**

- Official and clean: `GET /api/v1/key` → `free_model_daily_requests.{used, limit, remaining}`. Reset: **UTC midnight**.
- Tell users the 50 RPD cap is **shared across all `:free` models**, and that buying about $10 in credits raises it to 1,000 (with the 5.5% purchase fee).

**Product-shaping fact:** if unofficial Gemini numbers hold, assigning Hydrogen or 3.8 Flash to chat (~20 RPD) and 3.5 / 3.1 Flash-Lite to quizzes (~500 RPD) is the only way a student can take more than a handful of generated MCQs in a day. The settings copy should say the live caps live in AI Studio and can change.

---

## 9. Implications to hand to Opus (facts, not decisions)

1. **Default, no key:** the app stays fully usable. AI is a clearly labelled optional power-up in onboarding and Settings.
2. **Model names:** offer `gemini-4-hydrogen` (chat / "test me") and `gemini-3.5-flash-lite` or `gemini-3.1-flash-lite` (high-volume quizzes). Do not ship a "3.9 Flash" label. 3.8 Flash is a real mid option, unofficially on the same tight ~20 RPD budget as Hydrogen.
3. **Gemini BYOK UX:** send the user to [aistudio.google.com/apikey](https://aistudio.google.com/apikey), then a paste field. There is no official "Sign in with Google" shortcut. Plan for Workspace-blocked school accounts (suggest a personal Google account) and for the 18+ terms.
4. **EEA / Austria:** the "Paid Services only when making API Clients available to users in the EEA/CH/UK" clause is the sharpest legal constraint in this brief. It needs an explicit design discussion, not a silent free-key paste field.
5. **Free-tier data use:** unpaid Gemini quota may be used to improve Google products, except that EEA/CH/UK users are told the Paid data terms apply even to unpaid quota. Still, students' lecture notes are sensitive; the UI should say what leaves the device.
6. **OpenRouter** is worse on daily free quota (50 RPD total vs unofficial 500 Flash-Lite RPD on Gemini) but better on **connect UX** (OAuth PKCE, no copy-paste). Quality of `:free` models vs Gemini is unverified. A client-only PWA still has to solve key storage (OpenRouter forbids `localStorage`).
7. **Embeddings** (`gemini-embedding-2`, 768-d, on-device index) are the right tool for chat-with-notes, duplicate detection, grouping, and semantic search. File Search is the managed alternative, with a 1 GB free-tier store cap, and it uploads the corpus to Google.
8. **Keyless AI on iPhone** is weak: Chrome Nano does not run there; in-browser models are small and crash-prone. Do not market on-device AI as a full stand-in.
9. **Joseph should not hold a shared key** if the goal is "I don't want to take all of the cost." Firebase AI Logic and any proxy shift cost and quota onto his project.

---

## 10. Unverified or conflicting items

- All **free-tier RPM / TPM / RPD** figures for Gemini generate and embed, including Hydrogen's 5 / 250K / 20 and Flash-Lite's 15 vs 10 RPM. Official docs defer to the AI Studio UI.
- Gemma 4 **context window and output cap** on the Gemini API (widely reported as 262,144 / 32,768; not found on the official Gemma API deployment page in this run). Gemma 4 **RPD** (third-party figures conflict).
- **Click-count** for creating a Gemini key (qualitative only).
- **CORS** behaviour of Gemini and OpenRouter, attested 26 October 2026, not re-tested today.
- **Quality** of OpenRouter `:free` models, and of Gemini Nano / WebLLM, for tutoring, chat-with-notes, and MCQ generation.
- Whether Google would treat a BYOK, client-only, EEA-available PWA as "making API Clients available to users" that must use Paid Services. Google declined to interpret this on the forum.
- Exact size of OpenRouter's "small free allowance" for new users.
- iPhone Safari WebContent **memory budget** (community range ~1.5–2 GB).
- Whether the Interactions API can be used from the browser without a preflight-breaking extra header (known issue: `Api-Revision`). `generateContent` is the attested browser path.

---

## 11. Source list

Official Google / Chrome / WebKit / Firebase

- [Gemini models](https://aistudio.google.com/docs/models)
- [Latest Gemini models](https://aistudio.google.com/docs/latest-model)
- [Gemini 4 Hydrogen](https://aistudio.google.com/docs/models/gemini-4-hydrogen)
- [Gemini 3.8 Flash](https://aistudio.google.com/docs/models/gemini-3.8-flash)
- [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)
- [Gemini 3.1 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite)
- [Gemini Embedding 2](https://aistudio.google.com/docs/models/gemini-embedding-2)
- [Embeddings guide](https://aistudio.google.com/docs/embeddings) / [ai.google.dev embeddings](https://ai.google.dev/gemini-api/docs/embeddings)
- [Developer API pricing](https://ai.google.dev/gemini-api/docs/pricing)
- [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Available regions](https://aistudio.google.com/docs/available-regions)
- [Additional Terms of Service](https://aistudio.google.com/docs/terms) (effective 23 March 2026)
- [Getting started](https://aistudio.google.com/docs/get-started) — key URL: [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
- [Using Gemini API keys](https://ai.google.dev/gemini-api/docs/api-key)
- [Changelog](https://aistudio.google.com/docs/changelog)
- [File Search](https://ai.google.dev/gemini-api/docs/file-search)
- [Run Gemma with the Gemini API](https://gemma.ai/deployment/gemini-api/)
- [Gemini API and Web apps](https://developers.google.com/learn/pathways/solution-ai-gemini-getting-started-web)
- [Firebase AI Logic get started](https://firebase.google.com/docs/ai-logic/get-started)
- [Firebase AI Logic pricing](https://firebase.google.com/docs/ai-logic/pricing)
- [Firebase AI Logic App Check](https://firebase.google.com/docs/ai-logic/app-check)
- [Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api) (updated 21 October 2026)
- [WebKit Features in Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) (15 September 2025)

Official OpenRouter

- [API credit and rate limits](https://openrouter.ai/docs/api_reference/limits)
- [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth)
- [FAQ](https://openrouter.ai/docs/faq)
- [Free variant](https://openrouter.ai/docs/guides/routing/model-variants/free)
- [Free models collection](https://openrouter.ai/collections/free-models)
- [Pricing](https://openrouter.ai/pricing)
- Live catalog: `GET https://openrouter.ai/api/v1/models` (queried 3 December 2026)

Third-party / unofficial (limits, CORS, key walkthrough, forum)

- [gem-back free-tier dashboard readout, 11 Nov 2026](https://github.com/Laeyoung/gem-back)
- [scriptbyai rate-limit tables, updated 18 Nov 2026](https://www.scriptbyai.com/gemini-api-rate-limits/)
- [aiplug.work 429 quota probe, 2 Sep 2026](https://aiplug.work/blog/gemini-free-tier-limits)
- [freeinference.dev Gemini free endpoints, updated 3 Dec 2026](https://freeinference.dev/free-gemini-api/)
- [cors.dev browser CORS survey, 26 Oct 2026](https://cors.dev/guides/free-ai-api)
- [Capvoy: how to get a Gemini API key](https://www.capvoy.com/guides/gemini-api-key) (paths verified July 2026)
- [Google forum: EEA users and BYOK](https://discuss.ai.google.dev/t/gemini-api-terms-eea-users-and-consumers-bringing-their-own-api-key-to-a-third-party-app/203827)
- [web-llm#753, iOS 26 Safari tab crashes](https://github.com/mlc-ai/web-llm/issues/753)


---

## OpenRouter verification (Dec 3)

Follow-up research, 3 December 2026, Europe/Vienna. Live catalog queried with `curl https://openrouter.ai/api/v1/models` (HTTP 200, 468 models). CORS preflight tested from this box with `Origin: https://joseph-kya.github.io`. Official docs re-read the same day. No Mac access. Rankings below are by catalog size/family and advertised features, **not** by a Flipwise quiz/chat eval (that remains unverified).

### A. Live free and zero-priced models

Filter used:

- **`:free` suffix** — these are the official free variants, subject to the free-model request caps in §C. Twelve IDs in the live catalog.
- **Zero prompt and zero completion price without `:free`** — three IDs: `openrouter/free` (the official free-model router) and two Google Lyria music-preview models, which are not useful for quiz or card chat. Official collection FAQ: IDs ending in `:free` do not require a credit purchase; other $0 models "can still require a funded account."

`supported_parameters` is the catalog field used for structured output and tools. `response_format` and/or `structured_outputs` = schema/JSON mode advertised. `tools` and/or `tool_choice` = tool calling advertised. This is what the router *claims*, not a guarantee that every upstream provider honours JSON mode perfectly.

| Model ID | Context | `response_format` / `structured_outputs` | Tools | Catalog size / family (from model description) | Fit |
|---|---|---|---|---|---|
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 1,000,000 | No / No | Yes | 550B total, **55B active**, hybrid Transformer-Mamba MoE. Frontier reasoning / orchestration. | Strongest free chat candidate. Weaker official hook for strict MCQ JSON (no `response_format` in the catalog). |
| `baidu/ernie-5.5-flash-preview:free` | 1,024,000 | Yes / Yes | Yes | 280B total (OpenRouter collection copy: 14B active). Knowledge work, coding, agents. **Preview.** | Strong for both quiz JSON and tutoring chat. Preview = may change. |
| `nvidia/nemotron-3.5-super-vl:free` | 1,000,000 | Yes / Yes | Yes | 120B total, **12B active**, multimodal (text, images, documents, video). | Best large model that also advertises structured output. Good for quizzes; also chat, including over screenshots of slides. |
| `google/gemma-4-31b-it:free` | 262,144 | Yes / No | Yes | Google DeepMind, **30.7B dense** instruct, multimodal, configurable thinking. Max output 32,768. | Known official Google family, good instruction following, JSON mode advertised. |
| `google/gemma-4-26b-a4b-it:free` | 262,144 | Yes / No | Yes | 25.2B total, **3.8B active** MoE; description says "near-31B quality." Multimodal. Max output 32,768. | Slightly cheaper compute sibling of 31B; still has `response_format`. |
| `particle-ai/particle-1:free` | 1,048,576 | Yes / Yes | Yes | Post-trained on DeepSeek V4.1 Flash; described as a token-efficient **coding** model. | JSON mode is advertised, but the family is software-engineering, not tutoring. |
| `nvidia/nemotron-3.5-lightning:free` | 1,000,000 | No / No | Yes | 30B total, **3B active**. High-throughput agents. | Smaller Nemotron; no catalog JSON mode. |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 256,000 | No / No | Yes | 30B-A3B multimodal "perception and context sub-agent." | Perception model, not a first choice for MCQ JSON or tutoring chat. |
| `recursive/flint-v1.1:free` | 262,144 | Yes / No | Yes | 39.8B total, **~2.5B active**, coding agents. Reasoning is **mandatory**. | Coding-specialized; mandatory reasoning burns tokens on a 50 RPD budget. `~recursive/flint-latest:free` is only an alias that redirects here. |
| `liquid/lfm-3-1.7b:free` | 262,144 | Yes / Yes | Yes | **1.7B** text model, post-trained for agents, tools, and structured outputs. Reasoning mandatory. Catalog: "Prompts and outputs may be retained and used to train Liquid models." | Has the right API flags, but far smaller than the others. Privacy note on training. |
| `scaledown/toolcall:free` | 1,000,000 | No / No | Yes (only) | Constrained to return a single tool call, **never text**. | Unusable for quizzes or chat. |
| `openrouter/free` | 200,000 | Yes / Yes | Yes | Official router: "selects free models at random from the models available," with some filtering. Not a single model. | Convenient fallback, quality and JSON reliability vary by whichever model is picked. Still counts toward the same `:free` daily cap if it lands on a `:free` variant. |

Zero-priced but not for this product: `google/lyria-3-clip-preview` and `google/lyria-3-pro-preview` (text/image → audio music models).

#### Ranked 5 for (a) multiple-choice quiz JSON generation

Criterion: advertised `response_format` or `structured_outputs` first (so the app can ask for a JSON schema of questions/choices/correct index), then parameter count / family fit for instruction-following and study content, not coding-only. **No quiz benchmark was run.**

1. **`nvidia/nemotron-3.5-super-vl:free`** — 12B active / 120B, both JSON flags, general multimodal, 1M context. Best combination of size and schema support.
2. **`baidu/ernie-5.5-flash-preview:free`** — 14B-active-class / 280B, both JSON flags, described for knowledge work. Preview status is the caveat.
3. **`google/gemma-4-31b-it:free`** — 30.7B *dense* official instruct model, `response_format` yes. All parameters active, which is why it sits above the 26B MoE sibling for schema following.
4. **`google/gemma-4-26b-a4b-it:free`** — same family, `response_format` yes, 3.8B active. Sensible quiz default if 31B is slow or capacity-limited.
5. **`particle-ai/particle-1:free`** — has both JSON flags and a huge context, but it is a coding model. Use if the Google/NVIDIA/ERNIE options are down; expect to validate JSON.

Not in the top five despite raw size: **Nemotron 3 Ultra** (no `response_format` in the catalog — do not rely on it for schema-strict MCQs without your own parser and retries). Flint and LFM3 are smaller or coding-specialized. `openrouter/free` is a fine *router* fallback, not a stable quiz model.

#### Ranked 5 for (b) chat over provided card text

Criterion: general-language / reasoning size, long enough context to hold a pile of cards, ability to actually generate text. JSON mode is optional here. **No tutoring eval was run.**

1. **`nvidia/nemotron-3-ultra-550b-a55b:free`** — largest free model (55B active / 550B), 1M context, official collection's most-used free model (usage, not a quality score). Best raw chat candidate.
2. **`baidu/ernie-5.5-flash-preview:free`** — knowledge-work positioning, 1M context, 14B-active-class. Preview caveat.
3. **`nvidia/nemotron-3.5-super-vl:free`** — 12B active, 1M context, can also read images of notes or slides pasted into chat.
4. **`google/gemma-4-31b-it:free`** — 30.7B dense official instruct, 256K context (enough for a large deck's retrieved cards; maybe not an entire course pasted raw).
5. **`google/gemma-4-26b-a4b-it:free`** — same family, lighter, same 256K window.

Particle, Flint, and Lightning were left out as coding- or throughput-specialized and smaller-active. For Flipwise settings, a reasonable default pair is Super VL or Gemma 4 31B for quizzes (JSON flags) and Ultra or ERNIE for chat, with `openrouter/free` as an automatic fallback.

### B. OAuth PKCE — official flow, GitHub Pages, taps, storage

Source unless noted: [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth).

#### Exact URLs and parameters

**Authorize (GET, browser redirect):**

```
https://openrouter.ai/auth?callback_url=<YOUR_SITE_URL>&code_challenge=<CODE_CHALLENGE>&code_challenge_method=S256
```

Required: `callback_url`, `code_challenge`, `code_challenge_method=S256`. `code_challenge` is the base64url encoding of the SHA-256 hash of a random `code_verifier`. Generate a new verifier per attempt and "keep it until the user returns to your callback, for example in `sessionStorage` or your server-side session. Never put it in a URL."

Optional query params (official table):

| Param | Official effect |
|---|---|
| `key_label` | Prefills the label of the API key that will be created. |
| `workspace_id` | Preselects a workspace; the user can still change it. |
| `required_workspace_id` | Locks the workspace. |
| `limit` | Prefills the new key's credit limit in US dollars (positive amount below 1,000,000, at most two decimal places, e.g. `25` or `12.50`). **The user can still change the limit.** |
| `expiration` | Prefills expiry: `1-hour`, `1-day`, `7-days`, `30-days`, `90-days`, `180-days`, `1-year`, or `never`. **The user can still change the expiry.** |
| `state` | Echoed back on the callback for CSRF matching. Not returned if the user denies, or in headless mode. |

"If `limit` or `expiration` is missing or invalid, the form uses its default for that field, and the other parameter still applies. **The defaults are no credit limit and no expiry.**"

**Callback:** after the user logs in and authorizes, OpenRouter redirects to `callback_url` with a `code` query parameter. Official extraction: `new URLSearchParams(window.location.search).get('code')`. The code is **single-use and expires after 10 minutes**.

Hosted apps must use an `https://` callback. Localhost (any port) is also allowed. Headless mode (omit `callback_url`) shows the code on screen for paste — that *is* copy-paste, so Flipwise should not use it.

**Key exchange (POST):**

```
POST https://openrouter.ai/api/v1/auth/keys
Content-Type: application/json

{ "code": "<CODE_FROM_QUERY_PARAM>", "code_verifier": "<CODE_VERIFIER>", "code_challenge_method": "S256" }

→ { "key": "sk-or-..." }
```

Official docs' `fetch` example uses only `Content-Type` (no `Authorization` header). Error codes: `400` invalid method, `403` invalid or expired code/verifier, `405` if not POST over HTTPS.

No client ID or app pre-registration is required in the official guide. The official skill page says the same: "No client registration, no backend, no secrets required." Source: [openrouter-oauth skill](https://openrouter.ai/skills/openrouter-oauth).

#### Can a static GitHub Pages PWA use this?

**Technically yes, with caveats.**

1. **Callback URL.** Official docs: "Use an `https://` callback URL for hosted apps." And: "When moving to production, replace the localhost callback URL with a public URL (your project website or a **GitHub repo link**)." A Pages URL such as `https://joseph-kya.github.io/flipwise/` is an HTTPS public site URL. OpenRouter's own live OAuth demo is itself on GitHub Pages: [openrouterteam.github.io/sign-in-with-openrouter](https://openrouterteam.github.io/sign-in-with-openrouter) (linked from the official skill).
2. **SPA path caveat (implementation, not a CORS issue).** Official code reads `window.location.search`. The callback must be a path GitHub Pages actually serves (the app root, e.g. `https://joseph-kya.github.io/flipwise/` or `.../flipwise/index.html`). A pretty path like `/flipwise/oauth/callback` will 404 on vanilla Pages unless a `404.html` SPA fallback exists. Use a same-tab redirect (`window.location.href`), not a new tab or popup, because the verifier lives in **that tab's** `sessionStorage`. After exchange, strip `?code=` from the URL (`history.replaceState`), as the official skill recommends.
3. **CORS on the exchange endpoint — tested 3 Dec 2026.** From this box, `OPTIONS https://openrouter.ai/api/v1/auth/keys` with `Origin: https://joseph-kya.github.io`, `Access-Control-Request-Method: POST`, and `Access-Control-Request-Headers: content-type` returned **204** with:

   - `access-control-allow-origin: *`
   - `access-control-allow-methods: GET,OPTIONS,PATCH,DELETE,POST,PUT`
   - `access-control-allow-headers` including `Content-Type` and `Authorization`

   The same 204 / `ACAO: *` result was observed for `OPTIONS /api/v1/chat/completions` (POST, `authorization, content-type`) and `OPTIONS /api/v1/key` (GET, `authorization`). A static Pages PWA can exchange the code and later call chat completions and the usage endpoint from the browser. No `Access-Control-Allow-Credentials` header was present; that is fine, because the documented exchange does not depend on cookies.

#### Does the user need an existing account? Does Sign in with Google work?

Official OAuth: "Your user will be prompted to **log in to OpenRouter and authorize your app.**" Official Learn (updated 17 Nov 2026): "Everything in OpenRouter starts with an account. To create one, go to openrouter.ai, click Sign up, **pick any sign-in method on the page**, and follow the prompts." Source: [Create an account and sign in](https://learn.openrouter.ai/courses/what-is-openrouter/create-an-account). First-time users can create the account *during* the OAuth redirect; they do not have to mint a key by hand first.

**Sign in with Google is not named on the official docs pages fetched today.** Learn only says "any sign-in method on the page." A static fetch of `https://accounts.openrouter.ai/sign-in` and `/sign-up` (Clerk-hosted) did not include provider button labels; those are loaded by JavaScript. Third-party writeups describe Google, GitHub, email, and others. **Unverified from official docs in this run.** Do not put "Sign in with Google" on a Flipwise button until someone confirms the live widget. The Flipwise button should say "Connect OpenRouter"; the provider choice happens on OpenRouter's page.

#### Is it truly one tap? (tap count)

Official marketing line: "users connect in **one click** and your app never handles their OpenRouter password." That means no key copying and no password shared with Flipwise, **not** that a brand-new user finishes in a single tap.

No live UI walkthrough was done here (no login). Counts below are inferred from official steps plus typical Clerk onboarding and **must be treated as unverified exact counts**.

| User | Likely taps / screens | Copy a key? |
|---|---|---|
| New to OpenRouter | Tap Connect in Flipwise → sign-in method on OpenRouter → Google/GitHub/email consent (if that provider is shown) → possible first-run legal / account-type screens (reported by third parties, not in official OAuth docs) → **authorize the app** → automatic redirect back. Several taps, not one. | No, if the HTTPS callback + exchange succeeds. |
| Has an account, signed out | Connect → sign in → authorize → back. Still more than one tap. | No. |
| Already signed in to OpenRouter in that browser | Connect → authorize (whether this screen is skipped on repeat is **unverified**) → back. This is the only case that might feel like "one tap." | No. |
| Returning to Flipwise with a key already stored | No OAuth. Just use the stored key. | No. |

Headless mode is the path that *does* require copying a code; Flipwise should not use it.

#### Issued key: limit and expiration

Yes, configurable as **prefills only**, via `limit` and `expiration` on the authorize URL. The user can change both. Defaults, if omitted: **no credit limit and no expiry.** Flipwise can suggest e.g. `expiration=90-days` and a low `limit` so a leaked key cannot spend much, but it cannot force those values.

#### Official rules on storing the key client-side (quoted)

From [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth), Step 3:

> "Use the API key to make OpenRouter requests. It is a secret that can spend the user’s credits until they revoke it. **Store it encrypted in a server-side database, or in the OS keychain on desktop and mobile. Never persist it in browser-side storage such as `localStorage`, `sessionStorage`, IndexedDB, or cookies readable by JavaScript: any script running on your origin can read them.** Keep it out of URLs and logs."

The `code_verifier` (not the key) *is* allowed in `sessionStorage` for the few minutes of the redirect.

**Conflict to flag:** the official [openrouter-oauth skill](https://openrouter.ai/skills/openrouter-oauth) for browser apps, which advertises "no backend," tells implementers to "Store `key` in `localStorage`" and even ships sample code that does so, plus a live GitHub Pages demo. That skill contradicts the security paragraph on the docs page. For a static Pages PWA there is no OS keychain and no server unless Flipwise uses Firebase as a sealed store. Anyone implementing "Connect OpenRouter" on Pages is choosing between following the docs (needs a backend or device keychain) and following OpenRouter's own browser skill (localStorage, which the docs forbid). This should be an explicit design decision, and the UI should let the user disconnect/revoke.

### C. Current free-tier limits (official, 3 Dec 2026)

Source: [API credit and rate limits](https://openrouter.ai/docs/api_reference/limits), confirmed in [FAQ](https://openrouter.ai/docs/faq) and [Pricing](https://openrouter.ai/pricing).

Applies when the model ID ends in `:free`. Caps are **per account**, not per key or per model ("Making additional accounts or API keys will not affect your rate limits, as we govern capacity globally"). Daily counter resets at **UTC midnight**.

| Credits purchased (all time) | Requests per minute | Requests per day |
|---|---|---|
| Less than 10 | **20** | **50** |
| At least 10 | **20** | **1,000** |

Further official nuances:

- The higher daily ceiling is granted starting **one credit below** the table threshold, "currently **9 credits**," to absorb rounding and top-up fees.
- [Pricing](https://openrouter.ai/pricing): "Failed attempts count toward that daily cap, and a negative balance blocks free models until you add credits."
- FAQ: "These models have low rate limits (50 requests per day total) and are usually not suitable for production use." New users also get "a small free allowance" — **amount not specified.**
- Remaining quota: `GET https://openrouter.ai/api/v1/key` → `free_model_daily_requests: { limit, remaining, used }`. The per-minute cap is **not** reported there. On a free-model 429, `X-RateLimit-*` headers are present.

Buying credits has a 5.5% fee ($0.80 minimum), per the FAQ (unchanged from the earlier brief).

### D. Unverified in this follow-up

- Quality of any free model for Flipwise MCQs or tutoring (rankings are size/family/API-flag judgements only).
- Whether every provider behind a catalog `response_format` flag actually honours JSON schema mode.
- Exact tap counts and whether first-run legal / account-type / payment-later screens still appear.
- Whether a signed-in returning user skips the authorize screen.
- Official, current list of SSO providers (Google included) on the live Clerk widget.
- How a Flipwise service worker might interfere with the `?code=` return URL (not tested).
- The dollar amount of the "small free allowance" for new users.

### E. Sources for this section

- Live catalog: `GET https://openrouter.ai/api/v1/models` (3 Dec 2026)
- [OAuth PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth)
- [openrouter-oauth skill](https://openrouter.ai/skills/openrouter-oauth) and its [GitHub Pages demo](https://openrouterteam.github.io/sign-in-with-openrouter)
- [API credit and rate limits](https://openrouter.ai/docs/api_reference/limits)
- [FAQ](https://openrouter.ai/docs/faq)
- [Pricing](https://openrouter.ai/pricing)
- [Free models collection](https://openrouter.ai/collections/free-models)
- [Create an account and sign in](https://learn.openrouter.ai/courses/what-is-openrouter/create-an-account) (updated 17 Nov 2026)
- CORS preflight tests against `/api/v1/auth/keys`, `/api/v1/chat/completions`, and `/api/v1/key` with `Origin: https://joseph-kya.github.io` (3 Dec 2026, this box)
