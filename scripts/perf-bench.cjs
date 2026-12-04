#!/usr/bin/env node
/**
 * Repeatable Flipwise performance bench (Playwright + CDP).
 *
 *   node scripts/perf-bench.cjs --url http://127.0.0.1:4451 --runs 5 --out artifacts/perf/bench.json
 *   node scripts/perf-bench.cjs --url http://127.0.0.1:4451 --runs 5 --compare artifacts/perf/bench.json
 *
 * Fixed conditions: production build, 390×844, 4× CPU throttle, Chromium.
 * Jank frame = rAF interval > 33.4ms (two 16.7ms vsyncs). Do not treat 16.7–16.8ms as drops.
 * Summary reports median + p95 + noise band (max(10% of median, 1.5×MAD, floor)).
 * --compare exits 0 and prints KEEP if every improved key metric beats its noise
 * band and no key metric regresses beyond its band; otherwise PRINTS REVERT.
 */
const { chromium } = require(process.env.PLAYWRIGHT_PATH ||
  '/Users/josephkyamakya/.npm/_npx/41b79885fbdb2a18/node_modules/playwright');
const fs = require('fs');
const path = require('path');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const URL0 = arg('url', 'http://127.0.0.1:4451/');
const RUNS = Math.max(1, parseInt(arg('runs', '5'), 10) || 5);
const OUT = arg('out', 'artifacts/perf/bench.json');
const COMPARE = arg('compare', '');
const STRIPS = process.argv.includes('--strips');
const REVIEWS = Math.max(0, parseInt(arg('reviews', '50'), 10) || 50);

const U = URL0.endsWith('/') ? URL0 : `${URL0}/`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
  return s[i];
};
const median = (arr) => pct(arr, 50);
const mad = (arr) => {
  if (!arr.length) return 0;
  const m = median(arr);
  return median(arr.map((x) => Math.abs(x - m)));
};
function summarize(arr, floor = 0) {
  const clean = arr.map(Number).filter((x) => Number.isFinite(x));
  const med = +median(clean).toFixed(1);
  const p95 = +pct(clean, 95).toFixed(1);
  const noise = +Math.max(0.1 * Math.abs(med), 1.5 * mad(clean), floor).toFixed(1);
  return { median: med, p95, min: clean.length ? +Math.min(...clean).toFixed(1) : 0, max: clean.length ? +Math.max(...clean).toFixed(1) : 0, n: clean.length, noise, runs: clean.map((x) => +x.toFixed(1)) };
}
function frameStats(frames) {
  const f = frames.filter((x) => x < 2000);
  return {
    n: f.length,
    p50: +pct(f, 50).toFixed(1),
    p95: +pct(f, 95).toFixed(1),
    max: f.length ? +Math.max(...f).toFixed(1) : 0,
    over33: f.filter((x) => x > 33.4).length,
    over50: f.filter((x) => x > 50).length,
  };
}

function inject() {
  window.__long = [];
  window.__loaf = [];
  window.__lcp = 0;
  window.__fcp = 0;
  window.__cls = 0;
  window.__reactCommits = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    isDisabled: false,
    supportsFiber: true,
    renderers: new Map(),
    inject(r) { this.renderers.set(this.renderers.size + 1, r); return this.renderers.size; },
    onCommitFiberRoot() { window.__reactCommits = (window.__reactCommits || 0) + 1; },
    onCommitFiberUnmount() {},
    onScheduleFiberRoot() {},
  };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__long.push({ d: e.duration, s: e.startTime });
    }).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__lcp = e.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') window.__fcp = e.startTime;
    }).observe({ type: 'paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        window.__loaf.push({
          d: e.duration,
          blocking: e.blockingDuration || 0,
          style: e.styleAndLayoutStart ? (e.duration - (e.styleAndLayoutStart - e.startTime)) : 0,
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch (_) {}
}

async function mk(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Performance.enable');
  await page.addInitScript(inject);
  return { ctx, page, cdp };
}

async function vitals(page) {
  return page.evaluate(() => {
    const long = window.__long || [];
    const fcp = window.__fcp || 0;
    const tbt = long.filter((x) => x.s >= (fcp || 0)).reduce((s, x) => s + Math.max(0, x.d - 50), 0);
    const loaf = window.__loaf || [];
    const heap = (performance.memory && performance.memory.usedJSHeapSize) || 0;
    return {
      lcp: +(window.__lcp || 0).toFixed(0),
      fcp: +fcp.toFixed(0),
      cls: +((window.__cls || 0).toFixed(3)),
      tbt: +tbt.toFixed(0),
      longTasks: long.length,
      longTotal: +long.reduce((s, x) => s + x.d, 0).toFixed(0),
      longMax: long.length ? +Math.max(...long.map((x) => x.d)).toFixed(0) : 0,
      loafN: loaf.length,
      loafMax: loaf.length ? +Math.max(...loaf.map((x) => x.d)).toFixed(0) : 0,
      loafBlock: +loaf.reduce((s, x) => s + (x.blocking || 0), 0).toFixed(0),
      heapMB: +(heap / 1048576).toFixed(2),
      commits: window.__reactCommits || 0,
    };
  });
}

async function resetObservers(page) {
  await page.evaluate(() => {
    window.__long = [];
    window.__loaf = [];
    window.__cls = 0;
    window.__reactCommits = 0;
  });
}

async function cdpSnap(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}
function cdpDelta(before, after) {
  const pick = (k) => +(((after[k] || 0) - (before[k] || 0)).toFixed(3));
  return {
    layout: pick('LayoutCount'),
    recalc: pick('RecalcStyleCount'),
    layoutMs: +(pick('LayoutDuration') * 1000).toFixed(1),
    recalcMs: +(pick('RecalcStyleDuration') * 1000).toFixed(1),
    scriptMs: +(pick('ScriptDuration') * 1000).toFixed(1),
    heapMB: +(((after.JSHeapUsedSize || 0) / 1048576).toFixed(2)),
  };
}

async function startFrames(page) {
  await page.evaluate(() => {
    if (window.__raf) cancelAnimationFrame(window.__raf);
    window.__frames = [];
    let last = performance.now();
    function tick(t) {
      window.__frames.push(t - last);
      last = t;
      window.__raf = requestAnimationFrame(tick);
    }
    window.__raf = requestAnimationFrame(tick);
  });
}
async function stopFrames(page) {
  return page.evaluate(() => {
    if (window.__raf) cancelAnimationFrame(window.__raf);
    return (window.__frames || []).slice(2);
  });
}

async function tapLatency(page, clickFn) {
  await page.evaluate(() => {
    window.__tapT = performance.now();
    window.__tapPaint = 0;
    const arm = () => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!window.__tapPaint) window.__tapPaint = performance.now();
        });
      });
    };
    const onDown = () => { window.__tapT = performance.now(); arm(); };
    window.addEventListener('pointerdown', onDown, { once: true, capture: true });
    window.__armTapPaint = arm;
  });
  await clickFn();
  await page.evaluate(() => { if (window.__armTapPaint) window.__armTapPaint(); });
  await page.waitForFunction(() => window.__tapPaint > 0, { timeout: 8000 }).catch(() => {});
  return page.evaluate(() => (window.__tapPaint && window.__tapT ? +(window.__tapPaint - window.__tapT).toFixed(1) : -1));
}

