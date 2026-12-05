// Boss tips: the import that keeps only steps a quote supports, the act and marks worked out from
// the game log's areas, and the server, summary and questions box that show the boss for where
// the character is. The server runs only as a test copy (tools/test-server.mjs).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPrompt } from '../companion/lib/ask.mjs';
import { actView, bossLines, bossState, olderLine, whereNow } from '../companion/lib/bosses.mjs';
import { importBossTips, onlyLeavesWordsOut, splitSteps, stepKey } from '../tools/import-boss-tips.mjs';
import { fixtureData, startTestServer } from '../tools/test-server.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Made-up tips: the bosses and areas are the game's, every step and source is invented.
const TIPS = join(root, 'tests/fixtures/boss-tips.json');
const tips = JSON.parse(readFileSync(TIPS, 'utf8'));
const scratch = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-bosses-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const mercenary = { name: 'Ashfall', class: 'Mercenary', gameVersion: '0.5.5h' };
const ACT2_SEEN = new Map([['The Halani Gates', '2026-12-02T23:40:00.000Z'], ['The Bone Pits', '2026-12-02T23:31:00.000Z'], ['Buried Shrines', '2026-12-02T22:04:00.000Z'], ['The Titan Grotto', '2026-12-02T23:14:00.000Z']]);

// A made-up boss for the import tests: the words are invented, only the shape is the research's.
const madeUp = () => [{
  act: 'Act 9', boss: 'Test Boss', area: 'Test Arena', required: true, reward: null, notFound: null,
  dangers: [{ what: 'A test slam.', confidence: 'confirmed', do: '1. Roll away from the red slam. 2. Bring cold resistance.', sources: [{ url: 'https://maxroll.gg/test', quote: 'The boss does a slam that can be rolled away from.', pageDateOrPatch: 'Updated April 7, 2025 (0.2 Dawn of the Hunt)', readOn: '2026-12-02' }] }],
}];
const ruleFor = (research, step, ruling) => {
  const d = research[0].dangers[0];
  const text = splitSteps(d.do)[step];
  return { key: stepKey(text, d.sources.map((s) => s.quote)), boss: 'Test Boss', in: 'danger 1', step: step + 1, text, ...ruling };
};

test('the import keeps a supported step, trims a clause, removes an unsupported step, and says why', () => {
  const r = madeUp();
  const { out, errors } = importBossTips(r, { rulings: [
    ruleFor(r, 0, { keep: [0], trimmedTo: 'Roll away from the slam.', why: '"Red" is in no quote.' }),
    ruleFor(r, 1, { remove: 'No quote mentions cold resistance.' }),
  ] });
  assert.deepEqual(errors, []);
  assert.deepEqual(out.bosses[0].dangers[0].steps, [{ text: 'Roll away from the slam.', sources: [0] }]);
  assert.deepEqual(out.removed.map((x) => [x.text, x.kept || null, x.why]), [
    ['Roll away from the red slam.', 'Roll away from the slam.', '"Red" is in no quote.'],
    ['Bring cold resistance.', null, 'No quote mentions cold resistance.'],
  ]);
  assert.equal(out.bosses[0].dangers[0].sources[0].patch, '0.2');
  assert.equal(out.bosses[0].dangers[0].sources[0].site, 'Maxroll');
});

test('the import refuses a step with no ruling, a trim that adds a word, and a quote that does not exist', () => {
  const r = madeUp();
  const ok = ruleFor(r, 1, { remove: 'No quote mentions cold resistance.' });
  assert.match(importBossTips(r, { rulings: [ok] }).errors.join('\n'), /no ruling for "Roll away from the red slam\."/);
  assert.match(importBossTips(r, { rulings: [ok, ruleFor(r, 0, { keep: [0], trimmedTo: 'Roll quickly away from the slam.', why: 'x' })] }).errors.join('\n'), /adds or reorders words/);
  assert.match(importBossTips(r, { rulings: [ok, ruleFor(r, 0, { keep: [3] })] }).errors.join('\n'), /quote numbers that do not exist/);
  assert.equal(onlyLeavesWordsOut('Roll away from the red slam.', 'Roll from the slam.'), true);
  assert.equal(onlyLeavesWordsOut('Roll away from the red slam.', 'Slam away.'), false, 'reordered words are not a trim');
});

test('the next boss is the first unvisited one after the furthest area entered, and where the player stands leads', () => {
  const next = actView(tips, 'Act 2', { here: 'The Ardura Caravan', visits: ACT2_SEEN, character: mercenary });
  assert.equal(next.bosses[next.lead].boss, 'Tor Gul, the Defiler');
  assert.ok(next.bosses[next.lead].next);
  assert.deepEqual(next.bosses.filter((b) => b.visited).map((b) => b.area), ['The Halani Gates', 'The Bone Pits', 'Buried Shrines', 'The Titan Grotto']);
  assert.equal(next.bosses.find((b) => b.boss === 'Rathbreaker').next, false, 'an early boss whose area is not in the log is not "next"');

  const here = actView(tips, 'Act 2', { here: 'The Dreadnaught', visits: ACT2_SEEN, character: mercenary, gameRunning: true });
  assert.equal(here.bosses[here.lead].boss, 'Jamanra, the Abomination');
  assert.ok(here.bosses[here.lead].here);
  assert.equal(here.bosses.filter((b) => b.next).length, 0, 'nothing after the last boss is next');
});

