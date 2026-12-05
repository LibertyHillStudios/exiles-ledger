// More than one build guide: loading the set, choosing one per character, advice from a guide's
// data alone, the server's guide choice, and the importer's parsing. The second guide used here
// (tests/fixtures/guides/test-fixture-sorceress) is made up and marked as a fixture.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { advise, judgeItem } from '../companion/lib/advisor.mjs';
import { normalizeCharacter } from '../companion/lib/character.mjs';
import { chooseGuide, describeGuide, loadGuides } from '../companion/lib/guides.mjs';
import { parseItemText } from '../companion/lib/itemtext.mjs';
import { buildFromDocument, slugFor, slugFromUrl } from '../tools/import-mobalytics.mjs';
import { fixtureData, startTestServer } from '../tools/test-server.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const REAL = join(root, 'guide/builds');
const FIXTURES = join(root, 'tests/fixtures/guides');
const MERC = 'test-fixture-mercenary';
const FIXTURE = 'test-fixture-sorceress';
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const tree = json('companion/data/tree.json');
const raw = json('tests/fixtures/character.json');
const character = (cls, asc) => { const c = normalizeCharacter(structuredClone(raw), tree, '2026-11-20T19:45:00.000Z'); if (cls) { c.class = cls; c.ascendancy = asc; } return c; };
const both = () => loadGuides([REAL, FIXTURES], { fixtures: true });

test('the guides are read from guide/builds, and a fixture guide only when fixtures are allowed', () => {
  const real = loadGuides([REAL, FIXTURES]);
  assert.deepEqual(real.map((g) => g.slug), [], 'outside test mode a fixture is never loaded');
  const all = both();
  assert.deepEqual(all.map((g) => g.slug), [MERC, FIXTURE]);
  assert.equal(all[0].hasNotes, true);
  assert.equal(all[0].build.source.author, 'test fixture');
  const fx = describeGuide(all[1]);
  assert.equal(fx.fixture, true);
  assert.equal(fx.hasNotes, false);
  assert.match(fx.name, /^TEST FIXTURE/);
  assert.deepEqual([fx.class, fx.ascendancy], ['Sorceress', 'Stormweaver']);
  assert.ok(!existsSync(join(root, 'guide/build.json')) && !existsSync(join(root, 'guide/notes.json')), 'the guide moved into its folder');
});

test('a character follows its pinned guide, else the one that fits its class, else none', () => {
  const guides = both();
  const mine = character();
  assert.deepEqual([chooseGuide(guides, mine).guide?.slug, chooseGuide(guides, mine).why], [MERC, 'fits']);
  const sorc = character('Sorceress', 'Stormweaver');
  assert.deepEqual([chooseGuide(guides, sorc).guide?.slug, chooseGuide(guides, sorc).why], [FIXTURE, 'fits']);
  const pinned = chooseGuide(guides, mine, { Ashfall: FIXTURE });
  assert.deepEqual([pinned.guide.slug, pinned.why], [FIXTURE, 'pinned']);
  assert.match(pinned.reason, /You chose TEST FIXTURE/);
  const warrior = chooseGuide(guides, character('Warrior', 'Titan'));
  assert.deepEqual([warrior.guide, warrior.why], [null, 'none']);
  assert.match(warrior.reason, /No guide here is written for the Warrior/);
  const gone = chooseGuide(guides, mine, { Ashfall: 'deleted-guide' });
  assert.deepEqual([gone.guide.slug, gone.why], [MERC, 'fits']);
  assert.match(gone.reason, /\(deleted-guide\) is no longer here/);
  // Two guides for one class: the ascendancy decides, and when it cannot, none is guessed.
  const twin = { ...guides[1], slug: 'twin', build: { ...guides[1].build, source: { ...guides[1].build.source, tags: ['class: Sorceress', 'ascendancy: Chronomancer'] } } };
  assert.equal(chooseGuide([...guides, twin], sorc).guide.slug, FIXTURE);
  const twin2 = { ...twin, slug: 'twin2', build: { ...twin.build, source: { ...twin.build.source, tags: ['class: Sorceress', 'ascendancy: Stormweaver'] } } };
  const torn = chooseGuide([...guides, twin2], sorc);
  assert.deepEqual([torn.guide, torn.why], [null, 'none']);
  assert.match(torn.reason, /2 guides are written for the Stormweaver: choose one/);
});

