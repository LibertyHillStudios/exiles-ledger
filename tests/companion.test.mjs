// Run with: node --test tests/
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { advise, adviseWithoutGuide, bracketFor, guideFits, judgeItem, missingSupports } from '../companion/lib/advisor.mjs';
import { normalizeCharacter, totals } from '../companion/lib/character.mjs';
import { parseFile, parseLine, plain } from '../companion/lib/clientlog.mjs';
import { looksLikeItem, parseItemText } from '../companion/lib/itemtext.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PatchWatch, isCosmetic, keywords, parseForum, parseThread, relevantLines } from '../companion/lib/patchwatch.mjs';
import { PathOfBuilding } from '../companion/lib/pob.mjs';

const json = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const build = json('./fixtures/guides/test-fixture-mercenary/build.json');
const notes = json('./fixtures/guides/test-fixture-mercenary/notes.json');
const tree = json('../companion/data/tree.json');
const raw = json('./fixtures/character.json');
const character = () => normalizeCharacter(structuredClone(raw), tree, '2026-11-20T19:45:00.000Z');

test('the game log gives areas, levels, deaths and rewards, and never chat', async () => {
  const events = await parseFile(new URL('./fixtures/client.txt', import.meta.url));
  const types = events.map((e) => e.type);
  assert.deepEqual(types, ['death', 'area', 'areaName', 'login', 'level', 'passivePoints', 'questReward', 'area', 'areaName', 'afk']);
  assert.equal(events.find((e) => e.type === 'level').level, 25);
  assert.equal(events.find((e) => e.type === 'questReward').reward, '+10% to Cold Resistance');
  assert.deepEqual(events.filter((e) => e.type === 'area').map((e) => [e.act, e.town, e.areaLevel]), [[2, false, 22], [2, true, 32]]);
  assert.equal(events.find((e) => e.type === 'passivePoints').weaponSet, true);
  assert.equal(parseLine('2026/12/02 14:46:00 1 a [INFO Client 1] #Someone: hello'), null);
  assert.equal(parseLine('2026/12/02 14:46:00 1 a [INFO Client 1] @From Friend: hello'), null);
  assert.ok(!JSON.stringify(events).includes('whisper me'));
});

test('game markup becomes the shown text', () => {
  assert.equal(plain('+25% to [Resistances|Cold Resistance]'), '+25% to Cold Resistance');
  assert.equal(plain('60% increased [Physical] Damage'), '60% increased Physical Damage');
});

test('the character keeps what the game sent', () => {
  const c = character();
  assert.equal(c.name, 'Ashfall');
  assert.equal(c.ascendancy, 'Gemling Legionnaire');
  assert.equal(c.league, 'Standard');
  assert.equal(c.level, 25);
  const weapon = c.equipment.find((i) => i.slot === 'weapon');
  assert.equal(weapon.base, 'Varnished Crossbow');
  assert.deepEqual(weapon.socketed, ['Lesser Iron Rune', 'Lesser Iron Rune']);
  assert.ok(weapon.explicit.includes('64% increased Physical Damage'));
  assert.deepEqual(weapon.crafted, ['Adds 5 to 9 Cold Damage']);
  const grenade = c.skills.find((s) => s.name === 'Siege Ballista');
  assert.equal(grenade.level, 7);
  assert.deepEqual(grenade.supports.map((s) => s.name).sort(), ['Ammo Conservation II', 'Armour Break II']);
  assert.equal(c.passives.allocated.length, 32);
  assert.equal(c.equipment.find((i) => i.slot === 'flaskMana').requiredLevel, 10);
  const t = totals(c);
  assert.deepEqual([t.life, t.fire, t.cold, t.lightning, t.movementSpeed], [33, 23, 35, 9, 0]);
});

test('advice follows the guide bracket for the level', () => {
  assert.equal(bracketFor(build, 25).title, 'lvl 15-32');
  assert.equal(bracketFor(build, 33).title, 'lvl 33-51');
  assert.equal(bracketFor(build, 52).title, 'lvl 52 Swap');
  assert.equal(bracketFor(build, 1).title, 'lvl 1-14');
});

