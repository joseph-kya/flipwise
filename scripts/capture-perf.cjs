#!/usr/bin/env node
/**
 * Two screenshots for the gradient-perf branch: Home at 1280×800 and a subject page at 390×844
 * (both DPR 2, dark, animated ocean gradient), from the production build.
 *
 *   npm run build && node scripts/capture-perf.cjs        → artifacts/perf/home-1280.png, subject-390.png
 *   OUT=/some/dir node scripts/capture-perf.cjs            → another folder
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH || '/Users/josephkyamakya/.npm/_npx/41b79885fbdb2a18/node_modules/playwright',
);

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.resolve(process.env.OUT || path.join(ROOT, 'artifacts', 'perf'));
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png' };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rel = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'index.html';
      const full = path.join(DIST, rel);
      fs.readFile(full.startsWith(DIST) ? full : '', (err, data) => {
        if (err) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' }).end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

async function shot(browser, url, { name, width, height, hash, ready }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.evaluate(() => {
    localStorage.setItem('flipwise.onboarded.v1', '1');
    localStorage.setItem(
      'flipwise.appearance.v1',
      JSON.stringify({ theme: 'dark', motion: 'full', gradientSurfaces: true, gradientMotion: 'animated', gradientPalette: 'ocean' }),
    );
  });
  await page.goto(`${url}${hash}`);
  await page.waitForSelector(ready, { timeout: 20000 });
  await page.waitForTimeout(1200); // canvas fade-in
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  await ctx.close();
  console.log(file);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { server, url } = await serve();
  const browser = await chromium.launch();
  try {
    await shot(browser, url, { name: 'home-1280', width: 1280, height: 800, hash: '#/', ready: '.home-backdrop .ambient-canvas.is-ready' });
    await shot(browser, url, { name: 'subject-390', width: 390, height: 844, hash: '#/subjects/analysis-1', ready: '.practice-entries' });
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