async function routeAssets(page) {
  return page.evaluate(() => {
    const list = performance.getEntriesByType('resource')
      .filter((e) => /\.(js|css)(\?|$)/.test(e.name))
      .map((e) => ({
        name: e.name.split('/').pop(),
        encoded: e.encodedBodySize || 0,
        transfer: e.transferSize || 0,
      }));
    const js = list.filter((x) => x.name.endsWith('.js'));
    const css = list.filter((x) => x.name.endsWith('.css'));
    const sum = (a, k) => a.reduce((s, x) => s + x[k], 0);
    return {
      jsEncodedKB: +(sum(js, 'encoded') / 1024).toFixed(1),
      cssEncodedKB: +(sum(css, 'encoded') / 1024).toFixed(1),
      jsTransferKB: +(sum(js, 'transfer') / 1024).toFixed(1),
      cssTransferKB: +(sum(css, 'transfer') / 1024).toFixed(1),
      files: list.map((x) => x.name),
    };
  });
}


/** Time from just before the action to a selector becoming visible (page clock, ms). */
async function actionToVisible(page, clickFn, selector, timeout = 8000) {
  const t0 = await page.evaluate(() => performance.now());
  await clickFn();
  await page.locator(selector).first().waitFor({ state: 'visible', timeout });
  return page.evaluate((start) => +(performance.now() - start).toFixed(1), t0);
}

async function measureFlow(page, cdp, fn, contentSelector) {
  await resetObservers(page);
  const before = await cdpSnap(cdp);
  const commits0 = await page.evaluate(() => window.__reactCommits || 0);
  await startFrames(page);
  if (contentSelector) {
    await page.evaluate((sel) => {
      if (window.__contentMO) { try { window.__contentMO.disconnect(); } catch (_) {} }
      window.__contentT0 = performance.now();
      window.__contentMs = -1;
      const done = () => {
        if (window.__contentMs >= 0) return;
        requestAnimationFrame(() => {
          if (window.__contentMs < 0) {
            window.__contentMs = +(performance.now() - (window.__tapT || window.__contentT0)).toFixed(1);
          }
        });
      };
      const check = () => {
        const el = document.querySelector(sel);
        if (el) {
          window.__contentMO.disconnect();
          done();
          return true;
        }
        return false;
      };
      window.__contentMO = new MutationObserver(() => check());
      window.__contentMO.observe(document.body, { childList: true, subtree: true, attributes: true });
      window.__contentCheckNow = check;
    }, contentSelector);
  }
  const inp = await tapLatency(page, fn);
  let contentMs = -1;
  if (contentSelector) {
    await page.evaluate(() => { if (window.__contentCheckNow) window.__contentCheckNow(); });
    await page.waitForFunction(() => window.__contentMs >= 0, { timeout: 8000 }).catch(() => {});
    contentMs = await page.evaluate(() => {
      if (window.__contentMO) { try { window.__contentMO.disconnect(); } catch (_) {} }
      return window.__contentMs ?? -1;
    });
  }
  await page.waitForTimeout(700);
  const frames = frameStats(await stopFrames(page));
  const v = await vitals(page);
  const after = await cdpSnap(cdp);
  return {
    inp,
    ...(contentSelector ? { contentMs } : {}),
    frames,
    commits: (v.commits || 0) - 0,
    commitsDelta: (await page.evaluate(() => window.__reactCommits || 0)) - commits0,
    loafN: v.loafN,
    loafMax: v.loafMax,
    loafBlock: v.loafBlock,
    cls: v.cls,
    longTasks: v.longTasks,
    longTotal: v.longTotal,
    longMax: v.longMax,
    tbt: v.tbt,
    cdp: cdpDelta(before, after),
  };
}