test('advice names what this character is missing', () => {
  const a = advise(character(), build, notes, tree);
  const titles = a.steps.map((s) => s.title);
  assert.ok(titles.some((t) => /^Replace your boots: Grim Spur has no movement speed/.test(t)), 'boots without movement speed');
  assert.ok(titles.some((t) => /Ruby Ring is a plain white item/.test(t)), 'white ring');
  assert.ok(titles.some((t) => /third socket to Siege Ballista, then socket Aftershock I/.test(t)), 'third socket');
  assert.ok(titles.some((t) => /new mana flask: yours is the level 10 one/.test(t)), 'old mana flask');
  assert.ok(!titles.some((t) => /life flask/.test(t)), 'the life flask is current');
  assert.ok(titles.some((t) => /^Next passive: Relentless \(1 point\)/.test(t)), 'next passive');
  assert.ok(!titles.some((t) => /Voltaic Grenade/.test(t) && !/At level 31/.test(t)), 'Voltaic Grenade waits for level 31');
  assert.ok(a.steps.every((s) => ['Guide', 'Check'].includes(s.source) && s.detail.length > 20));
  assert.deepEqual(a.passives.order[0].path.map((p) => p.name), ['Relentless']);
  assert.deepEqual(a.passives.offGuide.filter((n) => n.kind === 'notable').map((n) => n.name), []);
});

test('fixing something on the character removes its step', () => {
  const c = character();
  c.equipment.find((i) => i.slot === 'boots').explicit.push('20% increased Movement Speed');
  const explosive = c.skills.find((s) => s.name === 'Siege Ballista');
  explosive.sockets = 3;
  explosive.supports.push({ name: 'Aftershock I', icon: null });
  const titles = advise(c, build, notes, tree).steps.map((s) => s.title);
  assert.ok(!titles.some((t) => /boots/.test(t)));
  assert.ok(!titles.some((t) => /Aftershock/.test(t)));
});

test('at level 31 the guide swaps Frost Wall for Voltaic Grenade', () => {
  const c = character();
  c.level = 31;
  const step = advise(c, build, notes, tree).steps.find((s) => /Voltaic Grenade/.test(s.title) && s.area === 'gems');
  assert.ok(step, 'Voltaic Grenade is asked for');
  assert.match(step.detail, /takes the place of Frost Wall/);
});

test('once Voltaic Grenade has taken its place, nothing more is asked of Frost Wall', () => {
  // At level 32: Cold Exposure moved to Voltaic Grenade as the guide says, Frost Wall still on the
  // bar with empty sockets. The advice must not say to put Cold Exposure back.
  const c = character();
  c.level = 32;
  const frost = c.skills.find((s) => s.name === 'Frost Wall');
  frost.supports = [];
  c.skills.push({ ...frost, name: 'Voltaic Grenade', level: 9, supports: [{ name: 'Cold Exposure', icon: null }] });
  const titles = advise(c, build, notes, tree).steps.map((s) => s.title);
  assert.ok(!titles.some((t) => /in Frost Wall|Level up Frost Wall|Frost Wall needs/.test(t)), `no step invests in Frost Wall: ${titles.join(' | ')}`);
  assert.ok(titles.includes('Voltaic Grenade has taken the place of Frost Wall'), 'it says Frost Wall can come off');
  assert.ok(!missingSupports(c, bracketFor(build, c.level), notes).some((m) => m.skill === 'Frost Wall'), 'no support is counted as missing for it');
  // With Frost Wall gone from the bar there is nothing left to say about it.
  c.skills = c.skills.filter((s) => s.name !== 'Frost Wall');
  assert.ok(!advise(c, build, notes, tree).steps.some((s) => /Frost Wall/.test(s.title)));
  // Before level 31 Frost Wall is still the guide's skill and still wants its support.
  const early = character();
  early.level = 30;
  early.skills.find((s) => s.name === 'Frost Wall').supports = [];
  assert.ok(advise(early, build, notes, tree).steps.some((s) => s.title === 'Put Cold Exposure in Frost Wall'));
});

