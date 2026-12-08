/**
 * Real MCP stdio smoke client against the built flipwise-mcp server in emulator mode.
 * Run with: npm run smoke (executes under `firebase emulators:exec --only auth,firestore`).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadFirebaseConfig } from '../dist/auth/config.js';
import { saveCredentials } from '../dist/auth/credentials.js';
import { signUpWithPassword } from '../dist/auth/tokenRefresh.js';
import { hashValue, recordKey } from '../dist/core/decoder.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverEntry = resolve(__dirname, '../dist/cli.js');

function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (typeof value === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

async function seedDoc(config, uid, idToken, collection, docId, data) {
  const fields = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  const url =
    `${config.firestoreBaseUrl}/projects/${encodeURIComponent(config.projectId)}` +
    `/databases/(default)/documents/users/${encodeURIComponent(uid)}/${collection}?documentId=${encodeURIComponent(docId)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    throw new Error(`Failed to seed ${collection}/${docId}: ${res.status} ${await res.text()}`);
  }
}

async function main() {
  const config = loadFirebaseConfig({ FLIPWISE_FIREBASE_EMULATOR: '1' });
  const run = Date.now().toString(36);

  console.log('[smoke] Creating emulator test account...');
  const user = await signUpWithPassword({
    apiKey: config.apiKey,
    email: `smoke-${run}@example.test`,
    password: 'emulator-only-secret',
    identityToolkitBaseUrl: config.identityToolkitBaseUrl,
  });

  console.log(`[smoke] Seeding Firestore emulator for uid=${user.uid}...`);
  const subjectId = 'anki-Semester%201%3A%3ARobotics';
  const subj = { id: subjectId, name: 'Introduction to Robotics', collectionLabel: 'Semester 1', pos: 0 };
  const deck = { id: 'kinematics', subjectId, title: 'Forward Kinematics', pos: 0 };
  const card1 = {
    id: 'anki:dh-params:0',
    stableId: 'anki:dh-params:0',
    guid: 'dh-params',
    subjectId,
    lessonId: 'kinematics',
    front: 'What are the four Denavit-Hartenberg parameters?',
    back: 'Link length (a), link twist (alpha), link offset (d), and joint angle (theta).',
    tags: ['kinematics', 'dh'],
    source: 'Lecture 3, slide 14',
    fields: {
      Front: 'What are the four Denavit-Hartenberg parameters?',
      Back: 'Link length (a), link twist (alpha), link offset (d), and joint angle (theta).',
    },
    pos: 0,
  };
  const card2 = {
    id: 'anki:jacobian:0',
    stableId: 'anki:jacobian:0',
    guid: 'jacobian',
    subjectId,
    lessonId: 'kinematics',
    front: 'What does the manipulator Jacobian relate?',
    back: 'It maps joint velocities to end-effector linear and angular velocities.',
    tags: ['kinematics', 'jacobian'],
    fields: {
      Front: 'What does the manipulator Jacobian relate?',
      Back: 'It maps joint velocities to end-effector linear and angular velocities.',
    },
    pos: 1,
  };

  await seedDoc(config, user.uid, user.idToken, 'records', recordKey('subject', subjectId), {
    c: 'subject', id: subjectId, u: 100, dev: 'smoke', h: hashValue(subj), d: subj,
  });
  await seedDoc(config, user.uid, user.idToken, 'records', recordKey('deck', `${subjectId}/kinematics`), {
    c: 'deck', id: `${subjectId}/kinematics`, u: 100, dev: 'smoke', h: hashValue(deck), d: deck,
  });
  await seedDoc(config, user.uid, user.idToken, 'records', recordKey('card', card1.stableId), {
    c: 'card', id: card1.stableId, u: 100, dev: 'smoke', h: hashValue(card1), d: card1,
  });
  await seedDoc(config, user.uid, user.idToken, 'records', recordKey('card', card2.stableId), {
    c: 'card', id: card2.stableId, u: 100, dev: 'smoke', h: hashValue(card2), d: card2,
  });
  await seedDoc(config, user.uid, user.idToken, 'reviews', '2026-10-15', {
    e: {
      'smoke-rev-1': JSON.stringify({
        c: card1.stableId,
        s: subjectId,
        l: 'kinematics',
        r: 'good',
        t: '2026-10-15T10:00:00.000Z',
        ms: 6000,
        fz: false,
      }),
    },
  });

  const tmpDir = mkdtempSync(join(tmpdir(), 'flipwise-mcp-smoke-'));
  const credPath = join(tmpDir, 'credentials.json');
  saveCredentials(
    {
      projectId: config.projectId,
      uid: user.uid,
      email: user.email,
      refreshToken: user.refreshToken,
      emulator: true,
    },
    credPath,
  );

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    env: {
      ...process.env,
      FLIPWISE_FIREBASE_EMULATOR: '1',
      FLIPWISE_MCP_CREDENTIALS_PATH: credPath,
    },
  });
  const client = new Client({ name: 'flipwise-smoke-client', version: '0.1.0' });
  let writeClient;

  try {
    console.log('[smoke] Connecting to built flipwise-mcp server over stdio...');
    await client.connect(transport);

    const { tools } = await client.listTools();
    console.log('\n=== tools/list ===');
    console.log(
      tools.map((t) => ({ name: t.name, annotations: t.annotations })),
    );
    const names = tools.map((t) => t.name);
    for (const expected of ['onboarding_guide', 'list_subjects', 'search', 'get_card', 'get_note', 'due_stats']) {
      if (!names.includes(expected)) throw new Error(`Missing expected tool: ${expected}`);
    }
    if (tools.length !== 6) throw new Error(`Expected exactly 6 read-only tools, got ${tools.length}`);

    const subjectsRes = await client.callTool({ name: 'list_subjects', arguments: {} });
    console.log('\n=== list_subjects ===');
    console.log(subjectsRes.content[0].text);
    const subjectsData = JSON.parse(subjectsRes.content[0].text);
    if (subjectsData.totalCards !== 2) throw new Error(`Expected 2 cards, got ${subjectsData.totalCards}`);

    const searchRes = await client.callTool({ name: 'search', arguments: { query: 'Denavit' } });
    console.log('\n=== search("Denavit") ===');
    console.log(searchRes.content[0].text);
    const searchData = JSON.parse(searchRes.content[0].text);
    if (searchData.returned !== 1 || searchData.hits[0].cardId !== 'anki:dh-params:0') {
      throw new Error('Unexpected search result');
    }

    const cardRes = await client.callTool({
      name: 'get_card',
      arguments: { cardId: 'anki:dh-params:0', includeReviewSummary: true },
    });
    console.log('\n=== get_card("anki:dh-params:0") ===');
    console.log(cardRes.content[0].text);

    const dueRes = await client.callTool({ name: 'due_stats', arguments: {} });
    console.log('\n=== due_stats ===');
    console.log(dueRes.content[0].text);

    const noteRes = await client.callTool({ name: 'get_note', arguments: { query: 'kinematics' } });
    console.log('\n=== get_note ===');
    console.log(noteRes.content[0].text);

    console.log('\n[smoke] PASS: all read-only MCP tools verified end-to-end.');
    await client.close().catch(() => undefined);

    // --- Writes enabled (--write): add_cards dry_run, then real, then search finds it. ---
    const wTransport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry, '--write'],
      env: { ...process.env, FLIPWISE_FIREBASE_EMULATOR: '1', FLIPWISE_MCP_CREDENTIALS_PATH: credPath, FLIPWISE_MCP_DEVICE_ID: 'mcp:smoke' },
      stderr: 'ignore',
    });
    writeClient = new Client({ name: 'flipwise-smoke-write-client', version: '0.1.0' });
    console.log('\n[smoke] Connecting to flipwise-mcp --write...');
    await writeClient.connect(wTransport);
    const wTools = (await writeClient.listTools()).tools;
    console.log('\n=== tools/list (--write) ===');
    console.log(wTools.map((t) => `${t.name}${t.annotations?.readOnlyHint ? '' : t.annotations?.destructiveHint ? ' [write, destructive]' : ' [write]'}`).join('\n'));
    if (wTools.length !== 22) throw new Error(`Expected 22 tools with --write, got ${wTools.length}`);
    const addArgs = {
      deckId: `${subjectId}/kinematics`,
      cards: [
        { front: 'What is the **workspace** of a manipulator?', back: 'The set of all reachable end-effector poses.', tags: ['kinematics'] },
        { front: 'What are the four Denavit-Hartenberg parameters?', back: 'duplicate of an existing card' },
      ],
    };
    const dry = JSON.parse((await writeClient.callTool({ name: 'add_cards', arguments: addArgs })).content[0].text);
    console.log('\n=== add_cards (dry_run default) ===');
    console.log(JSON.stringify({ dryRun: dry.dryRun, added: dry.added, skipped: dry.skipped, writes: dry.writes, commits: dry.commits }));
    if (!dry.dryRun || dry.added !== 1 || dry.commits !== 0 || dry.skipped[0]?.reason !== 'duplicate_front') throw new Error('Unexpected dry_run result');
    const beforeSearch = JSON.parse((await writeClient.callTool({ name: 'search', arguments: { query: 'workspace' } })).content[0].text);
    if (beforeSearch.returned !== 0) throw new Error('dry_run must not write');
    const real = JSON.parse((await writeClient.callTool({ name: 'add_cards', arguments: { ...addArgs, dry_run: false, idempotency_key: `smoke-${run}` } })).content[0].text);
    console.log('\n=== add_cards (dry_run=false) ===');
    console.log(JSON.stringify({ added: real.added, addedCardIds: real.addedCardIds, writes: real.writes, commits: real.commits }));
    if (real.added !== 1 || real.commits !== 1) throw new Error('Unexpected add_cards result');
    const found = JSON.parse((await writeClient.callTool({ name: 'search', arguments: { query: 'workspace' } })).content[0].text);
    console.log('\n=== search("workspace") after write ===');
    console.log(JSON.stringify(found.hits.map((h) => ({ cardId: h.cardId, deckId: h.deckId }))));
    if (found.returned !== 1 || found.hits[0].cardId !== real.addedCardIds[0]) throw new Error('search did not find the new card');
    console.log('\n[smoke] PASS: write tools (add_cards dry_run + real) verified end-to-end.');
  } finally {
    await client.close().catch(() => undefined);
    await writeClient?.close().catch(() => undefined);
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[smoke] FAIL:', err);
  process.exit(1);
});