async function finishSetupBeforeExplainer(page, ctx) {
  // 1. Pick a look -> Continue -> account
  const look = page.getByRole('heading', { name: 'Pick a look' }).first();
  if (await look.isVisible({ timeout: 5000 }).catch(() => false)) {
    const cont = page.getByRole('button', { name: 'Continue' }).first();
    if (await cont.isVisible({ timeout: 2500 }).catch(() => false)) {
      await cont.click({ timeout: 4000 });
      await page.waitForTimeout(400);
    }
  }
  // 2. Account -> Not now / Continue offline -> connect
  const notNow = page.getByRole('button', { name: /Not now|Continue offline/ }).first();
  if (await notNow.isVisible({ timeout: 2500 }).catch(() => false)) {
    await notNow.click({ timeout: 4000 });
    await page.waitForTimeout(400);
  } else {
    const signIn = page.getByRole('button', { name: 'Sign in with Google' }).first();
    if (await signIn.isVisible({ timeout: 800 }).catch(() => false)) {
      await ctx.setOffline(true);
      await page.waitForTimeout(250);
      await page.getByText('Continue offline').click();
      await ctx.setOffline(false);
      await page.waitForTimeout(400);
    }
  }
  // 3. Connect -> AI & Robotics starter set -> Add all -> power
  const starterRow = page.getByText('AI & Robotics starter set').first();
  if (await starterRow.isVisible({ timeout: 3500 }).catch(() => false)) {
    await starterRow.click({ timeout: 4000 });
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: /Add all/ }).click({ timeout: 6000 });
    await page.waitForTimeout(900);
  }
  // 4. Power (OpenRouter) -> Continue / Skip -> learn (explainer)
  const powerHeading = page.getByRole('heading', { name: /Turn on AI|Power/ }).first();
  if (await powerHeading.isVisible({ timeout: 2500 }).catch(() => false)) {
    const cont = page.getByRole('button', { name: 'Continue' }).first();
    if (await cont.isVisible({ timeout: 2000 }).catch(() => false)) {
      await cont.click({ timeout: 4000 });
      await page.waitForTimeout(400);
    }
  }
}

async function finishSetupAfterExplainer(page) {
  const cont = page.getByRole('button', { name: 'Continue' }).first();
  if (await cont.isVisible({ timeout: 2500 }).catch(() => false)) {
    await cont.click({ timeout: 4000 });
    await page.waitForTimeout(450);
  }
  const start = page.getByRole('button', { name: 'Start studying' }).first();
  if (await start.isVisible({ timeout: 3000 }).catch(() => false)) {
    await start.click({ timeout: 4000 });
    await page.waitForTimeout(450);
  }
}

async function clickText(page, text) {
  const vis = page.locator(`text=${text} >> visible=true`).first();
  if (await vis.count()) return vis.click();
  return page.getByText(text, { exact: true }).first().click();
}

