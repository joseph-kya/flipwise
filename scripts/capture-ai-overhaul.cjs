#!/usr/bin/env node
/**
 * Screenshots of the AI overhaul with a mocked Gemini (no real key, no network to Google).
 *
 *   npm run dev                       # serves http://127.0.0.1:4411
 *   node scripts/capture-ai-overhaul.cjs [--url http://127.0.0.1:4411/] [--out artifacts/ai-overhaul]
 *
 * Captures, at 390×844 and 1280×900:
 *   chat-top-<w>.png      the header on the gradient (back pill, title, scope, intro line)
 *   chat-<w>.png          scrolled to the end: the citation chip clear of the composer
 *   chat-formula-<w>.png  the long display formula, scrolled a little, fade edges visible
 *   chat-full-<w>.png     the whole conversation (wrapping text, inline and display math)
 *   testme-<w>.png    Test me after "Check my answer": question, card answer and AI feedback,
 *                     all with rendered math, before rating
 *   testme-error-<w>.png  the same with the AI call failing (clear error, no skip)
 *
 * Seeds a small Analysis deck and AI settings straight into IndexedDB, marks onboarding done,
 * and answers every generativelanguage.googleapis.com request from the mocks below.
 * Playwright: set PLAYWRIGHT_PATH if `require('playwright')` doesn't resolve.
 */
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs');
const path = require('path');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const BASE = (arg('url', 'http://127.0.0.1:4411/') + '/').replace(/\/+$/, '/');
const OUT = arg('out', 'artifacts/ai-overhaul');
fs.mkdirSync(OUT, { recursive: true });

const subject = {
  id: 'analysis-1',
  name: 'Analysis 1',
  total: 3,
  lectures: [
    {
      id: 'sequences',
      title: 'Sequences and limits',
      cards: [
        { id: 'c1', front: 'Define $\\lim_{n\\to\\infty} a_n = L$', back: 'For every $\\varepsilon > 0$ there is $N$ with $|a_n - L| < \\varepsilon$ for all $n \\ge N$.' },
        { id: 'c2', front: 'What is an even function?', back: '$f(-x) = f(x)$ for all $x$.' },
        { id: 'c3', front: 'Is every convergent sequence bounded?', back: 'Yes.' },
      ],
    },
  ],
};

const answer = [
  'Real analysis is the part of maths that makes calculus **rigorous**: it asks *why* limits, derivatives and integrals behave the way you were taught, and proves it from the axioms of $\\mathbb{R}$ [1].',
  '',
  'The central idea is the limit. A sequence $(a_n)$ converges to $L$ when',
  '',
  '$$\\forall \\varepsilon > 0\\ \\exists N \\in \\mathbb{N}\\ \\forall n \\ge N:\\ |a_n - L| < \\varepsilon,$$',
  '',
  'and almost everything else (continuity, derivatives, series) is built on that. Here is a deliberately long formula to show it scrolls inside the bubble instead of overflowing:',
  '',
  '$$\\sum_{k=0}^{\\infty} \\frac{f^{(k)}(a)}{k!}(x-a)^k = f(a) + f\'(a)(x-a) + \\frac{f\'\'(a)}{2!}(x-a)^2 + \\frac{f\'\'\'(a)}{3!}(x-a)^3 + \\frac{f^{(4)}(a)}{4!}(x-a)^4 + \\cdots$$',
  '',
  '- **Sequences and series**: when does $\\sum a_n$ converge?',
  '- **Continuity**: $\\lim_{x\\to a} f(x) = f(a)$',
  '- **Differentiation and integration**, done properly.',
  '',
  'Averyveryverylongwordwithoutanyspacesthatshouldwrapinsidethebubbleratherthanpushingitwider.',
].join('\n');

const grade = {
  verdict: 'partial',
  rating: 'hard',
  feedback: 'You have the idea of getting close to $L$, but the definition needs it for **every** $\\varepsilon > 0$: there is an $N$ with $|a_n - L| < \\varepsilon$ for all $n \\ge N$.',
};

