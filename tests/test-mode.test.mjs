// The server's test mode, tried on the real server. Each server here is started in test mode on a
// free port with its own temp data folder, with tests/support/tripwire.mjs loaded beneath it, and
// is stopped by its own process id. Nothing here makes a request outside this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startTestServer } from '../tools/test-server.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TRIPWIRE = join(root, 'tests/support/tripwire.mjs');
const LIVE_DATA = join(homedir(), '.local/share/poe2-companion/data');
const scratch = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-test-mode-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let n = 0;
const tripLog = () => join(scratch, `tripwire-${++n}.log`);
const tripped = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const emptyArt = () => mkdtempSync(join(scratch, 'art-'));

const call = (url, method = 'GET', body = null) => new Promise((resolve, reject) => {
  const req = request(url, { method, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { text += d; });
    res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});

// Reads the server's event stream until one state passes the check.
const streamUntil = (url, check, ms = 8000) => new Promise((resolve, reject) => {
  const req = request(url, (res) => {
    let buffer = '';
    res.setEncoding('utf8');
    res.on('data', (d) => {
      buffer += d;
      let at;
      while ((at = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        if (!chunk.startsWith('data: ')) continue;
        const state = JSON.parse(chunk.slice(6));
        if (check(state)) { clearTimeout(timer); req.destroy(); resolve(state); return; }
      }
    });
  });
  const timer = setTimeout(() => { req.destroy(); reject(new Error('The stream never showed it.')); }, ms);
  req.on('error', reject);
  req.end();
});

const BOOTS = 'Item Class: Boots\nRarity: Rare\nStorm Trail\nBronze Greaves\n--------\nArmour: 74\n--------\nRequires: Level 22, 30 Str\n--------\nItem Level: 24\n--------\n20% increased Movement Speed\n+48 to maximum Life\n+21% to Lightning Resistance\n';

test('a test server judges a pasted item, streams it, and nothing leaves the process', async () => {
  const trip = tripLog();
  const s = await startTestServer({ art: emptyArt(), clientLog: join(root, 'tests/fixtures/client.txt'), nodeArgs: ['--import', TRIPWIRE], env: { TRIPWIRE_LOG: trip } });
  try {
    assert.match(s.output().split('\n')[0], /test mode: data in /, 'the first log line says test mode');
    const state = (await call(`${s.url}api/state`)).json();
    assert.equal(state.testMode.on, true);
    assert.equal(state.testMode.dataDir, s.dataDir);
    assert.equal(state.character.name, 'Ashfall');
    assert.equal(state.sync.log.status, 'on', 'a log given by path is read');
    assert.ok(state.events.some((e) => e.type === 'level'), 'events from the fixture log');
    assert.match(state.sync.clipboard.status, /test mode/);

    const arrived = streamUntil(`${s.url}api/stream`, (st) => st.items[0]?.text?.includes('Storm Trail') && st.items[0].verdict);
    const posted = await call(`${s.url}api/item`, 'POST', { text: BOOTS });
    assert.equal(posted.status, 200);
    const streamed = await arrived;
    assert.equal(streamed.items[0].verdict.verdict, 'upgrade');
    assert.match(streamed.items[0].verdict.headline, /better than your boots \(Grim Spur\)/);

    const answer = await call(`${s.url}api/ask`, 'POST', { question: 'What next?' });
    assert.match(answer.text, /^\[Test mode\] This is a fixed reply/);
    const sync = (await call(`${s.url}api/sync`, 'POST')).json();
    assert.equal(sync.status, 'ok');
    assert.match(sync.via, /test mode/);
    assert.equal((await call(`${s.url}art/game/2DItems/Armours/Boots/NoSuchBoots.webp`)).status, 404, 'missing art is not fetched');
    assert.equal((await call(`${s.url}api/art-by-name?name=Bronze%20Greaves`)).status, 404);
    const summary = (await call(`${s.url}api/summary.txt`)).text;
    assert.match(summary, /TEST MODE/);

    await new Promise((r) => setTimeout(r, 400)); // let any late background work happen
    const end = (await call(`${s.url}api/state`)).json();
    assert.deepEqual(end.testMode.refused, [], 'the companion asked its own door for nothing');
  } finally { await s.stop(); }
  assert.deepEqual(tripped(trip), [], 'nothing reached past the companion: no program, signal, connection or live write');
  assert.ok(!existsSync(s.temp), 'the temp folder is removed on stop');
});

test('the tripwire itself blocks and records every kind of escape', async () => {
  const trip = tripLog();
  const probe = join(scratch, 'probe.mjs');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(probe, `
    import { execFile } from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    import net from 'node:net';
    const tries = [
      () => execFile('true'),
      () => process.kill(process.ppid, 0),
      () => net.connect(1, '127.0.0.1').on('error', () => {}),
      () => writeFileSync(${JSON.stringify(join(LIVE_DATA, 'no-such-folder', 'probe'))}, 'x'),
    ];
    for (const t of tries) { try { t(); } catch {} }
    try { await fetch('http://127.0.0.1:1/'); } catch {}
  `);
  const child = spawn(process.execPath, ['--import', TRIPWIRE, probe], { env: { ...process.env, TRIPWIRE_LOG: trip }, stdio: 'ignore' });
  await new Promise((r) => child.once('exit', r));
  assert.deepEqual(tripped(trip).map((t) => t.kind), ['program', 'signal', 'connection', 'live folder write', 'fetch']);
});

// Starts the server directly with the given settings and returns how it ended within 10 seconds.
async function refusal(env) {
  const trip = tripLog();
  const child = spawn(process.execPath, ['--import', TRIPWIRE, join(root, 'companion/server.mjs')], {
    env: { ...process.env, POE2_COMPANION_TEST: '1', POE2_COMPANION_ART: emptyArt(), TRIPWIRE_LOG: trip, POE2_COMPANION_DATA: '', POE2_COMPANION_PORT: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  let timer;
  const ended = await Promise.race([new Promise((r) => child.once('exit', (code) => r({ code }))), new Promise((r) => { timer = setTimeout(() => r(null), 10000); })]);
  clearTimeout(timer);
  if (!ended) { child.kill('SIGKILL'); await new Promise((r) => child.once('exit', r)); }
  return { ended, out, tripped: tripped(trip) };
}

test('test mode refuses the live data folder, the live port, and missing settings', async () => {
  const own = join(scratch, 'own-data');
  // The live service changes one name in its own folder while this runs: its in-town flag comes and
  // goes as the player plays (companion/lib/townflag.mjs). That is not a refused server's doing, so the flag
  // is left out of the comparison; every other name still counts.
  const liveNames = () => (existsSync(LIVE_DATA) ? readdirSync(LIVE_DATA).filter((n) => n !== 'in-town').sort() : []);
  const liveBefore = liveNames();
  const cases = [
    [{ POE2_COMPANION_DATA: LIVE_DATA, POE2_COMPANION_PORT: '0' }, /is the live data folder/],
    [{ POE2_COMPANION_DATA: `${LIVE_DATA}/`, POE2_COMPANION_PORT: '0' }, /is the live data folder/],
    [{ POE2_COMPANION_DATA: `${LIVE_DATA}/../data`, POE2_COMPANION_PORT: '0' }, /is the live data folder/],
    [{ POE2_COMPANION_DATA: dirname(LIVE_DATA), POE2_COMPANION_PORT: '0' }, /is the live data folder .* or holds it/],
    [{ POE2_COMPANION_DATA: join(LIVE_DATA, 'inside'), POE2_COMPANION_PORT: '0' }, /is the live data folder/],
    [{ POE2_COMPANION_DATA: own, POE2_COMPANION_PORT: '47822' }, /is the live port 47822/],
    [{ POE2_COMPANION_PORT: '0' }, /POE2_COMPANION_DATA must name a data folder/],
    [{ POE2_COMPANION_DATA: own }, /POE2_COMPANION_PORT must be set/],
  ];
  for (const [env, why] of cases) {
    const r = await refusal(env);
    assert.ok(r.ended, `it refused at once, not ran (${JSON.stringify(env)}):\n${r.out}`);
    assert.equal(r.ended.code, 2, r.out);
    assert.match(r.out, /refuses to start in test mode/);
    assert.match(r.out, why);
    assert.doesNotMatch(r.out, /dashboard on/);
    assert.deepEqual(r.tripped, []);
  }
  assert.deepEqual(liveNames(), liveBefore, 'nothing was added to the live data folder');
  assert.ok(!existsSync(join(LIVE_DATA, 'inside')));
});

test('no companion module reaches outside except through companion/lib/outside.mjs', () => {
  const files = [join(root, 'companion/server.mjs'), ...readdirSync(join(root, 'companion/lib')).filter((f) => f.endsWith('.mjs') && f !== 'outside.mjs').map((f) => join(root, 'companion/lib', f))];
  const banned = [
    [/from 'node:(child_process|net|tls|https|dgram|dns)'/, 'imports a module that reaches outside'],
    [/(^|[^.\w])fetch\s*\(/m, 'calls fetch'],
    [/= fetch\b/, 'keeps fetch'],
    [/process\.kill\s*\(/, 'sends a signal'],
    [/import\s*\(/, 'imports a module at run time'],
  ];
  for (const file of files) {
    const code = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const [re, what] of banned) assert.doesNotMatch(code, re, `${file} ${what}`);
    const http = /import \{([^}]*)\} from 'node:http'/.exec(code);
    if (http) assert.deepEqual(http[1].split(',').map((x) => x.trim()), ['createServer'], `${file} uses node:http for more than its own server`);
  }
});
