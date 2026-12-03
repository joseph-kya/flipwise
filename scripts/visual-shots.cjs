#!/usr/bin/env node
/**
 * Headless Playwright screenshot & verification harness for FG-12 visual polish.
 *
 * Serves the built `dist/` folder over an ephemeral localhost port, captures
 * Home, Subjects, Subjects keyboard-focus, Subject page, Settings, Redo onboarding,
 * and the formerly broken double-encoded subject route at 390x844 and 1280x800
 * in light and dark themes into ~/.t3/scratch/visual-shots/.
 *
 *   npm run build && node scripts/visual-shots.cjs
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ||
    '/Users/josephkyamakya/.npm/_npx/41b79885fbdb2a18/node_modules/playwright',
);

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(os.homedir(), '.t3', 'scratch', 'visual-shots');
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

async function waitSettled(page) {
  await page.waitForTimeout(450);
  await page.evaluate(() => document.fonts?.ready);
}

async function seedAppState(page, theme, importedPack) {
  await page.evaluate(
    async ({ themeName, pack }) => {
      localStorage.setItem('flipwise.onboarded.v1', '1');
      localStorage.setItem(
        'flipwise.appearance.v1',
        JSON.stringify({
          theme: themeName,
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
      if (pack) {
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
              subjects: pack.subjects,
              media: {},
              packageName: pack.title,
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
    },
    { themeName: theme, pack: importedPack },
  );
}

async function run() {
  if (!fs.existsSync(DIST)) {
    throw new Error('dist/ does not exist — run `npm run build` first.');
  }
  fs.mkdirSync(OUT, { recursive: true });
  const starterPack = JSON.parse(fs.readFileSync(STARTER_JSON, 'utf8'));
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch({ headless: true });

  const viewports = [
    { name: '390x844', width: 390, height: 844 },
    { name: '1280x800', width: 1280, height: 800 },
  ];
  const themes = ['light', 'dark'];
  const shots = [];

  try {
    for (const vp of viewports) {
      for (const theme of themes) {
        const ctx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          deviceScaleFactor: 2,
          colorScheme: theme,
        });
        const page = await ctx.newPage();
        await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
        await seedAppState(page, theme, null);

        // 1. Home (Today)
        await page.goto(`${baseUrl}#/`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.home-stage');
        await waitSettled(page);
        const homeShot = path.join(OUT, `home-${vp.name}-${theme}.png`);
        await page.screenshot({ path: homeShot });
        shots.push(homeShot);

        // Check tap highlight & home invariants
        const homeCheck = await page.evaluate(() => {
          const btn = document.querySelector('.home-cta');
          const style = btn ? getComputedStyle(btn) : null;
          return {
            hasHomeStage: Boolean(document.querySelector('.home-stage')),
            hasDueList: Boolean(document.querySelector('.subject-trigger')),
            ctaHeight: btn ? btn.getBoundingClientRect().height : 0,
            tapHighlight: style ? style.getPropertyValue('-webkit-tap-highlight-color') : '',
            scrollOverflowX: document.documentElement.scrollWidth > window.innerWidth,
          };
        });
        if (!homeCheck.hasHomeStage || homeCheck.hasDueList || homeCheck.scrollOverflowX) {
          throw new Error(`Home check failed (${vp.name} ${theme}): ${JSON.stringify(homeCheck)}`);
        }

        // 2. Subjects (with Analysis 1 expanded)
        await page.goto(`${baseUrl}#/subjects`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.subject-trigger');
        await waitSettled(page);

        // On desktop, also capture keyboard :focus-visible on first row 'Analysis 1' before clicking
        if (vp.width >= 1280) {
          await page.evaluate(() => {
            const first = document.querySelector('.subject-trigger');
            if (first instanceof HTMLElement) first.blur();
          });
          // Tab through topbar links until first subject trigger is focused via keyboard
          for (let i = 0; i < 15; i++) {
            await page.keyboard.press('Tab');
            const isFirst = await page.evaluate(() =>
              document.activeElement?.matches('.subject-trigger[data-subject-id="analysis-1"]') ?? false,
            );
            if (isFirst) break;
          }
          await page.waitForTimeout(150);
          const focusShot = path.join(OUT, `subjects-focus-${vp.name}-${theme}.png`);
          await page.screenshot({ path: focusShot });
          shots.push(focusShot);
        }

        // Expand Analysis 1 to verify Practice & actions + Open subject + lessons
        await page.click('.subject-trigger[data-subject-id="analysis-1"]');
        await waitSettled(page);
        const subjectsShot = path.join(OUT, `subjects-${vp.name}-${theme}.png`);
        await page.screenshot({ path: subjectsShot });
        shots.push(subjectsShot);

        // 3. Subject page (#/subjects/analysis-1)
        await page.click('.subject-open-link');
        await page.waitForSelector('.subject-hero-surface');
        await waitSettled(page);
        const subjectShot = path.join(OUT, `subject-${vp.name}-${theme}.png`);
        await page.screenshot({ path: subjectShot });
        shots.push(subjectShot);

        // 4. Settings (#/settings) — verify icons + Redo onboarding
        await page.goto(`${baseUrl}#/settings`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.settings-root');
        await waitSettled(page);
        const settingsCheck = await page.evaluate(() => {
          const rows = Array.from(document.querySelectorAll('.settings-root a.group-row'));
          const icons = rows.filter((r) => r.querySelector('.settings-row-icon svg')).length;
          const redo = rows.find((r) => r.textContent?.includes('Redo onboarding'));
          return { totalRows: rows.length, icons, hasRedo: Boolean(redo), redoHref: redo?.getAttribute('href') };
        });
        if (settingsCheck.icons !== settingsCheck.totalRows || !settingsCheck.hasRedo) {
          throw new Error(`Settings check failed (${vp.name} ${theme}): ${JSON.stringify(settingsCheck)}`);
        }
        const settingsShot = path.join(OUT, `settings-${vp.name}-${theme}.png`);
        await page.screenshot({ path: settingsShot });
        shots.push(settingsShot);

        // 4b. Click Redo onboarding -> verify it opens Pick a look!
        await page.click('a[href="#/intro"]');
        await page.waitForSelector('.ob-look-grid');
        await waitSettled(page);
        const redoTitle = await page.textContent('.ob-title');
        if (!redoTitle?.includes('Pick a look')) {
          throw new Error(`Redo onboarding did not start at Pick a look: ${redoTitle}`);
        }
        const redoShot = path.join(OUT, `redo-onboarding-${vp.name}-${theme}.png`);
        await page.screenshot({ path: redoShot });
        shots.push(redoShot);

        // 5. Formerly broken route: double-encoded Anki/starter subject ID
        // (e.g. clicking Back from Quick quiz / Test me / Chat on imported Analysis 1)
        await seedAppState(page, theme, starterPack);
        const doubleEncodedId = encodeURIComponent(starterPack.subjects[0].id);
        await page.goto(`${baseUrl}#/subjects/${doubleEncodedId}`, { waitUntil: 'networkidle' });
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForSelector('.subject-hero-surface', { timeout: 8000 }).catch(async () => {
          await page.screenshot({ path: path.join(OUT, `DEBUG-fixed-route-${vp.name}-${theme}.png`) });
        });
        await waitSettled(page);
        const routeCheck = await page.evaluate(() => ({
          title: document.querySelector('.page-title')?.textContent?.trim(),
          hasNotFound: document.body.textContent?.includes('Page not found') ?? false,
        }));
        if (routeCheck.hasNotFound || routeCheck.title !== 'Analysis 1') {
          throw new Error(`Fixed route check failed (${vp.name} ${theme}): ${JSON.stringify(routeCheck)}`);
        }
        const fixedRouteShot = path.join(OUT, `fixed-route-${vp.name}-${theme}.png`);
        await page.screenshot({ path: fixedRouteShot });
        shots.push(fixedRouteShot);

        await ctx.close();
      }
    }

    console.log(`Captured ${shots.length} screenshots in ${OUT}:`);
    for (const s of shots) console.log(`  ${s}`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
