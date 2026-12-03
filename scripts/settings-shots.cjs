#!/usr/bin/env node
const http = require('http');
const fs = require('fs');
const path = require('path');

const pwPath =
  process.env.PLAYWRIGHT_PATH ||
  '/Users/josephkyamakya/.npm/_npx/41b79885fbdb2a18/node_modules/playwright';
const { chromium } = require(pwPath);

const DIST = path.resolve('/Users/josephkyamakya/code/flipwise-settings/dist');
const OUT = path.resolve('/Users/josephkyamakya/.t3/scratch/settings-shots');

const MIME = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rel = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'index.html';
      const full = path.join(DIST, rel);
      fs.readFile(full.startsWith(DIST) ? full : '', (err, data) => {
        if (err) return res.writeHead(404).end();
        res
          .writeHead(200, {
            'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
          })
          .end(data);
      });
    });
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }),
    );
  });
}

async function seedBrowser(page) {
  await page.route('https://openrouter.ai/api/v1/models', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: 'google/gemma-4-31b-it:free',
            name: 'Google: Gemma 4 31B (free)',
            supported_parameters: ['structured_outputs'],
          },
          {
            id: 'google/gemma-4-26b-a4b-it:free',
            name: 'Google: Gemma 4 26B A4B (free)',
            supported_parameters: ['structured_outputs'],
          },
          {
            id: 'nvidia/nemotron-3.5-super-vl:free',
            name: 'NVIDIA: Nemotron 3.5 Super VL (free)',
            supported_parameters: ['structured_outputs'],
          },
        ],
      }),
    }),
  );

  await page.route('https://generativelanguage.googleapis.com/v1beta/models**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        models: [
          {
            name: 'models/gemini-3.8-flash',
            displayName: 'Gemini 3.8 Flash',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-3.5-flash-lite',
            displayName: 'Gemini 3.5 Flash Lite',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      }),
    }),
  );

  await page.evaluate(async () => {
    localStorage.setItem('flipwise.onboarded.v1', '1');
    localStorage.setItem(
      'flipwise.appearance.v1',
      JSON.stringify({
        theme: 'dark',
        motion: 'full',
        gradientSurfaces: true,
        gradientMotion: 'animated',
        gradientPalette: 'ocean',
      }),
    );

    const todayUtc = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    await new Promise((resolve, reject) => {
      const req = indexedDB.open('flipwise-ai', 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('local'))
          req.result.createObjectStore('local');
        if (!req.result.objectStoreNames.contains('vectors'))
          req.result.createObjectStore('vectors', { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('local', 'readwrite');
        const store = tx.objectStore('local');
        store.put('sk-or-test-key-123456', 'key:openrouter');
        store.put('AIza-test-gemini-123456', 'key:gemini');
        // Seed old pre-auto saved state to verify one-shot migration in real browser!
        store.put(
          {
            enabled: true,
            embeddings: true,
            provider: 'gemini',
            models: {},
            migrated: ['lite-to-automatic'],
          },
          'settings',
        );
        store.put({ day: todayUtc, count: 4 }, 'usage:openrouter:all');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  });
}

async function capture(browser, url, { name, hash, width, height, waitFor }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const page = await ctx.newPage();
  await page.goto(url);
  await seedBrowser(page);
  await page.goto(`${url}${hash}`);
  await page.waitForSelector(waitFor, { timeout: 15000 });
  await page.waitForTimeout(600);

  const metrics = await page.evaluate(() => {
    const groups = Array.from(document.querySelectorAll('.settings-page .group')).map((g) => {
      const r = g.getBoundingClientRect();
      const s = getComputedStyle(g);
      return {
        x: Math.round(r.x),
        width: Math.round(r.width),
        radius: s.borderRadius,
      };
    });
    const combos = Array.from(document.querySelectorAll('button[role="combobox"]')).map((b) =>
      b.getAttribute('aria-label'),
    );
    const titles = Array.from(document.querySelectorAll('.settings-page .row-title')).slice(0, 5).map((t) => {
      const s = getComputedStyle(t);
      return { text: t.textContent, size: s.fontSize, weight: s.fontWeight };
    });
    const subs = Array.from(document.querySelectorAll('.settings-page .row-sub')).slice(0, 5).map((t) => {
      const s = getComputedStyle(t);
      return { text: t.textContent?.slice(0, 40), size: s.fontSize, weight: s.fontWeight };
    });
    const smallTargets = Array.from(
      document.querySelectorAll('.settings-page button, .settings-page a, .settings-page input'),
    )
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, text: (el.textContent || '').trim().slice(0, 30), h: Math.round(r.height), w: Math.round(r.width) };
      })
      .filter((t) => t.w > 0 && t.h > 0 && t.h < 44 && !t.text.includes('Import with your AI'));
    const overflow = document.documentElement.scrollWidth > window.innerWidth;
    return { groups, combos, titles, subs, smallTargets, overflow };
  });

  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await ctx.close();
  console.log(JSON.stringify({ name, file, ...metrics }));
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { server, url } = await serve();
  const browser = await chromium.launch();
  try {
    const targets = [
      { key: 'settings-root', hash: '#/settings', waitFor: '.settings-root .group-row' },
      { key: 'settings-ai', hash: '#/settings/ai', waitFor: 'button[role="combobox"][aria-label^="Chat:"]' },
      { key: 'settings-appearance', hash: '#/settings/appearance', waitFor: '.preview-group' },
    ];
    for (const t of targets) {
      await capture(browser, url, { name: `${t.key}-390`, hash: t.hash, width: 390, height: 844, waitFor: t.waitFor });
      await capture(browser, url, { name: `${t.key}-1280`, hash: t.hash, width: 1280, height: 800, waitFor: t.waitFor });
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