(async () => {
  const browser = await chromium.launch();
  const result = {
    meta: {
      url: U,
      runs: RUNS,
      cpuThrottle: 4,
      viewport: '390x844',
      when: new Date().toISOString(),
      note: 'Jank = rAF > 33.4ms. INP-like = pointerdown to double-rAF paint. Reload LCP is warm-cache; true-cold is empty-storage welcome.',
    },
    cold: [],
    explainer: [],
    loops: [],
    rating20: [],
    memory: null,
  };

  // --- True-cold welcome (3 contexts is enough; expensive) ---
  const coldN = Math.min(3, Math.max(3, RUNS));
  for (let i = 0; i < coldN; i++) {
    const { ctx, page, cdp } = await mk(browser);
    const before = await cdpSnap(cdp);
    await page.goto(U, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1800);
    const v = await vitals(page);
    const assets = await routeAssets(page);
    result.cold.push({ ...v, assets, cdp: cdpDelta(before, await cdpSnap(cdp)) });
    log(`cold ${i + 1}/${coldN} lcp=${v.lcp} tbt=${v.tbt} longMax=${v.longMax} js=${assets.jsTransferKB}k`);
    await ctx.close();
  }

  const { ctx, page, cdp } = await mk(browser);
  try {
    await page.goto(U, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);

    // Onboarding steps before explainer: look -> account -> connect (starter set) -> power -> learn
    await finishSetupBeforeExplainer(page, ctx);
    // Explainer: Next (panel 1→2), Next (panel 2→3)
    for (const label of ['Next', 'Next']) {
      const loc = page.getByRole('button', { name: label, exact: true }).first();
      try {
        await loc.waitFor({ state: 'visible', timeout: 5000 });
      } catch (_) { break; }
      const m = await measureFlow(page, cdp, async () => {
        await loc.click({ timeout: 5000 });
      });
      result.explainer.push(m);
      log('explainer', label, m.inp, m.frames.max, 'lay', m.cdp.layout);
      await page.waitForTimeout(500);
    }
    await finishSetupAfterExplainer(page);
    await page.waitForTimeout(400);
    // Seed a realistic 60-day review history (~540 reviews on non-Logic cards) so Calendar,
    // Progress, More stats, the Study options forecast, and Subjects mastery are measured under realistic load.
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open('flipwise', 3);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const decks = await new Promise((resolve, reject) => {
        const tx = db.transaction(['decks'], 'readonly');
        const g = tx.objectStore('decks').get('imported');
        g.onsuccess = () => resolve(g.result);
        g.onerror = () => reject(g.error);
      });
      const subjects = (decks && decks.subjects) || [];
      const ratings = ['good', 'good', 'good', 'easy', 'hard', 'again'];
      const now = new Date();
      const events = [];
      let seq = 1;
      for (const s of subjects) {
        for (const l of s.lectures) {
          if (l.title && l.title.includes('Elements of Logic')) continue;
          const sample = l.cards.slice(0, 6);
          for (let ci = 0; ci < sample.length; ci++) {
            const c = sample[ci];
            const cardId = c.stableId || `${s.id}/${l.id}/${c.id}`;
            for (let rep = 0; rep < 3; rep++) {
              const daysAgo = 55 - rep * 17 - (seq % 7);
              const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - Math.max(1, daysAgo), 9 + (seq % 12), (seq * 7) % 60, 0);
              events.push({
                id: `bench-seed-${seq++}`,
                cardId,
                subjectId: s.id,
                lessonId: l.id,
                rating: ratings[(seq + rep) % ratings.length],
                at: at.toISOString(),
                durationMs: 4500 + (seq % 9) * 800,
                retention: 0.9,
                fuzz: false,
                isNew: rep === 0,
              });
            }
            if (events.length >= 540) break;
          }
          if (events.length >= 540) break;
        }
        if (events.length >= 540) break;
      }
      events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['reviewLog'], 'readwrite');
        tx.objectStore('reviewLog').put(events, 'events');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    log('after onboard+seed', page.url(), (await page.locator('body').innerText()).slice(0, 180).replace(/\n/g, ' | '));

    const goStudy = async () => {
      await page.goto(`${U}#/study/anki-Semester%201%3A%3AAnalysis%201/1%20Elements%20of%20Logic`);
      await page.waitForTimeout(800);
    };
    async function dismissOverlays() {
      await page.keyboard.press('Escape').catch(() => {});
      const done = page.getByRole('button', { name: /Done|Close/ }).first();
      if (await done.isVisible().catch(() => false)) await done.click().catch(() => {});
      await page.locator('.sheet-backdrop').waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {});
    }

    const goSubjects = async () => {
      await dismissOverlays();
      await page.evaluate(() => { location.hash = '#/subjects'; });
      await page.waitForTimeout(500);
      const trigger = page.locator('button.subject-trigger', { hasText: 'Analysis 1' }).first();
      await trigger.waitFor({ state: 'visible', timeout: 8000 });
      if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
        await trigger.click();
        await page.waitForTimeout(400);
      }
      await page.locator('text=1 Elements of Logic').first().waitFor({ state: 'visible', timeout: 8000 });
    };

    async function recoverAppShell() {
      const alive = await page.locator('a[href="#/subjects"], button.subject-trigger, .tabbar').first().isVisible().catch(() => false);
      if (alive) return;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
      const start = page.getByRole('button', { name: 'Get started' });
      if (await start.isVisible({ timeout: 800 }).catch(() => false)) {
        throw new Error('App shell lost and onboarding reappeared after reload');
      }
    }

    for (let i = 0; i < RUNS; i++) {
      const loop = { i };

      await dismissOverlays();
      await recoverAppShell();
      await page.evaluate(() => { location.hash = '#/'; });
      await page.waitForTimeout(400);

      // Tab switches across every tab: Today → Subjects → Notes → Progress → More stats → Settings → Settings › Study → Today.
      // Metric keys keep their old names for --compare continuity: tabsCal = Progress tab, tabsIns = More stats.
      async function clickTab(name, hash) {
        const link = page.locator(`nav.tabbar a[href="${hash}"]`).first();
        if (await link.isVisible().catch(() => false)) await link.click();
        else {
          const fallback = page.getByRole('link', { name }).first();
          if (await fallback.isVisible().catch(() => false)) await fallback.click();
          else await page.evaluate((h) => { location.hash = h; }, hash);
        }
      }
      loop.tabs = await measureFlow(page, cdp, async () => { await clickTab('Subjects', '#/subjects'); }, 'button.subject-trigger');
      await page.waitForTimeout(250);

      // List expand on Subjects (toggle a subject accordion closed if needed, then measure expand)
      const listTrigger = page.locator('button.subject-trigger', { hasText: 'Robotics' }).first();
      const targetTrigger = (await listTrigger.isVisible().catch(() => false))
        ? listTrigger
        : page.locator('button.subject-trigger').first();
      if ((await targetTrigger.getAttribute('aria-expanded')) === 'true') {
        await targetTrigger.click();
        await page.waitForTimeout(250);
      }
      loop.listExpand = await measureFlow(
        page,
        cdp,
        async () => { await targetTrigger.click(); },
        '.subject-details.is-open .lesson-row',
      );
      await page.waitForTimeout(250);

      loop.tabsNotes = await measureFlow(page, cdp, async () => { await clickTab('Notes', '#/notes'); }, '.notes-hero');
      await page.waitForTimeout(250);
      loop.tabsCalendar = await measureFlow(page, cdp, async () => { await clickTab('Progress', '#/progress'); }, '.cal-grid button.cal-day');
      await page.waitForTimeout(250);
      loop.tabsInsights = await measureFlow(
        page,
        cdp,
        async () => {
          const more = page.locator('a[href="#/progress/stats"]').first();
          if (await more.isVisible().catch(() => false)) await more.click();
          else await page.evaluate(() => { location.hash = '#/progress/stats'; });
        },
        '.insights-filters',
      );
      await page.waitForTimeout(250);
      loop.tabsSettings = await measureFlow(page, cdp, async () => { await clickTab('Settings', '#/settings'); }, '.settings-root');
      await page.waitForTimeout(250);
      loop.tabsSettingsStudy = await measureFlow(
        page,
        cdp,
        async () => { await page.locator('a[href="#/settings/study"]').first().click(); },
        '[aria-label="Combined new cards per day"]',
      );
      await page.waitForTimeout(250);
      loop.tabsToday = await measureFlow(page, cdp, async () => { await clickTab('Today', '#/'); }, '.home-count, .due-figure');
      await page.waitForTimeout(250);

      // Deck open from lecture list
      await goSubjects();
      let cardMs;
      loop.deckOpen = await measureFlow(page, cdp, async () => {
        cardMs = await actionToVisible(
          page,
          async () => { await page.locator('text=1 Elements of Logic').first().click(); },
          'text=Show answer >> visible=true',
        );
      });
      loop.deckOpen.cardMs = cardMs;
      await page.waitForTimeout(300);

      // Show answer
      loop.showAnswer = await measureFlow(page, cdp, async () => {
        await page.locator('text=Show answer >> visible=true').first().click();
      });
      await page.waitForTimeout(300);

      // Rating → next
      loop.ratingNext = await measureFlow(page, cdp, async () => {
        await page.getByRole('button', { name: /^Good/ }).first().click();
      });
      await page.waitForTimeout(300);

      // Leave the study set via the Subjects tab (the accordion remount path).
      loop.subjectsReturn = await measureFlow(page, cdp, async () => {
        const tab = page.getByRole('link', { name: 'Subjects' }).first();
        if (await tab.isVisible().catch(() => false)) await tab.click();
        else await page.evaluate(() => { location.hash = '#/subjects'; });
        await page.locator('button.subject-trigger', { hasText: 'Analysis 1' }).first().waitFor({ state: 'visible', timeout: 8000 });
      });
      loop.subjectsReturn.expandedAfter = await page
        .locator('button.subject-trigger', { hasText: 'Analysis 1' })
        .first()
        .getAttribute('aria-expanded')
        .then((v) => v === 'true')
        .catch(() => false);
      await page.waitForTimeout(300);

      // Notes open + scroll (Sequences)
      // Prefer a tap from the lecture list (the visible flash); fall back to a hash open.
      await page.goto(`${U}#/notes/analysis-1`);
      await page.waitForTimeout(500);
      const lecNotes = page.locator('.notes-lecture-title', { hasText: 'Sequences' }).first();
      let readerMs;
      if (await lecNotes.isVisible().catch(() => false)) {
        loop.notes = await measureFlow(page, cdp, async () => {
          readerMs = await actionToVisible(
            page,
            async () => { await lecNotes.click(); },
            '.notes-reader-root',
          );
        });
      } else {
        loop.notes = await measureFlow(page, cdp, async () => {
          readerMs = await actionToVisible(
            page,
            async () => { await page.goto(`${U}#/notes/analysis-1/6-sequences`); },
            '.notes-reader-root',
          );
        });
      }
      loop.notes.readerMs = readerMs;
      await page.waitForTimeout(800);
      for (let s = 0; s < 6; s++) {
        await page.mouse.wheel(0, 700);
        await page.waitForTimeout(80);
      }
      loop.notes.assets = await routeAssets(page);

      // Study options + forecast
      await goStudy();
      // reveal so the chrome is stable
      if (await page.locator('text=Show answer >> visible=true').count()) {
        await page.locator('text=Show answer >> visible=true').first().click();
        await page.waitForTimeout(400);
      }
      loop.studyOptions = await measureFlow(
        page,
        cdp,
        async () => {
          await page.getByText('Study options', { exact: true }).first().click();
        },
        '[role="dialog"] .forecast-headline',
      );
      await dismissOverlays();
      await page.waitForTimeout(200);

      result.loops.push(loop);
      log(`loop ${i + 1}/${RUNS}`,
        'subj', loop.tabs.contentMs, 'cal', loop.tabsCalendar.contentMs, 'ins', loop.tabsInsights.contentMs,
        'set', loop.tabsSettings.contentMs, 'setLong', loop.tabsSettings.longMax,
        'list', loop.listExpand.inp,
        'deck', loop.deckOpen.cardMs,
        'rate', loop.ratingNext.frames.max,
        'notes', loop.notes.readerMs,
        'opts', loop.studyOptions.contentMs);
    }

    // rating → next ×20 hitch distribution (fresh session)
    await page.goto(`${U}#/study/global/all`);
    await page.waitForTimeout(1000);
    for (let i = 0; i < 20; i++) {
      const shown = page.locator('text=Show answer >> visible=true').first();
      if (await shown.count()) {
        await shown.click();
        await page.waitForTimeout(250);
      }
      const good = page.getByRole('button', { name: /^Good/ }).first();
      if (!(await good.count())) break;
      const m = await measureFlow(page, cdp, async () => { await good.click(); });
      result.rating20.push({ inp: m.inp, ...m.frames, layoutMs: m.cdp.layoutMs, layout: m.cdp.layout, commits: m.commitsDelta, loafMax: m.loafMax });
    }
    if (result.rating20.length) {
      log('rating×20', 'n', result.rating20.length, 'max-of-max', Math.max(...result.rating20.map((x) => x.max)), 'p95-max', pct(result.rating20.map((x) => x.max), 95));
    }

    // Memory after up to N reviews
    let reviews = result.rating20.length;
    const tMem = Date.now();
    while (reviews < REVIEWS && Date.now() - tMem < 180000) {
      const shown = page.locator('text=Show answer >> visible=true').first();
      if (await shown.count()) {
        await shown.click();
        await page.waitForTimeout(200);
      }
      const good = page.getByRole('button', { name: /^Good/ }).first();
      if (!(await good.count())) {
        await page.goto(`${U}#/study/global/all`);
        await page.waitForTimeout(800);
        if (!(await page.getByRole('button', { name: /^Good/ }).count()) &&
            !(await page.locator('text=Show answer >> visible=true').count())) break;
        continue;
      }
      await good.click();
      reviews++;
      await page.waitForTimeout(150);
    }
    const heap = await page.evaluate(() => +(((performance.memory && performance.memory.usedJSHeapSize) || 0) / 1048576).toFixed(2));
    result.memory = { reviews, heapMB: heap };
    log('memory', result.memory);
  } catch (err) {
    result.error = (err && err.message ? err.message : String(err)).slice(0, 800);
    log('ERR', result.error);
    await page.screenshot({ path: path.join(path.dirname(OUT) || '.', 'bench-error.png') }).catch(() => {});
  }
  await ctx.close();
  await browser.close();

  const pick = (rows, fn) => rows.map(fn).filter((x) => x != null && x >= 0);
  const loops = result.loops;
  result.summary = {
    'cold.lcp': summarize(pick(result.cold, (r) => r.lcp), 20),
    'cold.lcpFirst': summarize(pick(result.cold.slice(0, 1), (r) => r.lcp), 20),
    'cold.lcpWarm': summarize(pick(result.cold.slice(1), (r) => r.lcp), 20),
    'cold.fcp': summarize(pick(result.cold, (r) => r.fcp), 20),
    'cold.tbt': summarize(pick(result.cold, (r) => r.tbt), 5),
    'cold.longMax': summarize(pick(result.cold, (r) => r.longMax), 8),
    'cold.scriptMs': summarize(pick(result.cold, (r) => r.cdp.scriptMs), 10),
    'cold.jsTransferKB': summarize(pick(result.cold, (r) => r.assets.jsTransferKB), 5),
    'tabs.inp': summarize(pick(loops, (r) => r.tabs.inp), 8),
    'tabs.contentMs': summarize(pick(loops, (r) => r.tabs.contentMs), 8),
    'tabs.longMax': summarize(pick(loops, (r) => r.tabs.longMax), 8),
    'tabs.frameMax': summarize(pick(loops, (r) => r.tabs.frames.max), 4),
    'tabs.frameP95': summarize(pick(loops, (r) => r.tabs.frames.p95), 2),
    'tabs.over33': summarize(pick(loops, (r) => r.tabs.frames.over33), 0),
    'tabs.layoutMs': summarize(pick(loops, (r) => r.tabs.cdp.layoutMs), 4),
    'tabsNotes.inp': summarize(pick(loops, (r) => r.tabsNotes && r.tabsNotes.inp), 8),
    'tabsNotes.contentMs': summarize(pick(loops, (r) => r.tabsNotes && r.tabsNotes.contentMs), 8),
    'tabsNotes.longMax': summarize(pick(loops, (r) => r.tabsNotes && r.tabsNotes.longMax), 8),
    'tabsNotes.frameMax': summarize(pick(loops, (r) => r.tabsNotes && r.tabsNotes.frames.max), 4),
    'tabsCal.inp': summarize(pick(loops, (r) => r.tabsCalendar && r.tabsCalendar.inp), 8),
    'tabsCal.contentMs': summarize(pick(loops, (r) => r.tabsCalendar && r.tabsCalendar.contentMs), 8),
    'tabsCal.longMax': summarize(pick(loops, (r) => r.tabsCalendar && r.tabsCalendar.longMax), 8),
    'tabsCal.frameMax': summarize(pick(loops, (r) => r.tabsCalendar && r.tabsCalendar.frames.max), 4),
    'tabsIns.inp': summarize(pick(loops, (r) => r.tabsInsights && r.tabsInsights.inp), 8),
    'tabsIns.contentMs': summarize(pick(loops, (r) => r.tabsInsights && r.tabsInsights.contentMs), 8),
    'tabsIns.longMax': summarize(pick(loops, (r) => r.tabsInsights && r.tabsInsights.longMax), 8),
    'tabsIns.frameMax': summarize(pick(loops, (r) => r.tabsInsights && r.tabsInsights.frames.max), 4),
    'tabsSet.inp': summarize(pick(loops, (r) => r.tabsSettings && r.tabsSettings.inp), 8),
    'tabsSet.contentMs': summarize(pick(loops, (r) => r.tabsSettings && r.tabsSettings.contentMs), 8),
    'tabsSet.longMax': summarize(pick(loops, (r) => r.tabsSettings && r.tabsSettings.longMax), 8),
    'tabsSet.frameMax': summarize(pick(loops, (r) => r.tabsSettings && r.tabsSettings.frames.max), 4),
    'tabsSet.layoutMs': summarize(pick(loops, (r) => r.tabsSettings && r.tabsSettings.cdp.layoutMs), 4),
    'tabsSetStudy.inp': summarize(pick(loops, (r) => r.tabsSettingsStudy && r.tabsSettingsStudy.inp), 8),
    'tabsSetStudy.contentMs': summarize(pick(loops, (r) => r.tabsSettingsStudy && r.tabsSettingsStudy.contentMs), 8),
    'tabsSetStudy.longMax': summarize(pick(loops, (r) => r.tabsSettingsStudy && r.tabsSettingsStudy.longMax), 8),
    'tabsToday.inp': summarize(pick(loops, (r) => r.tabsToday && r.tabsToday.inp), 8),
    'tabsToday.contentMs': summarize(pick(loops, (r) => r.tabsToday && r.tabsToday.contentMs), 8),
    'tabsToday.longMax': summarize(pick(loops, (r) => r.tabsToday && r.tabsToday.longMax), 8),
    'tabsToday.frameMax': summarize(pick(loops, (r) => r.tabsToday && r.tabsToday.frames.max), 4),
    'list.expand.inp': summarize(pick(loops, (r) => r.listExpand && r.listExpand.inp), 8),
    'list.expand.contentMs': summarize(pick(loops, (r) => r.listExpand && r.listExpand.contentMs), 8),
    'list.expand.frameMax': summarize(pick(loops, (r) => r.listExpand && r.listExpand.frames.max), 4),
    'list.expand.layoutMs': summarize(pick(loops, (r) => r.listExpand && r.listExpand.cdp.layoutMs), 4),
    'subjects.return.inp': summarize(pick(loops, (r) => r.subjectsReturn && r.subjectsReturn.inp), 8),
    'subjects.return.frameMax': summarize(pick(loops, (r) => r.subjectsReturn && r.subjectsReturn.frames.max), 4),
    'subjects.return.over33': summarize(pick(loops, (r) => r.subjectsReturn && r.subjectsReturn.frames.over33), 0),
    'subjects.return.layoutMs': summarize(pick(loops, (r) => r.subjectsReturn && r.subjectsReturn.cdp.layoutMs), 4),

    'deck.inp': summarize(pick(loops, (r) => r.deckOpen.inp), 8),
    'deck.cardMs': summarize(pick(loops, (r) => r.deckOpen.cardMs), 8),
    'deck.frameMax': summarize(pick(loops, (r) => r.deckOpen.frames.max), 4),
    'deck.over33': summarize(pick(loops, (r) => r.deckOpen.frames.over33), 0),
    'answer.inp': summarize(pick(loops, (r) => r.showAnswer.inp), 8),
    'answer.frameMax': summarize(pick(loops, (r) => r.showAnswer.frames.max), 4),
    'rating.inp': summarize(pick(loops, (r) => r.ratingNext.inp), 8),
    'rating.frameMax': summarize(pick(loops, (r) => r.ratingNext.frames.max), 4),
    'rating.layoutMs': summarize(pick(loops, (r) => r.ratingNext.cdp.layoutMs), 4),
    'rating.over33': summarize(pick(loops, (r) => r.ratingNext.frames.over33), 0),
    'rating.commits': summarize(pick(loops, (r) => r.ratingNext.commitsDelta), 0),
    'rating20.frameMax': summarize(pick(result.rating20, (r) => r.max), 4),
    'rating20.inp': summarize(pick(result.rating20, (r) => r.inp), 8),
    'rating20.layoutMs': summarize(pick(result.rating20, (r) => r.layoutMs), 4),
    'notes.inp': summarize(pick(loops, (r) => r.notes.inp), 8),
    'notes.readerMs': summarize(pick(loops, (r) => r.notes.readerMs), 8),
    'notes.frameMax': summarize(pick(loops, (r) => r.notes.frames.max), 4),
    'notes.frameP95': summarize(pick(loops, (r) => r.notes.frames.p95), 2),
    'notes.over33': summarize(pick(loops, (r) => r.notes.frames.over33), 0),
    'notes.layoutMs': summarize(pick(loops, (r) => r.notes.cdp.layoutMs), 4),
    'options.inp': summarize(pick(loops, (r) => r.studyOptions.inp), 8),
    'options.contentMs': summarize(pick(loops, (r) => r.studyOptions.contentMs), 8),
    'options.longMax': summarize(pick(loops, (r) => r.studyOptions.longMax), 8),
    'options.frameMax': summarize(pick(loops, (r) => r.studyOptions.frames.max), 4),
    'explainer.inp': summarize(pick(result.explainer, (r) => r.inp), 8),
    'explainer.layout': summarize(pick(result.explainer, (r) => r.cdp.layout), 0),
    'memory.heapMB': result.memory ? summarize([result.memory.heapMB], 1) : null,
  };

  const outPath = path.resolve(OUT);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  log('wrote', outPath);

  const keys = Object.keys(result.summary).filter((k) => result.summary[k]);
  console.log('\n=== SUMMARY (median / p95 / noise) ===');
  for (const k of keys) {
    const s = result.summary[k];
    console.log(`${k.padEnd(22)} med=${String(s.median).padStart(7)}  p95=${String(s.p95).padStart(7)}  noise=±${s.noise}  n=${s.n}  range=${s.min}–${s.max}`);
  }

  if (COMPARE) {
    const prev = JSON.parse(fs.readFileSync(COMPARE, 'utf8'));
    const KEY = [
      'cold.lcp', 'cold.tbt', 'cold.longMax', 'cold.scriptMs',
      'tabs.frameMax', 'tabs.inp', 'tabs.contentMs', 'tabs.longMax',
      'tabsNotes.inp', 'tabsNotes.contentMs', 'tabsNotes.longMax',
      'tabsCal.inp', 'tabsCal.contentMs', 'tabsCal.longMax',
      'tabsIns.inp', 'tabsIns.contentMs', 'tabsIns.longMax',
      'tabsSet.inp', 'tabsSet.contentMs', 'tabsSet.longMax', 'tabsSet.frameMax',
      'tabsToday.inp', 'tabsToday.contentMs', 'tabsToday.longMax',
      'list.expand.inp', 'list.expand.contentMs', 'list.expand.frameMax',
      'subjects.return.frameMax', 'subjects.return.layoutMs', 'subjects.return.inp',
      'deck.inp', 'deck.cardMs', 'deck.frameMax',
      'answer.inp', 'answer.frameMax',
      'rating.frameMax', 'rating.inp', 'rating.layoutMs',
      'rating20.frameMax', 'rating20.inp',
      'notes.frameMax', 'notes.layoutMs', 'notes.inp', 'notes.readerMs',
      'options.inp', 'options.contentMs', 'options.longMax',
    ];
    const P95_KEY = [
      'tabsCal.contentMs', 'tabsCal.longMax',
      'tabsIns.contentMs', 'tabsIns.longMax',
      'tabsSet.contentMs', 'tabsSet.longMax', 'tabsSet.inp',
      'list.expand.inp', 'options.contentMs', 'options.longMax',
      'subjects.return.frameMax', 'subjects.return.layoutMs', 'subjects.return.inp',
      'rating.frameMax', 'rating.layoutMs',
      'notes.frameMax', 'notes.layoutMs', 'notes.inp', 'notes.readerMs',
      'deck.cardMs', 'cold.lcpFirst',
    ];
    let keep = true;
    const lines = [];
    for (const k of KEY) {
      const a = prev.summary && prev.summary[k];
      const b = result.summary[k];
      if (!a || !b || !a.n || !b.n) continue;
      const band = Math.max(a.noise, 0);
      const delta = +(b.median - a.median).toFixed(1);
      const improved = delta < -band;
      const regress = delta > band;
      if (regress) keep = false;
      const mark = improved ? 'IMPROVED' : regress ? 'REGRESS' : 'NOISE';
      lines.push(`${mark.padEnd(8)} ${k}: ${a.median} → ${b.median} (Δ ${delta > 0 ? '+' : ''}${delta}, band ±${band})`);
    }
    for (const k of P95_KEY) {
      const a = prev.summary && prev.summary[k];
      const b = result.summary[k];
      if (!a || !b || !a.n || !b.n) continue;
      const band = +Math.max(0.15 * Math.abs(a.p95), a.noise, 8).toFixed(1);
      const delta = +(b.p95 - a.p95).toFixed(1);
      const improved = delta < -band;
      const regress = delta > band;
      if (regress) keep = false;
      const mark = improved ? 'IMPROVED' : regress ? 'REGRESS' : 'NOISE';
      lines.push(`${mark.padEnd(8)} ${k}.p95: ${a.p95} → ${b.p95} (Δ ${delta > 0 ? '+' : ''}${delta}, band ±${band})`);
    }
    // A keep decision requires at least one IMPROVED key metric and zero REGRESS.
    const improvedN = lines.filter((l) => l.startsWith('IMPROVED')).length;
    const regressN = lines.filter((l) => l.startsWith('REGRESS')).length;
    const verdict = (improvedN >= 1 && regressN === 0) ? 'KEEP' : 'REVERT';
    console.log('\n=== COMPARE vs', COMPARE, '===');
    console.log(lines.join('\n'));
    console.log(`\nVERDICT: ${verdict}  (improved ${improvedN}, regress ${regressN})`);
    console.log(verdict);
    process.exitCode = verdict === 'KEEP' ? 0 : 2;
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
