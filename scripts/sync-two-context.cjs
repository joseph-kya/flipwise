#!/usr/bin/env node
/**
 * Two-device offline sync proof in headless Chromium, against the Firebase emulators only.
 *
 *   npm run sync:e2e
 *     = VITE_FIREBASE_EMULATOR=1 vite build, then inside
 *       firebase emulators:exec --only auth,firestore --project demo-flipwise:
 *       node scripts/sync-two-context.cjs
 *
 * Two browser contexts (A, B) are two devices signed in to the same emulator user. They share a
 * deck, go offline, both rate cards (one card on both), both add a card and change different
 * settings, reconnect, and must converge: same cards, the exact union of reviews with no
 * duplicates, both settings kept. Reads the app's IndexedDB `flipwise` in each context.
 *
 * Safety: the build must be an emulator build (config forces project demo-flipwise), and every
 * request except this static server and 127.0.0.1:9099/8080 is blocked, so nothing can reach a
 * real Firebase project or Google.
 *
 * Env: PLAYWRIGHT_PATH (Playwright module), SHOTS (screenshot dir, default
 * ~/.t3/scratch/flipwise-shots/sync), HEADED=1 to watch.
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH || '/Users/josephkyamakya/.npm/_npx/41b79885fbdb2a18/node_modules/playwright',
);

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SHOTS = path.resolve(process.env.SHOTS || path.join(os.homedir(), '.t3/scratch/flipwise-shots/sync'));
const EMULATOR_PORTS = ['9099', '8080', '9199'];
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

let failures = 0;
const pass = (msg) => console.log(`PASS ${msg}`);
const fail = (msg) => { failures++; console.log(`FAIL ${msg}`); };
const check = (ok, msg, detail) => (ok ? pass(msg) : fail(detail ? `${msg}: ${detail}` : msg));

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
      const full = path.join(DIST, rel);
      fs.readFile(full.startsWith(DIST) ? full : '', (err, data) => {
        if (err) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' }).end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: String(server.address().port) }));
  });
}

/** The emulator build is the only one allowed: it forces project demo-flipwise and local emulators. */
function assertEmulatorBuild() {
  const dir = path.join(DIST, 'assets');
  const all = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  // The emulator host strings ship in every build (a runtime branch); only an emulator build inlines the flag.
  const hit = /VITE_FIREBASE_EMULATOR:"(1|true)"/.test(all);
  if (!hit) throw new Error('dist is not an emulator build. Run: VITE_FIREBASE_EMULATOR=1 npx vite build');
}

// Offline gapi.iframes shim so Firebase's Auth Emulator popup works with external hosts blocked
// (same approach as scripts/verify-ios-signin.cjs).
function gapiShim(onload) {
  return `(() => {
  let seq = 0;
  function makeChannel(targetWin) {
    const handlers = Object.create(null), pending = Object.create(null), queued = [];
    function dispatch(msg) {
      const fn = handlers[msg.name];
      if (!fn) { queued.push(msg); return; }
      const res = fn(msg.payload);
      targetWin().postMessage({ __gapi: 'reply', id: msg.id, res }, '*');
    }
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || typeof d !== 'object' || !d.__gapi) return;
      if (e.source !== targetWin()) return;
      if (d.__gapi === 'call') dispatch(d);
      else if (d.__gapi === 'reply' && pending[d.id]) { const cb = pending[d.id]; delete pending[d.id]; try { cb([d.res]); } catch {} }
    });
    return {
      register(name, fn) {
        handlers[name] = fn;
        for (let i = queued.length - 1; i >= 0; i--) if (queued[i].name === name) dispatch(queued.splice(i, 1)[0]);
      },
      send(name, payload, cb) { const id = ++seq; if (cb) pending[id] = cb; targetWin().postMessage({ __gapi: 'call', id, name, payload }, '*'); },
    };
  }
  const context = {
    open(opts, onOpen) {
      const el = document.createElement('iframe');
      el.src = opts.url;
      if (opts.attributes) for (const [k, v] of Object.entries(opts.attributes)) {
        if (k === 'style' && v && typeof v === 'object') Object.assign(el.style, v); else el.setAttribute(k, String(v));
      }
      let loaded = false;
      el.addEventListener('load', () => { loaded = true; }, { once: true });
      (opts.where || document.body).appendChild(el);
      const ch = makeChannel(() => el.contentWindow);
      return onOpen({
        restyle: () => Promise.resolve(),
        ping: (cb) => new Promise((resolve) => { const done = () => { if (cb) cb(); resolve(); }; if (loaded) done(); else el.addEventListener('load', done, { once: true }); }),
        register: ch.register, send: ch.send,
      });
    },
    getParentIframe() { return makeChannel(() => window.parent); },
  };
  window.gapi = {
    load(_m, opts) { Promise.resolve().then(() => opts && opts.callback && opts.callback()); },
    iframes: { CROSS_ORIGIN_IFRAMES_FILTER: () => true, Iframe: function () {}, getContext: () => context },
  };
  const onloadName = ${JSON.stringify(onload || '')};
  if (onloadName && typeof window[onloadName] === 'function') window[onloadName]();
  if (typeof window.gapi_onload === 'function') window.gapi_onload();
})();`;
}