test('past level 52, a character who has not made the swap is compared with the setup before it', () => {
  const c = character();
  c.level = 55;
  const a = advise(c, build, notes, tree);
  assert.equal(a.bracket.title, 'lvl 33-51');
  assert.match(a.steps[0].title, /^You can make the Comet swap when you are ready/);
  assert.match(a.steps[0].detail, /There is no rush/);
  c.skills.push({ name: 'Comet', group: 'SkillSlots', position: 9, level: 13, sockets: 3, supports: [], stats: [], tags: [] });
  assert.equal(advise(c, build, notes, tree).bracket.title, 'lvl 53-68');
});

const BOOTS = `Item Class: Boots
Rarity: Rare
Storm Trail
Bronze Greaves
--------
Armour: 74
--------
Requires: Level 22, 30 Str
--------
Item Level: 24
--------
20% increased Movement Speed
+48 to maximum Life
+21% to Lightning Resistance
`;

test('a copied item is read and judged against what is worn', () => {
  assert.ok(looksLikeItem(BOOTS));
  assert.ok(!looksLikeItem('my password is hunter2'));
  const item = parseItemText(BOOTS);
  assert.equal(item.itemClass, 'Boots');
  assert.equal(item.name, 'Storm Trail');
  assert.equal(item.base, 'Bronze Greaves');
  assert.equal(item.requirements.level, 22);
  assert.deepEqual(item.explicit, ['20% increased Movement Speed', '+48 to maximum Life', '+21% to Lightning Resistance']);
  const v = judgeItem(item, character(), build, notes);
  assert.equal(v.verdict, 'upgrade');
  assert.match(v.headline, /better than your boots \(Grim Spur\)/);
  // What it gains and loses is said as a comparison with the worn piece, never as a list "against it".
  assert.ok(v.reasons.some((r) => /^Compared with Grim Spur: [+-]/.test(r)), v.reasons.join(' | '));
  assert.ok(!v.reasons.some((r) => /Against it/.test(r)));

  const slow = parseItemText(BOOTS.replace('20% increased Movement Speed\n', ''));
  assert.equal(judgeItem(slow, character(), build, notes).verdict, 'skip');
});

test('currency and unusable items get the guide rule', () => {
  const prism = parseItemText("Item Class: Stackable Currency\nRarity: Currency\nGemcutter's Prism\n--------\nStack Size: 1/20\n--------\nAdds 1% quality to a Skill Gem\n");
  assert.equal(prism.stackSize.have, 1);
  const v = judgeItem(prism, character(), build, notes);
  assert.equal(v.verdict, 'keep');
  assert.equal(v.source, 'Guide');
  const bow = parseItemText('Item Class: Bows\nRarity: Magic\nShortbow of the Fox\n--------\nPhysical Damage: 10-20\n--------\nItem Level: 20\n--------\n+8 to Dexterity\n');
  assert.equal(judgeItem(bow, character(), build, notes).verdict, 'skip');
});

test('a character of another class gets the general checks and no guide steps', () => {
  const c = character();
  assert.equal(guideFits(build, c), true);
  c.class = 'Sorceress';
  c.ascendancy = 'Stormweaver';
  assert.equal(guideFits(build, c), false);
  const a = adviseWithoutGuide(c, notes);
  assert.equal(a.bracket, null);
  const titles = a.steps.map((s) => s.title);
  assert.ok(titles.some((t) => /Ruby Ring is a plain white item/.test(t)));
  assert.ok(titles.some((t) => /new mana flask/.test(t)));
  assert.ok(titles.some((t) => /empty jewel socket/.test(t)));
  assert.ok(!titles.some((t) => /boots|Relentless|Aftershock|Weapon:/.test(t)), 'nothing from the Mercenary guide');
});

