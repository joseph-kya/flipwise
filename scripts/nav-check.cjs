#!/usr/bin/env node
/**
 * Headless Playwright navigation & lifecycle regression check for Flipwise.
 *
 * Tests at 390x844 and 1280x800 (with both demo subjects and imported Anki/starter decks):
 *   - Tab switching (Today, Subjects, Progress, Settings)
 *   - Subject page, Quick quiz, Test me, Chat (full-screen modes), Study
 *   - Leaving each via its back/exit link, page.goBack(), and tab switching
 *   - visibilitychange (hidden -> visible) and pageshow (persisted: true) bfcache restore
 *   - Non-canonical / stripped hashes (#subjects, #/subjects/, #/study, #/practice, #/welcome, #/settings/appearance/)
 *   - Genuine unknown hash shows recoverable "Page not found" with working Today / Subjects actions
 *
 *   npm run build && node scripts/nav-check.cjs
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ||
    '/Users/josephkyamakya/.npm/_npx/41b79885fbdb2a18/node_modules/playwright',
);

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const STARTER_JSON = path.join(ROOT, 'public', 'starter', 'ai-robotics.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.join(DIST, rel);
      if (!full.startsWith(DIST)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(full, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(full);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function seed(page, pack) {
  await page.evaluate(async (starterPack) => {
    localStorage.setItem('flipwise.onboarded.v1', '1');
    localStorage.setItem(
      'flipwise.appearance.v1',
      JSON.stringify({
        theme: 'light',
        accent: 'blue',
        textSize: 'md',
        motion: 'full',
        gradientSurfaces: true,
        gradientMotion: 'still',
        gradientPalette: 'ocean',
        retention: 0.9,
        newPerDay: 20,
        reviewsPerDay: 200,
        pace: 'steady',
      }),
    );
    if (starterPack) {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('flipwise', 3);
        req.onupgradeneeded = () => {
          for (const name of ['reviewLog', 'decks', 'sync']) {
            if (!req.result.objectStoreNames.contains(name)) {
              req.result.createObjectStore(name);
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['decks'], 'readwrite');
        tx.objectStore('decks').put(
          {
            subjects: starterPack.subjects,
            media: {},
            packageName: starterPack.title,
            notes: 0,
            revlog: [],
            warnings: [],
          },
          'imported',
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }
  }, pack);
}

async function assertNoNotFound(page, label) {
  await page.waitForTimeout(180);
  const state = await page.evaluate(() => ({
    hash: location.hash,
    title: document.querySelector('.page-title')?.textContent?.trim() ?? '',
    hasNotFound: document.body.textContent?.includes('Page not found') ?? false,
    hasErrorBoundary: Boolean(document.querySelector('.error-boundary-card')),
    mainNonEmpty: (document.querySelector('#main')?.textContent?.trim().length ?? 0) > 0,
  }));
  if (state.hasNotFound || state.hasErrorBoundary || !state.mainNonEmpty) {
    throw new Error(`[FAIL] ${label}: ${JSON.stringify(state)}`);
  }
}

async function simulateVisibilityToggle(page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function simulateBfcacheRestore(page, nextHash) {
  await page.evaluate((h) => {
    if (h !== undefined) history.replaceState(history.state, '', h);
    const ev = new PageTransitionEvent('pageshow', { persisted: true });
    window.dispatchEvent(ev);
  }, nextHash);
}

async function clickTab(page, vpWidth, href) {
  const selector = vpWidth >= 768 ? `.topbar a[href="${href}"]` : `.tabbar a[href="${href}"]`;
  await page.waitForSelector(selector);
  await page.click(selector);
}

async function runSuiteForViewport(browser, baseUrl, vp, starterPack, useImported) {
  const tag = `${vp.name}/${useImported ? 'imported' : 'demo'}`;
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await seed(page, useImported ? starterPack : null);
    await page.goto(`${baseUrl}#/`, { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.home-stage');
    await assertNoNotFound(page, `${tag} initial Today`);

    // 1. Visit all 4 main tabs via actual UI clicks
    for (const [href, name] of [
      ['#/subjects', 'Subjects'],
      ['#/progress', 'Progress'],
      ['#/settings', 'Settings'],
      ['#/', 'Today'],
    ]) {
      await clickTab(page, vp.width, href);
      await assertNoNotFound(page, `${tag} tab -> ${name}`);
    }

    // 2. Open Subjects -> expand first subject -> Open subject page
    await clickTab(page, vp.width, '#/subjects');
    await page.waitForSelector('.subject-trigger');
    await page.click('.subject-trigger >> nth=0');
    await page.waitForSelector('.subject-open-link');
    await page.click('.subject-open-link');
    await page.waitForSelector('.subject-hero-surface');
    await assertNoNotFound(page, `${tag} subject page`);

    // Visibility toggle on Subject page
    await simulateVisibilityToggle(page);
    await assertNoNotFound(page, `${tag} subject page after visibilitychange`);

    // 3. Full-screen practice modes: Quick quiz, Test me, Chat
    const subjectHash = await page.evaluate(() => location.hash);
    const subjectId = useImported ? starterPack.subjects[0].id : 'analysis-1';
    const encodedId = encodeURIComponent(subjectId);

    for (const [entryLabel, modeUrl] of [
      ['Quick quiz', null],
      ['Test me', null],
      ['Chat', `#/practice/chat/${encodedId}`],
    ]) {
      if (modeUrl) {
        await page.goto(`${baseUrl}${modeUrl}`, { waitUntil: 'networkidle' });
      } else {
        await page.waitForSelector(`.practice-entry:has-text("${entryLabel}")`);
        await page.click(`.practice-entry:has-text("${entryLabel}")`);
      }
      await page.waitForSelector('.practice-header .back-link');
      await assertNoNotFound(page, `${tag} inside ${entryLabel}`);

      // Simulate tab hide/show & bfcache restore while inside full-screen practice
      await simulateVisibilityToggle(page);
      await assertNoNotFound(page, `${tag} ${entryLabel} after visibilitychange`);
      await simulateBfcacheRestore(page);
      await assertNoNotFound(page, `${tag} ${entryLabel} after bfcache pageshow`);

      // Leave via back/exit button
      await page.click('.practice-header .back-link');
      await page.waitForSelector('.subject-hero-surface');
      await assertNoNotFound(page, `${tag} exit ${entryLabel} via back-link`);

      // Re-enter and leave via browser goBack()
      if (modeUrl) {
        await page.goto(`${baseUrl}${modeUrl}`, { waitUntil: 'networkidle' });
      } else {
        await page.click(`.practice-entry:has-text("${entryLabel}")`);
      }
      await page.waitForSelector('.practice-header .back-link');
      await page.goBack();
      await page.waitForSelector('.subject-hero-surface');
      await assertNoNotFound(page, `${tag} exit ${entryLabel} via goBack()`);
    }

    // 4. Open Study from Subject page, leave via back link and via goBack()
    await page.click('.subject-hero-surface a.btn-primary');
    await page.waitForSelector('.back-link');
    await assertNoNotFound(page, `${tag} study from subject`);
    await page.click('.back-link');
    await page.waitForSelector('.subject-hero-surface');
    await assertNoNotFound(page, `${tag} exit study via back-link`);

    await page.click('.subject-hero-surface a.btn-primary');
    await page.waitForSelector('.back-link');
    await page.goBack();
    await page.waitForSelector('.subject-hero-surface');
    await assertNoNotFound(page, `${tag} exit study via goBack()`);

    // 5. Leave subject via Back link -> Subjects, then switch tabs
    await page.click('a.back-link[href="#/subjects"]');
    await page.waitForSelector('.subject-trigger');
    await assertNoNotFound(page, `${tag} exit subject -> Subjects`);
    await clickTab(page, vp.width, '#/');
    await page.waitForSelector('.home-stage');
    await assertNoNotFound(page, `${tag} tab back to Today`);

    // 6. Simulate bfcache restore to empty hash & to subject hash
    await simulateBfcacheRestore(page, '');
    await page.waitForSelector('.home-stage');
    await assertNoNotFound(page, `${tag} bfcache restore to empty hash`);

    await simulateBfcacheRestore(page, subjectHash);
    await page.waitForSelector('.subject-hero-surface');
    await assertNoNotFound(page, `${tag} bfcache restore to subject hash`);

    // 7. Edge / non-canonical / stripped hashes must resolve cleanly (never Page not found)
    for (const edgeHash of [
      '#subjects',
      '#/subjects/',
      '#/study',
      '#/study/',
      '#/practice',
      '#/practice/',
      '#/welcome',
      '#/settings/appearance/',
    ]) {
      await page.goto(`${baseUrl}${edgeHash}`, { waitUntil: 'networkidle' });
      await assertNoNotFound(page, `${tag} edge hash ${edgeHash}`);
    }

    // 8. Genuine unknown hash DOES show recoverable Page not found with Go to Today & Browse subjects
    await page.goto(`${baseUrl}#/definitely-unknown-route`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(180);
    const nf = await page.evaluate(() => ({
      title: document.querySelector('.page-title')?.textContent?.trim(),
      hasHomeBtn: Boolean(document.querySelector('a[href="#/"]')),
      hasSubjectsBtn: Boolean(document.querySelector('a[href="#/subjects"]')),
    }));
    if (nf.title !== 'Page not found' || !nf.hasHomeBtn || !nf.hasSubjectsBtn) {
      throw new Error(`[FAIL] ${tag} recoverable notFound check: ${JSON.stringify(nf)}`);
    }
    await page.click('.not-found-actions a[href="#/"]');
    await page.waitForSelector('.home-stage');
    await assertNoNotFound(page, `${tag} recover from notFound -> Today`);

    if (pageErrors.length > 0) {
      throw new Error(`[FAIL] ${tag} uncaught pageerror: ${pageErrors.join(' | ')}`);
    }
    console.log(`PASS  ${tag}`);
  } finally {
    await ctx.close();
  }
}

async function main() {
  if (!fs.existsSync(DIST)) {
    throw new Error('dist/ missing — run `npm run build` first.');
  }
  const starterPack = JSON.parse(fs.readFileSync(STARTER_JSON, 'utf8'));
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch({ headless: true });

  const viewports = [
    { name: '390x844', width: 390, height: 844 },
    { name: '1280x800', width: 1280, height: 800 },
  ];

  try {
    for (const vp of viewports) {
      await runSuiteForViewport(browser, baseUrl, vp, starterPack, false);
      await runSuiteForViewport(browser, baseUrl, vp, starterPack, true);
    }
    console.log('All navigation, exit, visibility, and bfcache checks passed.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