const unexpected = [], pageErrors = [];

async function device(browser, label, appPort) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.protocol === 'http:' && u.hostname === '127.0.0.1' && [appPort, ...EMULATOR_PORTS].includes(u.port)) return route.continue();
    if (u.origin === 'https://apis.google.com' && u.pathname === '/js/api.js')
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: gapiShim(u.searchParams.get('onload')) });
    const fromEmulator = route.request().frame()?.url().startsWith('http://127.0.0.1:9099/');
    if (!(fromEmulator && ['https://unpkg.com', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'].includes(u.origin)))
      unexpected.push(`${label}: ${u.origin}${u.pathname}`);
    return route.abort(); // never any external host, never a real Firebase project
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('flipwise.onboarded.v1', '1');
    localStorage.setItem('flipwise.appearance.v1', JSON.stringify({ motion: 'off' }));
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`));
  return { label, ctx, page };
}

const base = (port) => `http://127.0.0.1:${port}/`;

async function go(page, port, hash) {
  await page.goto(`${base(port)}${hash}`);
  await page.waitForLoadState('domcontentloaded');
}

/** Status row text in Settings > Account. */
async function statusText(page) {
  const el = page.locator('section[aria-label="Account"] [role="status"]').first();
  return (await el.count()) ? (await el.innerText()).trim() : '';
}

async function waitStatus(page, re, ms = 30_000) {
  const end = Date.now() + ms;
  let last = '';
  while (Date.now() < end) {
    last = await statusText(page);
    if (re.test(last)) return last;
    await page.waitForTimeout(250);
  }
  throw new Error(`status never matched ${re} (last: "${last}")`);
}

async function signIn(dev, port, email) {
  const { page } = dev;
  await go(page, port, '#/settings/account');
  const button = page.getByRole('button', { name: /Sign in with Google/ }).or(page.getByText('Sign in with Google', { exact: true }));
  await button.first().waitFor({ timeout: 30_000 });
  // The button is usable once Firebase auth has settled.
  await page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => /Loading…/.test(b.textContent || '')), null, { timeout: 30_000 });
  const popupP = page.waitForEvent('popup');
  await button.first().click();
  const popup = await popupP;
  await popup.waitForLoadState();
  const existing = popup.getByText(email, { exact: true });
  await popup.getByText('Add new account', { exact: true }).waitFor({ timeout: 20_000 });
  if (await existing.count()) {
    await existing.first().click();
  } else {
    await popup.getByText('Add new account', { exact: true }).click();
    await popup.locator('#email-input').fill(email);
    await popup.locator('#display-name-input').fill('Sync E2E');
    await popup.getByRole('button', { name: 'Sign in with Google.com', exact: true }).click();
  }
  await waitStatus(page, /Synced/, 45_000);
}

/** Raw app data from IndexedDB `flipwise` in this context. */
function readDb(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const r = indexedDB.open('flipwise');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const db = r.result, t = db.transaction(['reviewLog', 'decks', 'sync'], 'readonly');
      const out = {};
      const get = (store, key, name) => { const q = t.objectStore(store).get(key); q.onsuccess = () => { out[name] = q.result ?? null; }; };
      get('reviewLog', 'events', 'events');
      get('decks', 'imported', 'decks');
      get('sync', 'binding', 'binding');
      t.oncomplete = () => { db.close(); resolve(out); };
      t.onerror = () => reject(t.error);
    };
  }));
}

