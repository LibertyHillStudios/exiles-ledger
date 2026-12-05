#!/usr/bin/env node
// Starts a test copy of the companion: the only way the server is ever started for testing.
//
//   node tools/test-server.mjs [--data <folder>] [--guides <folder>] [--log <Client.txt>] [--art <folder>] [--alt-gear <settings file>]
//
// It copies a data folder (the made-up test character by default, or the folder given, which may be
// the live one: that is only read) into a fresh temp folder, starts the server in test mode on a
// free port, and prints the address. Ctrl+C stops the server and removes the temp folder.
//
// Test mode starts no program (no Path of Building, no clipboard watcher, no claude command), reads
// no game log unless one is given, and asks no website for anything; the art already on disk is
// served. The server refuses the live data folder and the live port.
//
// With the made-up character it also loads the made-up guides and boss tips in tests/fixtures,
// which are marked as fixtures and are never loaded outside test mode. With --data it loads the
// guides in guide/builds, and --guides adds a folder of them.
//
// From code (the tests): const s = await startTestServer({ ... }); ...; await s.stop();
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE_CHARACTER = join(root, 'tests/fixtures/character.json');
export const FIXTURE_GUIDES = join(root, 'tests/fixtures/guides');
export const FIXTURE_BOSS_TIPS = join(root, 'tests/fixtures/boss-tips.json');

// A data folder holding the fixture character, saved the way the server saves a synced one.
export function fixtureData(dir, edit = (raw) => raw) {
  const raw = edit(JSON.parse(readFileSync(FIXTURE_CHARACTER, 'utf8')));
  const c = raw.character;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'character.json'), JSON.stringify({ fetchedAt: '2026-11-20T19:45:00.000Z', raw, characters: [{ name: c.name, class: c.class, league: c.league, level: c.level, current: true }] }));
  return dir;
}

// `guides` and `bossTips` default to the made-up ones when the made-up character is used.
export async function startTestServer({ data = null, prepare = null, guides = null, bossTips = undefined, clientLog = null, art = null, altGear = null, nodeArgs = [], env = {}, timeoutMs = 20000 } = {}) {
  const temp = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-test-server-'));
  const dataDir = join(temp, 'data');
  try {
    if (data) cpSync(data, dataDir, { recursive: true });
    else fixtureData(dataDir);
    prepare?.(dataDir);
  } catch (e) { rmSync(temp, { recursive: true, force: true }); throw e; }

  const childEnv = { ...process.env, ...env, POE2_COMPANION_TEST: '1', POE2_COMPANION_DATA: dataDir, POE2_COMPANION_PORT: '0' };
  delete childEnv.POE2_COMPANION_CONFIG;
  // The player's choices for the alt gear tab, and nothing else of the player's settings: a settings file of the copy's own that holds only them.
  if (altGear) { writeFileSync(join(temp, 'config.json'), JSON.stringify({ altGear })); childEnv.POE2_COMPANION_CONFIG = join(temp, 'config.json'); }
  guides ??= data ? [] : [FIXTURE_GUIDES];
  if (bossTips === undefined) bossTips = data ? null : FIXTURE_BOSS_TIPS;
  if (guides.length) childEnv.POE2_COMPANION_GUIDES = guides.map((g) => resolve(g)).join(':'); else delete childEnv.POE2_COMPANION_GUIDES;
  if (bossTips) childEnv.POE2_COMPANION_BOSS_TIPS = resolve(bossTips); else delete childEnv.POE2_COMPANION_BOSS_TIPS;
  if (clientLog) childEnv.POE2_COMPANION_CLIENT_LOG = resolve(clientLog); else delete childEnv.POE2_COMPANION_CLIENT_LOG;
  if (art) childEnv.POE2_COMPANION_ART = resolve(art); else delete childEnv.POE2_COMPANION_ART;

  const child = spawn(process.execPath, [...nodeArgs, join(root, 'companion/server.mjs')], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const exited = new Promise((r) => child.once('exit', (code, sig) => r({ code, sig })));

  // Stops the server (by the handle of the process started here) and removes the temp folder.
  // Every call waits for the same single stop.
  let stopping = null;
  const stop = () => (stopping ??= stopNow());
  const stopNow = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM'); // the child this call started, by its own handle
      let timer;
      const done = await Promise.race([exited, new Promise((r) => { timer = setTimeout(() => r(null), 5000); })]);
      clearTimeout(timer);
      if (!done) { child.kill('SIGKILL'); await exited; }
    }
    rmSync(temp, { recursive: true, force: true });
  };

  const url = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => reject(new Error(`The test server did not start within ${timeoutMs} ms:\n${output}`)), timeoutMs);
    const look = () => {
      const m = /test server ready on (http:\/\/127\.0\.0\.1:\d+\/)/.exec(output); // printed once start-up is done
      if (m) { clearTimeout(timer); resolveUrl(m[1]); }
    };
    child.stdout.on('data', look);
    exited.then(({ code, sig }) => { clearTimeout(timer); reject(new Error(`The test server stopped before it started (${code ?? sig}):\n${output}`)); });
  }).catch(async (e) => { await stop(); throw e; });

  return { url, port: Number(new URL(url).port), pid: child.pid, dataDir, temp, output: () => output, exited, stop };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const guides = opt('--guides');
  if (opt('--data') && !existsSync(opt('--data'))) { console.error(`No such folder: ${opt('--data')}`); process.exit(2); }
  // --alt-gear <settings file>: only that file's `altGear` part is read (which tab, what gets room first).
  const altGear = opt('--alt-gear') ? JSON.parse(readFileSync(opt('--alt-gear'), 'utf8')).altGear || null : null;
  // The made-up character comes with the made-up guides and boss tips.
  const made = !opt('--data');
  const s = await startTestServer({ data: opt('--data'), guides: [...(made ? [FIXTURE_GUIDES] : []), ...(guides ? [guides] : [])], clientLog: opt('--log'), art: opt('--art'), altGear });
  console.log(`Test server (test mode) on ${s.url}`);
  console.log(`  process ${s.pid}, data copied to ${s.dataDir}`);
  console.log('  Ctrl+C stops it and removes the copy.');
  let quitting = false;
  const quit = async () => { quitting = true; await s.stop(); console.log('Stopped, and the copy is removed.'); process.exit(0); };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  const { code, sig } = await s.exited;
  await new Promise((r) => setTimeout(r, 500)); // Ctrl+C reaches the server too, as well as this
  if (quitting) return; // quit() finishes the stop
  console.error(`The test server stopped by itself (${code ?? sig}):\n${s.output()}`);
  await s.stop();
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
