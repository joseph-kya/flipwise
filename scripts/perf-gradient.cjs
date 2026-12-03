#!/usr/bin/env node
/**
 * Full-screen gradient frame bench: Home backdrop at 1440×900, DPR 2, Chromium headless.
 *
 *   npm run build && node scripts/perf-gradient.cjs [--seconds 5] [--gpu]
 *
 * Serves dist/ and reports, per phase (idle, pointer drifting, pointer parked), from a trace:
 *   fps          compositor frames presented per second (60 Hz cap; lower = dropped)
 *   gradientFps  shader frames drawn per second
 *   dropped      frames the pipeline reported as dropped
 *   p95FrameMs   95th percentile interval between presented frames
 *   busyMsPerSec task time per wall second on the renderer main, compositor, viz and GPU threads
 *                (headless renders in software, so raster/composite cost lands on these threads)
 * --gpu tries the platform GPU instead of the default headless software path.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH || '/Users/josephkyamakya/.npm/_npx/41b79885fbdb2a18/node_modules/playwright',
);

const DIST = path.resolve(process.argv.includes('--dist') ? process.argv[process.argv.indexOf('--dist') + 1] : path.join(__dirname, '..', 'dist'));
const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const SECONDS = Number(arg('seconds', '5'));
const GPU = process.argv.includes('--gpu');
// --css '<rules>' injects extra CSS (to isolate a layer's cost); --seconds per phase.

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

const THREADS = ['CrRendererMain', 'Compositor', 'VizCompositorThread', 'CrGpuMain'];

/** One traced phase: presented/dropped compositor frames and busy time per thread. */
async function phase(browser, page, label, during) {
  await browser.startTracing(page, {
    categories: ['devtools.timeline', 'toplevel', 'disabled-by-default-devtools.timeline.frame', 'cc', 'viz', 'gpu', 'benchmark'],
  });
  const draws0 = await page.evaluate(() => window.__gradDraws);
  const start = Date.now();
  await during();
  const wall = (Date.now() - start) / 1000;
  const draws = (await page.evaluate(() => window.__gradDraws)) - draws0;
  const ev = JSON.parse(await browser.stopTracing()).traceEvents;
  const names = {};
  for (const e of ev) if (e.ph === 'M' && e.name === 'thread_name') names[`${e.pid}:${e.tid}`] = e.args.name;
  const busy = Object.fromEntries(THREADS.map((t) => [t, 0]));
  let presented = 0;
  let dropped = 0;
  const intervals = [];
  const seen = new Set();
  let lastPresent = 0;
  for (const e of ev) {
    if (e.name === 'ThreadControllerImpl::RunTask' && e.ph === 'X') {
      const t = names[`${e.pid}:${e.tid}`];
      if (t in busy) busy[t] += e.dur / 1000;
    }
    if (e.name === 'PipelineReporter' && e.ph === 'b') {
      const r = e.args?.frame_reporter;
      if (!r || seen.has(r.frame_sequence)) continue;
      if (r.state === 'STATE_DROPPED') {
        seen.add(r.frame_sequence);
        dropped++;
      } else if (r.state === 'STATE_PRESENTED_ALL' || r.state === 'STATE_PRESENTED_PARTIAL') {
        seen.add(r.frame_sequence);
        presented++;
        if (lastPresent) intervals.push((e.ts - lastPresent) / 1000);
        lastPresent = e.ts;
      }
    }
  }
  intervals.sort((a, b) => a - b);
  const p95 = intervals[Math.floor(0.95 * intervals.length)] ?? 0;
  const out = {
    phase: label,
    fps: +(presented / wall).toFixed(1),
    gradientFps: +(draws / wall).toFixed(1),
    dropped,
    p95FrameMs: +p95.toFixed(1),
    busyMsPerSec: Object.fromEntries(THREADS.map((t) => [t, Math.round(busy[t] / wall)])),
  };
  console.log(JSON.stringify(out));
  return out;
}

(async () => {
  const { server, url } = await serve();
  const args = GPU ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
  const browser = await chromium.launch({ args });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  // Count shader frames: each one is copied canvas → canvas with drawImage.
  await page.addInitScript(() => {
    window.__gradDraws = 0;
    const orig = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...a) {
      if (a[0] instanceof HTMLCanvasElement) window.__gradDraws++;
      return orig.apply(this, a);
    };
  });
  await page.goto(url);
  await page.evaluate(() => {
    localStorage.setItem('flipwise.onboarded.v1', '1');
    localStorage.setItem('flipwise.appearance.v1', JSON.stringify({ theme: 'dark', motion: 'full', gradientSurfaces: true, gradientMotion: 'animated', gradientPalette: 'ocean' }));
  });
  await page.reload();
  await page.waitForSelector('.home-backdrop .ambient-canvas.is-ready', { timeout: 20000 });
  const css = arg('css', '');
  if (css) await page.addStyleTag({ content: css });
  await page.waitForTimeout(1200);
  const ms = SECONDS * 1000;
  const results = [];
  results.push(await phase(browser, page, 'idle', () => page.waitForTimeout(ms)));
  results.push(
    await phase(browser, page, 'pointer', async () => {
      const end = Date.now() + ms;
      let i = 0;
      while (Date.now() < end) {
        const a = i++ / 30;
        await page.mouse.move(720 + Math.cos(a) * 420, 450 + Math.sin(a * 1.3) * 260);
        await page.waitForTimeout(16);
      }
    }),
  );
  results.push(await phase(browser, page, 'pointer-still', () => page.waitForTimeout(ms)));
  await browser.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
