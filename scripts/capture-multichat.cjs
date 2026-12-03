#!/usr/bin/env node
/**
 * Captures multi-chat screenshots at 390×844 (chat-list-390.png) and 1280×900 (chat-1280.png).
 *
 *   npm run dev
 *   PLAYWRIGHT_PATH=/path/to/playwright node scripts/capture-multichat.cjs [--url http://127.0.0.1:4411/] [--out ~/.t3/scratch/multichat-shots]
 */
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const BASE = (arg('url', 'http://127.0.0.1:4411/') + '/').replace(/\/+$/, '/');
const OUT = arg('out', path.join(os.homedir(), '.t3', 'scratch', 'multichat-shots'));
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
        {
          id: 'c1',
          front: 'Define $\\lim_{n\\to\\infty} a_n = L$',
          back: 'For every $\\varepsilon > 0$ there is $N$ with $|a_n - L| < \\varepsilon$ for all $n \\ge N$.',
        },
        {
          id: 'c2',
          front: 'What is a Cauchy sequence?',
          back: 'For every $\\varepsilon > 0$ there is $N$ such that $|a_n - a_m| < \\varepsilon$ for all $n, m \\ge N$.',
        },
        {
          id: 'c3',
          front: 'Is every convergent sequence bounded?',
          back: 'Yes.',
        },
      ],
    },
  ],
};

function buildSeedStore() {
  const now = Date.now();
  const limitSource = {
    id: 'analysis-1/sequences/c1',
    href: '#/practice/card/analysis-1%2Fsequences%2Fc1',
    title: 'Define $\\lim_{n\\to\\infty} a_n = L$',
    text: 'For every epsilon > 0 there is N...',
    kind: 'card',
  };
  const cauchySource = {
    id: 'analysis-1/sequences/c2',
    href: '#/practice/card/analysis-1%2Fsequences%2Fc2',
    title: 'What is a Cauchy sequence?',
    text: 'Terms get arbitrarily close to each other.',
    kind: 'card',
  };
  return {
    version: 1,
    activeId: 'thread-limits',
    threads: [
      {
        id: 'thread-limits',
        title: 'How does the epsilon-N definition of a limit work?',
        createdAt: now - 15 * 60_000,
        updatedAt: now - 12 * 60_000,
        turns: [
          {
            question: 'How does the epsilon-N definition of a limit work?',
            text:
              'A sequence $(a_n)$ converges to $L$ when for **every** tolerance $\\varepsilon > 0$, you can pick a threshold $N \\in \\mathbb{N}$ after which every term stays within $\\varepsilon$ of $L$ [1]:\n\n$$\\forall \\varepsilon > 0\\ \\exists N \\in \\mathbb{N}\\ \\forall n \\ge N:\\ |a_n - L| < \\varepsilon$$\n\nThink of it as a challenge: no matter how tight the band $(L - \\varepsilon, L + \\varepsilon)$ is, the tail of the sequence eventually lives inside it forever.',
            sources: [limitSource],
            status: 'done',
            model: 'gemini-3.8-flash',
            provider: 'gemini',
          },
        ],
      },
      {
        id: 'thread-cauchy',
        title: 'Why is every Cauchy sequence in R convergent?',
        createdAt: now - 26 * 3_600_000,
        updatedAt: now - 26 * 3_600_000,
        turns: [
          {
            question: 'Why is every Cauchy sequence in R convergent?',
            text: 'Because $\\mathbb{R}$ is complete: every Cauchy sequence is bounded, has a convergent subsequence by Bolzano–Weierstrass, and the Cauchy condition forces the whole sequence to share that limit [1].',
            sources: [cauchySource],
            status: 'done',
            model: 'gemini-3.8-flash',
            provider: 'gemini',
          },
        ],
      },
      {
        id: 'thread-bounded',
        title: 'Counterexample for a bounded sequence that does not converge',
        createdAt: now - 4 * 86_400_000,
        updatedAt: now - 4 * 86_400_000,
        turns: [
          {
            question: 'Counterexample for a bounded sequence that does not converge',
            text: 'Take $a_n = (-1)^n$. It stays inside $[-1, 1]$, so it is bounded, but it alternates between $-1$ and $1$ and never settles on a single limit.',
            sources: [],
            status: 'done',
            model: 'gemini-3.8-flash',
            provider: 'gemini',
          },
        ],
      },
    ],
  };
}

async function seed(page) {
  const chatStore = buildSeedStore();
  await page.goto(`${BASE}manifest.webmanifest`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async ({ subject, chatStore }) => {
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
    await put(
      app,
      'decks',
      { subjects: [subject], media: {}, packageName: 'Capture', notes: 3, revlog: [], warnings: [] },
      'imported',
    );
    app.close();
    const ai = await open('flipwise-ai', 2, [['local'], ['vectors', { keyPath: 'id' }]]);
    await put(ai, 'local', 'mock-key-for-screenshots', 'key:gemini');
    await put(ai, 'local', { enabled: true, provider: 'gemini', models: {} }, 'settings');
    ai.close();
    localStorage.clear();
    localStorage.setItem('flipwise.onboarded.v1', '1');
    localStorage.setItem('flipwise.chat:#/practice/chat/analysis-1', JSON.stringify(chatStore));
    sessionStorage.clear();
  }, { subject, chatStore });
}

async function settle(page) {
  await page
    .waitForFunction(() => document.documentElement.dataset.practiceBg === 'on', null, { timeout: 5000 })
    .catch(() => {});
  await page.waitForTimeout(450);
}

async function checkLayout(page, label) {
  const report = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const targets = Array.from(
      document.querySelectorAll('.chat-top-btn, .chat-thread-select, .chat-thread-delete'),
    )
      .filter((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && rect.width > 0 && rect.height > 0;
      })
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          cls: el.className,
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        };
      });
    return { overflow, targets };
  });
  const badTargets = report.targets.filter((t) => t.h < 44 || t.w < 44);
  console.log(`[${label}] overflow=${report.overflow}px, targets=${report.targets.length}, under44=${badTargets.length}`);
  if (report.overflow > 0) throw new Error(`${label}: horizontal overflow ${report.overflow}px`);
  if (badTargets.length) throw new Error(`${label}: targets under 44px: ${JSON.stringify(badTargets)}`);
}

(async () => {
  const browser = await chromium.launch();
  try {
    // 390px mobile: open the compact past-chats list so it's visible with the chat & floating composer.
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await seed(page);
      await page.goto(`${BASE}#/practice/chat/analysis-1`, { waitUntil: 'networkidle' });
      const toggle = page.locator('.chat-threads-toggle');
      await toggle.waitFor({ timeout: 20000 });
      await settle(page);
      await toggle.click();
      await page.locator('.chat-threads-panel').waitFor({ state: 'visible', timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      await checkLayout(page, 'chat-list-390');
      await page.screenshot({ path: path.join(OUT, 'chat-list-390.png') });
      await context.close();
    }

    // 1280px desktop: sidebar past-chats list visible beside the active conversation + floating composer.
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await seed(page);
      await page.goto(`${BASE}#/practice/chat/analysis-1`, { waitUntil: 'networkidle' });
      await page.locator('.chat-threads-panel').waitFor({ state: 'visible', timeout: 20000 });
      await settle(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(250);
      await checkLayout(page, 'chat-1280');
      await page.screenshot({ path: path.join(OUT, 'chat-1280.png') });
      await context.close();
    }

    console.log(`Screenshots written to ${OUT}`);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