test('each item carries its full-size art and its size in inventory cells', () => {
  const weapon = character().equipment.find((i) => i.slot === 'weapon');
  assert.equal(weapon.art, '/art/game/2DItems/Weapons/TwoHandWeapons/Crossbows/2HCrossbow04.webp');
  assert.deepEqual(weapon.cells, [2, 4]);
  const shot = character().skills.find((s) => s.name === 'Crossbow Shot');
  assert.match(shot.art, /^\/art\/game\/2DArt\/SkillIcons\//);
  assert.match(shot.supports[0].art, /^\/art\/game\/2DItems\/Gems\//);
});

// Items in the format the running game copies them in.
const REAL = {
  amulet: 'Item Class: Amulets\nRarity: Normal\nAzure Amulet\n--------\nItem Level: 19\n--------\n{ Implicit Modifier \u2014 Mana }\n24(20-30)% increased Mana Regeneration Rate',
  jewel: 'Item Class: Jewels\nRarity: Rare\nSapphire\n--------\nItem Level: 22\n--------\nUnidentified\n--------\nPlace into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.',
  flask: 'Item Class: Mana Flasks\nRarity: Magic\nGiant Mana Flask\n--------\nRecovers 165 Mana over 3.50 Seconds\nConsumes 10 of 75 Charges on use\nCurrently has 0 Charges\n--------\nItem Level: 24\n--------\nUnidentified\n--------\nRight click to drink. Can only hold charges while in belt. Refill at Wells or by killing monsters.',
  uncut: 'Item Class: Uncut Support Gems\nRarity: Currency\nUncut Support Gem (Level 2)\n--------\nCreates a Support Gem\n--------\nRight Click to engrave a Support Gem.',
  augment: 'Item Class: Stackable Currency\nRarity: Currency\nOrb of Augmentation\n--------\nStack Size: 1/30\n--------\nAugments a Magic item with a new random modifier\n--------\nRight click this item then left click a magic item to apply it. Magic items can have up to two random modifiers.',
};

test('items copied in the running game are read the way the game wrote them', () => {
  const amulet = parseItemText(REAL.amulet);
  assert.deepEqual(amulet.implicit, ['24% increased Mana Regeneration Rate'], 'the header line names it an implicit');
  assert.deepEqual(amulet.explicit, []);
  const va = judgeItem(amulet, character(), build, notes);
  assert.equal(va.verdict, 'sidegrade');
  assert.ok(va.reasons.some((r) => /plain white item/.test(r)));

  const jewel = parseItemText(REAL.jewel);
  assert.equal(jewel.unidentified, true);
  const vj = judgeItem(jewel, character(), build, notes);
  assert.equal(vj.verdict, 'use');
  assert.match(vj.headline, /identify it, then put it in your empty jewel socket/);

  const flask = parseItemText(REAL.flask);
  assert.deepEqual(flask.recovers, { amount: 165, kind: 'Mana', seconds: 3.5 });
  const vf = judgeItem(flask, character(), build, notes);
  assert.equal(vf.verdict, 'upgrade');
  assert.match(vf.reasons[0], /recovers 165 Mana over 3.5 seconds; yours recovers 90/);

  const vu = judgeItem(parseItemText(REAL.uncut), character(), build, notes);
  assert.equal(vu.verdict, 'use');
  assert.match(vu.headline, /check its list for Aftershock I/);

  const vo = judgeItem(parseItemText(REAL.augment), character(), build, notes);
  assert.equal(vo.verdict, 'use');
  assert.equal(vo.source, 'Check');
});

test('an empty jewel socket on the tree is pointed out, and a filled one is not', () => {
  const c = character();
  assert.equal(c.passives.jewelSockets, 1);
  assert.ok(advise(c, build, notes, tree).steps.some((s) => /an empty jewel socket/.test(s.title)));
  c.jewels.push({ slot: 'jewel', base: 'Sapphire' });
  assert.ok(!advise(c, build, notes, tree).steps.some((s) => /jewel socket/.test(s.title)));
});

test('patch notes are read from the forum pages and matched to the build', () => {
  const forum = '<div class="title">\n<a href="/forum/view-thread/4016665">0.5.5h Patch Notes</a></div><div class="postBy"><span class="post_date">, Nov 17, 2026, 5:23:33 PM</span></div>';
  assert.deepEqual(parseForum(forum), [{ id: '4016665', url: 'https://www.pathofexile.com/forum/view-thread/4016665', title: '0.5.5h Patch Notes', posted: 'Nov 17, 2026, 5:23:33 PM' }]);
  const thread = '<div class="content"><div class="wrapper">site chrome</div></div><td class="content-container">\n<div class="contentStart"></div>\n<div class="content"><h3>Notes</h3><ul><li>Siege Ballista now deals more damage.</li><li>Fixed a visual bug with Wolves.</li></ul></div>\n<div class="signature">sig</div>';
  const lines = parseThread(thread);
  assert.deepEqual(lines, ['Notes', '- Siege Ballista now deals more damage.', '- Fixed a visual bug with Wolves.']);
  const hits = relevantLines(lines, keywords(build));
  assert.equal(hits.length, 1);
  assert.ok(hits[0].hits.includes('Siege Ballista'));

  // A full content update is laid out differently, with boxes inside boxes and a style block.
  const news = '<table class="forumTable forumPostListTable">\n<tr class="newsPost">\n<td colspan="2"><div class="content"><div class="lbox"><div class="box-content"><h2>Content Update</h2><style type="text/css">.newsPost li { margin: 0 }</style><ul><li>Mortar Cannon now has a 4 second cooldown.</li></ul><div class="spoiler"><div class="spoilerContent"><ul><li>Comet deals more damage.</li></ul></div></div></div></div></div></td>\n</tr><tr><td class="content-container">\n<div class="contentStart"></div>\n<div class="content">nice! Gemling</div>\n<div class="signature"></div></td></tr>';
  const newsLines = parseThread(news);
  assert.deepEqual(newsLines, ['Content Update', '- Mortar Cannon now has a 4 second cooldown.', '- Comet deals more damage.']);
  assert.equal(relevantLines(newsLines, keywords(build)).length, 2);
});

// A fix to a cosmetic (a skin or other microtransaction) is not a change to the build, even when
// it names the build's weapon type. 0.5.5's notes have both kinds of line.
test('patch lines about cosmetics are not shown as naming the build', () => {
  const lines = [
    '- Fixed a bug where the Crossbow basic attack had an incorrect Area tag.',
    '- Fixed a bug where the Watchmen Weapon Skin microtransaction could not be applied to Crossbows.',
    '- Fixed a bug where the Mystery Box effect could not be shown on Mortar Cannon.',
  ];
  const hits = relevantLines(lines, ['Crossbow', 'Crossbows', 'Mortar Cannon']);
  assert.deepEqual(hits.map((h) => h.line), [lines[0]]);
  assert.ok(isCosmetic(lines[1]) && isCosmetic(lines[2]) && !isCosmetic(lines[0]));

  // Notes saved before this rule are read again with it.
  const dir = mkdtempSync(join(tmpdir(), 'patches-'));
  writeFileSync(join(dir, 'patches.json'), JSON.stringify({ checkedAt: '2026-12-02T22:16:56.996Z', error: null, holdUntil: null, threads: [{ id: '1', title: '0.5.5 Patch Notes', relevant: lines.map((line) => ({ line, hits: ['Crossbows'] })) }] }));
  const watch = new PatchWatch({ dataDir: dir, patchNotes: { forumUrl: 'https://example.invalid/', everyMinutes: 180 } }, ['Crossbow'], () => {}, () => { throw new Error('no requests in a test'); });
  assert.deepEqual(watch.state.threads[0].relevant.map((r) => r.line), [lines[0]]);
  rmSync(dir, { recursive: true, force: true });
});

// Path of Building with its screen, clicks and answers replaced, so only the order of work is real.
class StagedPob extends PathOfBuilding {
  constructor(answers) {
    super({ dataDir: tmpdir(), pob: { dataDir: '/', display: ':98', minSecondsBetweenSyncs: 0, clicks: { importItemsAndSkills: [0, 0] } } });
    this.answers = answers;
    this.starts = 0;
  }
  screenUp() { return true; }
  async appPid() { return 1; }
  async signal() {}
  async click() {}
  async stop() {}
  async start() { this.starts += 1; }
  async choose(wanted) { return { characters: [{ name: wanted }], target: { name: wanted } }; }
  readResponse() { return { mtime: 0 }; }
  async waitForNewResponse() { return this.answers.shift(); }
}

test('a missed answer from a paused Path of Building is tried once more from a fresh start', async () => {
  const answer = { data: { character: { name: 'Ashfall' } }, mtime: 1 };
  const missedOnce = new StagedPob([null, answer]);
  missedOnce.selected = 'Ashfall';
  const got = await missedOnce.sync('Ashfall');
  assert.equal(got.raw.character.name, 'Ashfall');
  assert.equal(missedOnce.starts, 1, 'the second try starts Path of Building afresh');

  const missedTwice = new StagedPob([null, null]);
  missedTwice.selected = 'Ashfall';
  await assert.rejects(missedTwice.sync('Ashfall'), /did not answer with a character/);
  assert.equal(missedTwice.starts, 1, 'it does not keep restarting');
  assert.equal(missedTwice.selected, null, 'the next sync starts afresh');

  const freshFails = new StagedPob([null]);
  await assert.rejects(freshFails.sync('Ashfall'), /did not answer with a character/);
  assert.equal(freshFails.starts, 1);
});

test('the official site is never asked too often, twice at once, or while it has said to wait', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'poe2-patch-'));
  try {
    const forum = '<div class="title">\n<a href="/forum/view-thread/1">0.5.5h Patch Notes</a></div><div class="postBy"><span class="post_date">, Nov 17, 2026, 5:23:33 PM</span></div>';
    const page = (status, body = '', headers = {}) => ({ status, ok: status < 400, headers: new Headers(headers), text: async () => body });
    const watch = (everyMinutes, answer) => {
      let asked = 0;
      const w = new PatchWatch({ dataDir: dir, patchNotes: { forumUrl: 'https://example.invalid/forum', everyMinutes } }, build, () => {}, async () => { asked += 1; return answer(asked); });
      w.pause = 0;
      w.state = { checkedAt: null, error: null, threads: [] };
      return { w, asked: () => asked };
    };

    // The setting that caused the flood, and other nonsense, all land on a wait a timer can hold.
    for (const every of [99999, 0, -5, 0.001, 'soon', undefined, Infinity]) {
      const { w } = watch(every, () => page(200, forum));
      assert.ok(w.every >= 15 * 60_000 && w.every <= 2 ** 31 - 1, `every=${every} gave ${w.every} ms`);
    }

    // Many checks asked for in the same moment are one check.
    const once = watch(180, () => page(200, forum));
    await Promise.all(Array.from({ length: 50 }, () => once.w.check()));
    assert.equal(once.asked(), 2, 'one forum page and its one unread thread');

    // "Too many requests" is obeyed for as long as the site said, with nothing asked meanwhile.
    const told = watch(180, () => page(429, '', { 'retry-after': '86400' }));
    const state = await told.w.check();
    assert.equal(told.asked(), 1);
    const wait = Date.parse(state.holdUntil) - Date.now();
    assert.ok(wait > 86390_000 && wait <= 86400_000, `held for ${wait} ms`);
    await told.w.check(); await told.w.check();
    assert.equal(told.asked(), 1, 'nothing is asked while told to wait');
    told.w.state.holdUntil = new Date(Date.now() - 1000).toISOString();
    await told.w.check();
    assert.equal(told.asked(), 2, 'asking starts again once the wait is over');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a skill the guide calls optional says what it is for, from the guide\'s notes: in its step, on the page and nowhere invented', async () => {
  const { optionalLabel, withDefaults } = await import('../companion/lib/advisor.mjs');
  // Every optional skill of the guide, and every purpose with its source in the guide's own words.
  const optional = Object.entries(notes.skills).filter(([, r]) => r.optional);
  assert.deepEqual(optional.map(([n, r]) => [n, r.purpose]), [['Rampage', 'movement']]);
  const guideText = JSON.stringify(build);
  for (const [name, r] of optional.filter(([, x]) => x.purpose)) {
    const quoted = [...String(r.purposeSource || '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(quoted.length, `${name}: its purpose names where it comes from`);
    assert.ok(quoted.some((q) => guideText.includes(JSON.stringify(q).slice(1, -1))), `${name}: a quoted sentence is the guide's own, word for word`);
  }
  assert.equal(optionalLabel({ optional: true, purpose: 'movement' }), 'Optional · for movement');
  assert.equal(optionalLabel({ optional: true }), 'Optional', 'no purpose in the notes: none is made up');
  assert.equal(optionalLabel({ purpose: 'movement' }), '', 'a skill the guide asks for carries no such mark');
  assert.equal(withDefaults(notes).skills['Rampage'].label, 'Optional · for movement', 'the page is handed the mark with the guide\'s notes');
  assert.equal(withDefaults(notes).skills['Scavenged Plating'].label, undefined);
  // The step: its title says it, and it carries the mark for the page to draw as a tag.
  const c = character();
  const step = advise(c, build, notes, tree).steps.find((s) => /Rampage/.test(s.title));
  assert.equal(step.title, 'Optional, for movement: add Rampage with Blind I');
  assert.equal(step.tag, 'Optional · for movement');
  const bare = structuredClone(notes);
  delete bare.skills['Rampage'].purpose;
  const plain = advise(c, build, bare, tree).steps.find((s) => /Rampage/.test(s.title));
  assert.deepEqual([plain.title, plain.tag], ['Optional: add Rampage with Blind I', 'Optional']);
  assert.ok(advise(c, build, notes, tree).steps.filter((s) => !/Rampage/.test(s.title)).every((s) => s.tag === undefined), 'no other step carries it');
  // The page draws the mark as a tag in all three places and writes no purpose of its own.
  const page = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const part = (from, to) => page.slice(page.indexOf(from), to ? page.indexOf(to) : undefined);
  assert.match(part('$(\'steps\').innerHTML', '// ---- pictures for steps'), /s\.tag \? `<span class="tag">\$\{esc\(s\.tag\)\}<\/span>` : ''/);
  assert.match(part('function drawSkills', 'function skillCard'), /rule\.optional \? `<span class="tag">\$\{esc\(rule\.label \|\| 'Optional'\)\}<\/span>`/);
  assert.match(part('function drawGuide'), /rule\.optional \? ` <span class="tag">\$\{esc\(rule\.label \|\| 'Optional'\)\}<\/span>`/);
  assert.doesNotMatch(page, /for movement/);
});

test('a staff of the guide\'s level 52 base says both things the guide says of it, in one sentence, and other staves are judged as before', async () => {
  const { glance, laterUse } = await import('../companion/lib/stash.mjs');
  const { parseItemText } = await import('../companion/lib/itemtext.mjs');
  const later = notes.weaponJudge.later;
  assert.ok(later.baseWithout && !/[.]$/.test(later.baseWithout), 'the sentence is the guide\'s notes\', written to follow the item\'s name');
  const c = character();
  c.level = 40;
  const staff = (name, base, lines, rarity = 'Rare') => parseItemText(`Item Class: Staves\nRarity: ${rarity}\n${name ? `${name}\n` : ''}${base}\n--------\nRequires: Level 30\n--------\nItem Level: 40\n--------\n${lines.join('\n')}\n`);
  const seen = (item) => { const v = judgeItem(item, c, build, notes); return { v, g: glance({ parsed: item, v, later: laterUse(item, c, build, notes) }) }; };
  // The guide's base for the swap, with no fire spell levels: kept, and told why it is not ready.
  const bare = seen(staff('Rime Weaver', 'Gelid Staff', ['58% increased Spell Damage', '+121 to maximum Mana', '+17 to Intelligence', '11% increased Cast Speed']));
  assert.equal(bare.g.word, 'Keep');
  assert.equal(bare.g.reason, `Rime Weaver: ${later.baseWithout} (2 open modifiers)`);
  assert.equal(bare.v.headline, bare.g.reason, 'the panel says it once: the verdict\'s own line is the same sentence');
  assert.doesNotMatch(`${bare.g.reason} ${bare.v.headline}`, /only useful with/);
  assert.ok(bare.v.reasons.includes(later.why), 'the guide\'s own words on what the swap wants stay with it');
  // A plain one of that base: the same sentence, and nothing said of open modifiers (it has none to count).
  const plain = seen(staff('', 'Gelid Staff', [], 'Normal'));
  assert.deepEqual([plain.g.word, plain.g.reason], ['Keep', `Gelid Staff: ${later.baseWithout}`]);
  // The guide's base with the line: kept for the swap, as before.
  const ready = seen(staff('Flame Song', 'Gelid Staff', ['+3 to Level of all Cold Spell Skills', '40% increased Spell Damage']));
  assert.equal(ready.g.word, 'Keep');
  assert.match(ready.g.reason, /^For level 52\. /);
  assert.match(ready.v.headline, /keep for the level 52 swap \(\+3 to Level of all Cold Spell Skills\)/);
  // Another staff with the line is kept for the swap; another staff without it is only useful with the line, as before.
  assert.match(seen(staff('Ash Call', 'Ashen Staff', ['+2 to Level of all Cold Spell Skills'])).g.reason, /^For level 52\. /);
  const other = seen(staff('Brood Call', 'Voltaic Staff', ['+18% to Fire Resistance']));
  assert.deepEqual([other.g.word, other.g.reason], ['Check', `Brood Call: ${later.otherwise}`]);
  // Past the swap, the base is no longer a later one: no promise about a level already reached.
  c.level = 60;
  assert.doesNotMatch(seen(staff('Rime Weaver', 'Gelid Staff', ['58% increased Spell Damage'])).g.reason, /level 52 swap, but/);
});

test('the staff sentence reaches the page: a kept staff of the swap base says it in its verdict, whichever way the stash view judges it', async () => {
  const { emptyStash, keep, stashView } = await import('../companion/lib/stash.mjs');
  const { parseItemText } = await import('../companion/lib/itemtext.mjs');
  const copy = 'Item Class: Staves\nRarity: Rare\nRime Weaver\nGelid Staff\n--------\nRequires: Level 30\n--------\nItem Level: 40\n--------\n58% increased Spell Damage\n+121 to maximum Mana\n+17 to Intelligence\n11% increased Cast Speed\n';
  const stash = emptyStash();
  keep(stash, { text: copy, parsed: parseItemText(copy), at: '2026-12-04T06:00:00.000Z', via: 'copied in game' });
  const c = character();
  c.level = 40;
  const view = stashView(stash, c, { build, notes }, Date.parse('2026-12-04T06:05:00.000Z'));
  const staff = view.entries.find((e) => e.name === 'Rime Weaver');
  assert.deepEqual(staff.glance, { word: 'Keep', reason: `Rime Weaver: ${notes.weaponJudge.later.baseWithout} (2 open modifiers)` });
  assert.doesNotMatch(JSON.stringify(view.picks), /only useful with \+ to Level of all Cold Spell Skills/, 'the separate line is not shown for it anywhere in the picks');
});