async function mockGemini(page, { failGrade = false } = {}) {
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const url = route.request().url();
    if (/\/models(\?|$)/.test(url))
      return route.fulfill({
        json: {
          models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'].map((id) => ({
            name: `models/${id}`,
            displayName: id,
            supportedGenerationMethods: ['generateContent'],
          })),
        },
      });
    if (url.includes(':streamGenerateContent')) {
      const words = answer.split(/(?<=\s)/);
      const chunks = [];
      for (let i = 0; i < words.length; i += 6) chunks.push(words.slice(i, i + 6).join(''));
      const body = chunks
        .map((text) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`)
        .join('');
      await new Promise((r) => setTimeout(r, 300));
      return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body });
    }
    if (url.includes(':generateContent')) {
      if (failGrade) return route.fulfill({ status: 503, json: { error: { message: 'overloaded' } } });
      await new Promise((r) => setTimeout(r, 400));
      return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(grade) }] } }] } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

async function seed(page) {
  // A static file on the same origin: same IndexedDB and localStorage, but the app isn't running,
  // so it can't write its own first-run state over the seed (that race timed out Test me).
  await page.goto(`${BASE}manifest.webmanifest`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async ({ subject }) => {
    const open = (name, version, stores) =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open(name, version);
        r.onupgradeneeded = () => {
          for (const [store, options] of stores)
            if (!r.result.objectStoreNames.contains(store)) r.result.createObjectStore(store, options);
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    const put = (db, store, value, key) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    const app = await open('flipwise', 3, [['reviewLog'], ['decks'], ['sync']]);
    await put(app, 'decks', { subjects: [subject], media: {}, packageName: 'Capture', notes: 3, revlog: [], warnings: [] }, 'imported');
    app.close();
    const ai = await open('flipwise-ai', 2, [['local'], ['vectors', { keyPath: 'id' }]]);
    await put(ai, 'local', 'mock-key-for-screenshots', 'key:gemini');
    await put(ai, 'local', { enabled: true, provider: 'gemini', models: {} }, 'settings');
    ai.close();
    localStorage.setItem('flipwise.onboarded.v1', '1');
    sessionStorage.clear();
  }, { subject });
}

/** Waits for a screen's first control; reloads once (cold dev-server chunks), then explains. */
async function ready(page, locator, name) {
  try {
    await locator.waitFor({ timeout: 30000 });
  } catch {
    await page.reload({ waitUntil: 'networkidle' });
    try {
      await locator.waitFor({ timeout: 30000 });
    } catch (error) {
      const text = (await page.locator('body').innerText().catch(() => '')).slice(0, 400);
      throw new Error(`${name} did not open at ${page.url()}. Page text: ${text.replace(/\s+/g, ' ')}`, { cause: error });
    }
  }
}

/** Waits for the practice gradient to be fully in (white header text switches on after the fade). */
async function settle(page) {
  await page
    .waitForFunction(() => document.documentElement.dataset.practiceBg === 'on', null, { timeout: 4000 })
    .catch(() => console.warn('  (gradient backdrop not on: Gradients may be off in this profile)'));
  await page.waitForTimeout(400);
}

async function shoot(browser, width, height) {
  const tag = width;
  {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await mockGemini(page);
    await seed(page);
    await page.goto(`${BASE}#/practice/chat/analysis-1`, { waitUntil: 'networkidle' });
    const box = page.getByLabel('Ask a question');
    await ready(page, box, 'chat');
    await box.fill('what is analysis even about?');
    await box.press('Enter');
    await page.locator('.chat-answer-foot').first().waitFor({ timeout: 15000 });
    await settle(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `chat-top-${tag}.png`) });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `chat-${tag}.png`) });
    const formula = page.locator('.chat-reply .rt-math-scroll').last();
    await formula.evaluate((el) => {
      el.scrollLeft = 60;
      el.dispatchEvent(new Event('scroll'));
    });
    await formula.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.locator('.chat-answer').last().screenshot({ path: path.join(OUT, `chat-formula-${tag}.png`) });
    await page.screenshot({ path: path.join(OUT, `chat-full-${tag}.png`), fullPage: true });
    await context.close();
  }
  for (const failGrade of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await mockGemini(page, { failGrade });
    await seed(page);
    await page.goto(`${BASE}#/practice/test/analysis-1/sequences`, { waitUntil: 'networkidle' });
    const field = page.locator('.practice textarea').first();
    await ready(page, field, 'Test me');
    await field.fill('The terms get close to L eventually.');
    await page.getByRole('button', { name: /Check my answer/ }).click();
    await page.locator(failGrade ? '.ai-feedback.is-error' : '.ai-feedback.is-partial').waitFor({ timeout: 15000 });
    await settle(page);
    await page.screenshot({
      path: path.join(OUT, `testme${failGrade ? '-error' : ''}-${tag}.png`),
      fullPage: true,
    });
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [w, h] of [[390, 844], [1280, 900]]) {
      await shoot(browser, w, h);
      console.log(`captured ${w}px`);
    }
    console.log(`Screenshots in ${path.resolve(OUT)}`);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