const cardsOf = (decks) => (decks?.subjects ?? []).flatMap((s) => s.lectures.flatMap((l) => l.cards.map((c) => ({ id: c.stableId ?? c.id, front: c.front, lecture: l.id, subject: s.id }))));
const realReviews = (events) => (events ?? []).filter((e) => !e.demo);
const settingsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('flipwise.appearance.v1') || '{}'));

function deckFile(blocks) {
  return ['FLIPWISE CARDS v1', '', ...blocks.flatMap(([deck, cards]) => [`# Deck: ${deck}`, '', ...cards.flatMap(([q, a]) => [`Q: ${q}`, `A: ${a}`, ''])]), 'END FLIPWISE CARDS', ''].join('\n');
}

async function importText(dev, port, name, text) {
  const { page } = dev;
  await go(page, port, '#/add');
  await page.locator('input[type="file"]').first().setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const confirm = page.getByRole('button', { name: /^Confirm import/ });
  await confirm.waitFor({ timeout: 20_000 });
  await confirm.click();
  await page.getByText('Import complete').waitFor({ timeout: 20_000 });
}

/** Study one lecture and rate the first `n` cards shown Good; returns the reviewed card fronts. */
async function rate(dev, port, subjectId, lectureId, n) {
  const { page } = dev;
  await go(page, port, `#/study/${subjectId}/${lectureId}`);
  const fronts = [];
  for (let i = 0; i < n; i++) {
    const show = page.getByRole('button', { name: 'Show answer' });
    await show.waitFor({ timeout: 20_000 });
    fronts.push((await page.locator('[aria-label="Flashcard question"]').innerText()).trim().split('\n')[0]);
    const before = realReviews((await readDb(page)).events).length;
    await show.click();
    await page.getByRole('group', { name: 'Rate your recall' }).getByRole('button', { name: /^Good/ }).click();
    await page.waitForFunction(async (prev) => {
      const count = await new Promise((resolve) => {
        const r = indexedDB.open('flipwise');
        r.onsuccess = () => { const q = r.result.transaction('reviewLog').objectStore('reviewLog').get('events'); q.onsuccess = () => { r.result.close(); resolve((q.result || []).filter((e) => !e.demo).length); }; };
      });
      return count > prev;
    }, before, { timeout: 10_000 });
  }
  return fronts;
}

async function setSegment(dev, port, groupName, option) {
  const { page } = dev;
  await go(page, port, '#/settings/appearance');
  const group = page.getByRole('radiogroup', { name: groupName }).or(page.getByRole('group', { name: groupName }));
  const opt = group.first().getByRole('radio', { name: option, exact: true }).or(group.first().getByRole('button', { name: option, exact: true }));
  await opt.first().click();
}

async function shotStatus(page, file, width, height) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(200);
  const row = page.locator('section[aria-label="Account"] [role="status"]').first()
    .locator('xpath=ancestor::*[self::li or contains(concat(" ", normalize-space(@class), " "), " row ")][1]');
  const target = (await row.count()) ? row : page.locator('section[aria-label="Account"]').first();
  await target.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, file) }); // whole viewport: the row in its page context
  return path.join(SHOTS, file);
}

/** Sync both until their data agrees (each push may need the other's next pull). */
async function settle(devs, port) {
  for (let round = 0; round < 6; round++) {
    for (const d of devs) {
      if (!(await d.page.url()).includes('#/settings/account')) await go(d.page, port, '#/settings/account');
      const now = d.page.getByText('Sync now', { exact: true });
      await now.first().waitFor({ timeout: 20_000 });
      await now.first().click();
      await waitStatus(d.page, /Synced/, 30_000);
    }
    const [a, b] = await Promise.all(devs.map((d) => readDb(d.page)));
    const key = (x) => JSON.stringify([cardsOf(x.decks).map((c) => c.id).sort(), realReviews(x.events).map((e) => e.id).sort()]);
    const [sa, sb] = await Promise.all(devs.map((d) => settingsOf(d.page)));
    if (key(a) === key(b) && sa.theme === sb.theme && sa.textSize === sb.textSize) return round + 1;
  }
  return 0;
}