test('a guide with no notes.json still gives the steps that come from its data', () => {
  const fx = both().find((g) => g.slug === FIXTURE);
  const c = character('Sorceress', 'Stormweaver');
  const a = advise(c, fx.build, fx.notes, tree);
  assert.equal(a.bracket.title, 'lvl 1-40 (fixture)');
  const titles = a.steps.map((s) => s.title);
  assert.ok(titles.includes('Add Fixture Bolt with Fixture Support I'), 'skills and supports from its data');
  assert.ok(titles.includes('Next passive: Hard to Kill (2 points)'), 'passives from its data');
  assert.deepEqual(a.passives.order[0].path.map((p) => p.name), ['Life Regeneration', 'Hard to Kill']);
  const life = a.steps.find((s) => /maximum Life/.test(s.title));
  assert.ok(life, 'gear for the bracket from its data');
  assert.match(life.detail, /has life on the helmet \(\+40\)\. When you replace/);
  assert.ok(titles.some((t) => /Ruby Ring is a plain white item/.test(t)), 'the general checks');
  assert.ok(!titles.some((t) => /^Replace your boots|^Level up Frost Wall|^Weapon:|^At level|^You can make|Aftershock/.test(t)), `no rule from another guide: ${titles.join(' | ')}`);
  assert.ok(titles.includes('Frost Wall is not in the build and holds Cold Exposure'), 'a skill the guide does not use is pointed out from its data');
  assert.ok(a.steps.every((s) => ['Guide', 'Check'].includes(s.source) && s.detail.length > 20));
  // An item is judged without the rules this guide does not have.
  const slow = parseItemText('Item Class: Boots\nRarity: Rare\nSlow Trail\nBronze Greaves\n--------\nItem Level: 24\n--------\n+48 to maximum Life\n+21% to Lightning Resistance\n');
  const v = judgeItem(slow, c, fx.build, fx.notes);
  assert.notEqual(v.verdict, 'skip', 'no boots rule without notes');
  assert.match(v.basis, /^This compares only maximum Life, resistances, movement speed and added damage to attacks \(lvl 1-40 \(fixture\)\)/);
});

const call = (url, method = 'GET', body = null) => new Promise((resolve, reject) => {
  const req = request(url, { method, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { text += d; });
    res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(text) }));
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});

test('the server says which guide is in use and why, and a pin changes it and is kept', async (t) => {
  const art = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-guides-art-'));
  t.after(() => rmSync(art, { recursive: true, force: true }));
  const s = await startTestServer({ guides: [FIXTURES], art });
  try {
    let st = (await call(`${s.url}api/state`)).json();
    assert.deepEqual([st.guide.inUse, st.guide.why, st.guide.fits, st.guide.pinned], [MERC, 'fits', true, null]);
    assert.deepEqual(st.guide.available.map((g) => g.slug), [MERC, FIXTURE]);
    assert.equal(st.advice.bracket.title, 'lvl 15-32');
    assert.equal((await call(`${s.url}api/guide`)).json().build.source.author, 'test fixture');

    const pin = await call(`${s.url}api/guide-choice`, 'POST', { character: 'Ashfall', slug: FIXTURE });
    assert.equal(pin.status, 200);
    assert.deepEqual([pin.json().guide.inUse, pin.json().guide.why], [FIXTURE, 'pinned']);
    st = (await call(`${s.url}api/state`)).json();
    assert.equal(st.advice.bracket.title, 'lvl 1-40 (fixture)');
    const g = (await call(`${s.url}api/guide`)).json();
    assert.deepEqual([g.slug, g.inUse, g.build.source.fixture], [FIXTURE, true, true]);
    assert.deepEqual(g.notes.milestones, [], 'a guide without notes is served with empty rules the page can read');
    assert.deepEqual(JSON.parse(readFileSync(join(s.dataDir, 'selected.json'), 'utf8')).guides, { Ashfall: FIXTURE }, 'kept with the character choice');

    assert.equal((await call(`${s.url}api/guide-choice`, 'POST', { character: 'Ashfall', slug: 'no-such-guide' })).status, 400);
    assert.equal((await call(`${s.url}api/guide-choice`, 'POST', { character: 'nobody', slug: FIXTURE })).status, 400);
    assert.equal((await call(`${s.url}api/guide?slug=no-such-guide`)).status, 404);

    const unpin = (await call(`${s.url}api/guide-choice`, 'POST', { character: 'Ashfall', slug: null })).json();
    assert.deepEqual([unpin.guide.inUse, unpin.guide.why], [MERC, 'fits']);
    assert.deepEqual(JSON.parse(readFileSync(join(s.dataDir, 'selected.json'), 'utf8')).guides, {});
  } finally { await s.stop(); }

  // A character no guide is written for: none, with the general checks and the reason.
  const w = await startTestServer({ guides: [FIXTURES], art, prepare: (dir) => fixtureData(dir, (r) => { r.character.class = 'Warrior1'; return r; }) });
  try {
    const st = (await call(`${w.url}api/state`)).json();
    assert.deepEqual([st.guide.inUse, st.guide.why, st.guide.fits, st.advice.bracket], [null, 'none', false, null]);
    assert.match(st.guide.reason, /No guide here is written for the Warrior/);
    assert.ok(st.advice.steps.length > 0);
    const g = (await call(`${w.url}api/guide`)).json();
    assert.equal(g.inUse, false, 'the guide shown is not in use');
  } finally { await w.stop(); }
});