test('with the game closed and no live area, the act comes from the newest area whose act is known', () => {
  const log = [
    { at: '2026-12-03T00:15:49.000Z', area: 'The Ardura Caravan', act: null },
    { at: '2026-12-03T00:09:39.000Z', area: 'Path of Mourning', act: null },
    { at: '2026-12-02T23:40:00.000Z', area: 'The Halani Gates', act: null },
  ];
  assert.deepEqual(whereNow(tips, { area: null, act: null, gameRunning: false }, log), { area: 'The Ardura Caravan', act: 'Act 2', actFrom: 'The Halani Gates', from: 'last known', at: '2026-12-03T00:15:49.000Z' });
  const s = bossState(tips, { live: { area: null, gameRunning: false }, areaLog: log, visits: ACT2_SEEN, character: mercenary });
  assert.equal(s.view.act, 'Act 2');
  assert.equal(s.view.bosses[s.view.lead].boss, 'Tor Gul, the Defiler');
  assert.equal(bossState(tips, { live: {}, areaLog: [], visits: new Map(), character: mercenary }).view, null);
  // An area the tips do not name takes its act from the game's area code.
  assert.equal(whereNow(tips, { area: 'Some Town', act: 3, gameRunning: true }, []).act, 'Act 3');
});

test('a source from an older patch says so in a plain line; a current one does not', () => {
  assert.equal(olderLine({ patch: '0.2' }, '0.5.5h'), 'This page is from patch 0.2; the fight may have changed.');
  assert.equal(olderLine({ patch: '0.5.0' }, '0.5.5h'), null);
  assert.equal(olderLine({ patch: null, updated: '2025-09-22' }, '0.5.5h'), 'This page was last updated September 22, 2025, before patch 0.5; the fight may have changed.');
  assert.equal(olderLine({ patch: null, updated: '2026-11-24' }, '0.5.5h'), null);
  assert.equal(olderLine({ patch: '0.5' }, '1.0.0'), 'This page is from patch 0.5; the fight may have changed.');
});

test('notes written for one class show only for that class', () => {
  const tor = (c) => actView(tips, 'Act 2', { here: 'The Spires of Deshar', visits: new Map(), character: c }).bosses.find((b) => b.boss === 'Tor Gul, the Defiler');
  assert.ok(tor(mercenary).classNotes.length > 0);
  assert.equal(tor({ ...mercenary, class: 'Witch' }).classNotes.length, 0);
});

test('the summary and the questions box get the boss for where the player is, with its sources', () => {
  const b = bossState(tips, { live: { area: 'The Spires of Deshar', act: 2, gameRunning: true }, areaLog: [], visits: ACT2_SEEN, character: mercenary });
  const lines = bossLines(b).join('\n');
  assert.match(lines, /You are here: Tor Gul, the Defiler, in The Spires of Deshar\./);
  assert.match(lines, /1\. Fixture step 9\.1: watch which side .* Source: Test fixture, Updated April 7, 2025, written for patch 0\.2 \(This page is from patch 0\.2; the fight may have changed\)/);
  const prompt = buildPrompt({ question: 'How do I beat this boss?', state: { character: null, live: null, advice: null, bosses: b }, bracket: null, build: null });
  assert.match(prompt, /# The boss for where the character is/);
  assert.match(prompt, /You are here: Tor Gul/);
});

const call = (url) => new Promise((resolve, reject) => {
  request(url, (res) => { let t = ''; res.setEncoding('utf8'); res.on('data', (d) => { t += d; }); res.on('end', () => resolve(t)); }).on('error', reject).end();
});

test('the test server marks the boss whose area the log shows, and the areas in events.jsonl as visited', async () => {
  const data = join(scratch, 'data');
  fixtureData(data);
  writeFileSync(join(data, 'events.jsonl'), [
    { at: '2026-12-02T22:04:00.000Z', type: 'area', text: 'Buried Shrines', town: false, areaLevel: 23 },
    { at: '2026-12-02T23:14:00.000Z', type: 'area', text: 'The Titan Grotto', town: false, areaLevel: 25 },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n');
  // A game log made for this test. "G2_test" is not a real area code; only its act number is read.
  const log = join(scratch, 'client.txt');
  writeFileSync(log, [
    '2026/12/02 18:00:00 1 b2c3d4e5 [DEBUG Client 212] Generating level 30 area "G2_test" with seed 1',
    '2026/12/02 18:00:01 2 c3d4e5f6 [INFO Client 212] [SCENE] Set Source [The Spires of Deshar]',
  ].join('\n') + '\n');
  const s = await startTestServer({ data, clientLog: log, bossTips: TIPS });
  try {
    const state = JSON.parse(await call(`${s.url}api/state`));
    const v = state.bosses.view;
    assert.equal(v.act, 'Act 2');
    assert.equal(v.bosses[v.lead].boss, 'Tor Gul, the Defiler');
    assert.ok(v.bosses[v.lead].here);
    assert.deepEqual(v.bosses.filter((b) => b.visited).map((b) => b.area).sort(), ['Buried Shrines', 'The Spires of Deshar', 'The Titan Grotto']);
    assert.match(await call(`${s.url}api/summary.txt`), /You were last here: Tor Gul, the Defiler/);
    const all = JSON.parse(await call(`${s.url}api/bosses`));
    assert.deepEqual(all.acts.map((a) => a.act), ['Act 2']);
  } finally { await s.stop(); }
});