(async () => {
  assertEmulatorBuild();
  fs.mkdirSync(SHOTS, { recursive: true });
  const { server, port } = await serve();
  const browser = await chromium.launch({ headless: !process.env.HEADED });
  const email = `sync-e2e-${Date.now()}@example.test`;
  try {
    const A = await device(browser, 'A', port), B = await device(browser, 'B', port);

    // 1. Same account on both; a small deck made on A reaches B.
    await signIn(A, port, email);
    await signIn(B, port, email);
    const [ba, bb] = await Promise.all([readDb(A.page), readDb(B.page)]);
    check(ba.binding?.uid && ba.binding.uid === bb.binding?.uid, 'A and B are signed in to the same emulator account', `${ba.binding?.uid} vs ${bb.binding?.uid}`);

    await importText(A, port, 'sync-course.txt', deckFile([
      ['E2E::Sync Course::L1 Alpha', [['Alpha one?', 'a1'], ['Alpha two?', 'a2'], ['Alpha three?', 'a3']]],
      ['E2E::Sync Course::L2 Beta', [['Beta one?', 'b1'], ['Beta two?', 'b2'], ['Beta three?', 'b3']]],
    ]));
    const deckA = (await readDb(A.page)).decks;
    const subject = deckA.subjects.find((s) => /Sync Course/.test(s.name));
    const [l1, l2] = [subject.lectures.find((l) => /Alpha/.test(l.title ?? l.id)), subject.lectures.find((l) => /Beta/.test(l.title ?? l.id))];
    const rounds1 = await settle([A, B], port);
    const cardsB0 = cardsOf((await readDb(B.page)).decks).filter((c) => c.subject === subject.id);
    check(rounds1 > 0 && cardsB0.length === 6, 'deck made on A synced to B (6 cards)', `rounds=${rounds1}, B has ${cardsB0.length}`);

    // 2. Both devices offline. First load the lazy screens used offline (the installed PWA's
    // service worker caches them; it is blocked here to keep the run hermetic).
    for (const d of [A, B]) {
      await go(d.page, port, '#/add');
      await d.page.locator('input[type="file"]').first().waitFor({ state: 'attached', timeout: 20_000 });
      await go(d.page, port, '#/settings/appearance');
      await d.page.getByText('Theme').first().waitFor({ timeout: 20_000 });
      await go(d.page, port, `#/study/${subject.id}/${l1.id}`);
      await d.page.getByRole('button', { name: 'Show answer' }).waitFor({ timeout: 20_000 });
    }
    await Promise.all([A.ctx.setOffline(true), B.ctx.setOffline(true)]);

    // 3. Offline work on both.
    const ratedA = await rate(A, port, subject.id, l1.id, 2); // Alpha one, Alpha two
    const ratedB = [...(await rate(B, port, subject.id, l2.id, 2)), ...(await rate(B, port, subject.id, l1.id, 1))]; // Beta one, Beta two, Alpha one
    await importText(A, port, 'a-add.txt', deckFile([['E2E::Sync Course::L1 Alpha', [['Added on A?', 'yes']]]]));
    await importText(B, port, 'b-add.txt', deckFile([['E2E::Sync Course::L2 Beta', [['Added on B?', 'yes']]]]));
    await setSegment(A, port, 'Theme', 'Dark');
    await setSegment(B, port, 'Text size', 'L');
    const [offA, offB] = await Promise.all([readDb(A.page), readDb(B.page)]);
    const newA = realReviews(offA.events).filter((e) => e.lessonId === l1.id || e.lessonId === l2.id).slice(-2).map((e) => e.cardId);
    const newB = realReviews(offB.events).slice(-3).map((e) => e.cardId);
    const sharedCardId = newA.find((id) => newB.includes(id));
    check(ratedA.length === 2 && ratedB.length === 3 && newA.length === 2 && newB.length === 3 && !!sharedCardId && new Set([...newA, ...newB]).size === 4,
      'offline: A rated 2 cards, B rated 3 (2 others + 1 that A also rated)', `A=${newA} B=${newB}`);

    await go(A.page, port, '#/settings/account');
    const pendingLabel = await waitStatus(A.page, /waiting|Offline/, 15_000);
    check(/\d+ changes? waiting/.test(pendingLabel), 'offline status shows the pending count', pendingLabel);
    console.log(`     ${await shotStatus(A.page, 'status-pending-390.png', 390, 844)}`);

    const expectedReviewIds = [...new Set([...realReviews(offA.events), ...realReviews(offB.events)].map((e) => e.id))].sort();
    const expectedCards = [...new Set([...cardsOf(offA.decks), ...cardsOf(offB.decks)].map((c) => c.id))].sort();

    // 4. Reconnect; the online event triggers sync, then settle both.
    await Promise.all([A.ctx.setOffline(false), B.ctx.setOffline(false)]);
    await go(B.page, port, '#/settings/account');
    await Promise.all([waitStatus(A.page, /Synced/, 45_000), waitStatus(B.page, /Synced/, 45_000)]);
    const rounds2 = await settle([A, B], port);
    check(rounds2 > 0, `both report "Synced" and agree after reconnect (${rounds2} round(s))`);

    // 5. Convergence.
    const [fa, fb] = await Promise.all([readDb(A.page), readDb(B.page)]);
    const ids = (x) => cardsOf(x.decks).map((c) => c.id).sort();
    check(JSON.stringify(ids(fa)) === JSON.stringify(ids(fb)), 'identical card sets on A and B');
    check(JSON.stringify(ids(fa)) === JSON.stringify(expectedCards) && ids(fa).length === 8, 'no lost card: 6 shared + A\'s + B\'s new card', `${ids(fa).length} cards`);
    const fronts = cardsOf(fa.decks).map((c) => c.front);
    check(fronts.includes('Added on A?') && fronts.includes('Added on B?'), 'both offline additions present');
    const revA = realReviews(fa.events).map((e) => e.id), revB = realReviews(fb.events).map((e) => e.id);
    check(new Set(revA).size === revA.length && new Set(revB).size === revB.length, 'no duplicate reviews on either device');
    check(JSON.stringify([...revA].sort()) === JSON.stringify(expectedReviewIds) && revA.length === 5, 'union of all 5 offline reviews on A, none lost', `${revA.length}`);
    check(JSON.stringify([...revB].sort()) === JSON.stringify(expectedReviewIds), 'union of all 5 offline reviews on B, none lost', `${revB.length}`);
    check(JSON.stringify(fa.events.map((e) => [e.id, e.isNew])) === JSON.stringify(fb.events.map((e) => [e.id, e.isNew])), 'review logs identical in order and derived fields');
    const sharedFront = cardsOf(fa.decks).find((c) => c.id === sharedCardId)?.front;
    check(realReviews(fa.events).filter((e) => e.cardId === sharedCardId).length === 2 && realReviews(fb.events).filter((e) => e.cardId === sharedCardId).length === 2,
      `the card both rated ("${sharedFront}") keeps both reviews on both devices`);
    const [sa, sb] = await Promise.all([settingsOf(A.page), settingsOf(B.page)]);
    check(sa.theme === 'dark' && sb.theme === 'dark', 'A\'s setting (theme Dark) kept on both', `${sa.theme}/${sb.theme}`);
    check(sa.textSize === 'lg' && sb.textSize === 'lg', 'B\'s setting (text size L) kept on both', `${sa.textSize}/${sb.textSize}`);

    // 6. Screenshots of the synced status row.
    await go(A.page, port, '#/settings/account');
    await waitStatus(A.page, /Synced/);
    console.log(`     ${await shotStatus(A.page, 'status-synced-390.png', 390, 844)}`);
    console.log(`     ${await shotStatus(A.page, 'status-synced-1280.png', 1280, 800)}`);

    check(unexpected.length === 0, 'no request left the machine (only app + emulators)', unexpected.slice(0, 5).join(', '));
    check(pageErrors.length === 0, 'no page errors', pageErrors.slice(0, 3).join(' | '));
  } catch (e) {
    fail(`scenario aborted: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : e}`);
  } finally {
    await browser.close();
    server.close();
  }
  console.log(failures ? `FAIL ${failures} check(s) failed` : 'PASS all checks');
  process.exit(failures ? 1 : 0);
})();