test('the importer turns a Mobalytics document into a guide shaped like the ones here', () => {
  const doc = json('tests/fixtures/mobalytics-document.json');
  const made = buildFromDocument(doc, '2026-12-02T00:00:00.000Z');
  assert.deepEqual(buildFromDocument(doc, '2026-12-02T00:00:00.000Z'), made, 'pure: the same document gives the same guide');
  const fub = json(`tests/fixtures/guides/${MERC}/build.json`);
  const keys = (o) => Object.keys(o).sort();
  assert.deepEqual(keys(made), keys(fub));
  assert.deepEqual(keys(made.source), keys(fub.source).filter((k) => k !== 'fixture'));
  for (const b of made.brackets) {
    assert.deepEqual(keys(b), keys(fub.brackets[1]));
    assert.deepEqual(keys(b.equipment), keys(fub.brackets[1].equipment));
    assert.deepEqual(keys(b.skills), keys(fub.brackets[1].skills));
    assert.deepEqual(keys(b.passives), keys(fub.brackets[1].passives));
  }
  const [first, second] = made.brackets;
  assert.deepEqual(keys(first.equipment.slots.helmet), keys(fub.brackets[1].equipment.slots.helmet));
  assert.deepEqual(keys(first.skills.gems[0]), keys(fub.brackets[1].skills.gems[0]));
  assert.deepEqual(keys(first.passives.mainOrder[0]), keys(fub.brackets[1].passives.mainOrder[0]));
  assert.deepEqual(keys(made.questRewards[0]), keys(fub.questRewards[0]));
  assert.deepEqual([first.id, first.title, first.levels], ['0', 'lvl 1-20', { from: 1, to: 20 }]);
  assert.deepEqual(second.levels, { from: 21, to: 21 });
  assert.deepEqual(first.skills.gems[0].supports, ['Fixture Support II']);
  assert.deepEqual(first.passives.main, [28370, 11916, 50609]);
  assert.deepEqual(first.passives.attributes, { 11916: 'int' });
  assert.deepEqual(first.equipment.slots.weapon.runes, ['Fixture Rune']);
  assert.equal(first.summary, 'Fixture summary.');
  assert.equal(first.equipment.notes, 'Fixture gear words.');
  assert.deepEqual([made.overview, made.howItWorks, made.source.video, made.source.importedAt], ['Fixture overview.', 'Fixture workings.', 'https://example.invalid/fixture-video', '2026-12-02T00:00:00.000Z']);
  assert.deepEqual(made.source.tags, ['class: Sorceress', 'ascendancy: Stormweaver']);
  assert.equal(made.source.url, 'https://mobalytics.gg/poe-2/builds/test-fixture-made-up-guide');
  assert.equal(slugFor(doc), 'test-fixture-made-up-guide');
  assert.equal(slugFromUrl('https://mobalytics.gg/poe-2/builds/some-build-name'), 'some-build-name');
  assert.equal(slugFromUrl('https://www.pathofexile.com/forum/view-thread/1'), null);
  // The imported guide works with the advice as it is.
  const early = character('Sorceress', 'Stormweaver');
  early.level = 10; // inside the document's "lvl 1-20" bracket
  const a = advise(early, made, null, tree);
  assert.equal(a.bracket.title, 'lvl 1-20');
  assert.ok(a.steps.some((s) => s.title === 'Next passive: Hard to Kill (2 points)'));
  assert.ok(a.steps.some((s) => s.title === 'Add Fixture Bolt with Fixture Support II'));
});
