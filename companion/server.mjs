#!/usr/bin/env node
// The companion: keeps a live picture of the character and serves the dashboard.
//
//   game log (Client.txt)  -> where the character is, level-ups, deaths, the moment to re-sync
//   Path of Building       -> gear, skill gems, passives (from Grinding Gear Games' API)
//   clipboard (Ctrl+C)     -> any item the player copies in game, judged against the build and
//                             kept in the stash inventory (stash.json)
//   stash pictures         -> one picture per key press (tools/stash-snap.sh), read once for the
//                             stash tab number, its item count, stack numbers and gold
//   Ctrl-press pictures    -> one picture per Ctrl press in town: the item under the pointer read
//                             from its tooltip, where it was, and what moved since the last picture;
//                             every picture is deleted once read
//   patch notes forum      -> changes that touch the build
//
// It never reads the game's memory, never touches its files besides reading the log the
// game writes for players, and never sends a key or click to the game.
//
// Test mode (POE2_COMPANION_TEST=1, started by tools/test-server.mjs) is the only way a second
// copy is ever run: it reads its own data folder, and starts no program, signals no process,
// watches no clipboard, reads no game log and asks no website for anything.
import { appendFileSync, createReadStream, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { activeBracket, advise, adviseWithoutGuide, judgeItem, withDefaults } from './lib/advisor.mjs';
import { attributeLines, gemNeedsNow, withAttributes } from './lib/attributes.mjs';
import { allowFetch, artByName, artDir, fetchClip, gameArt, hasClip } from './lib/art.mjs';
import { allActs, bossLines, bossState, loadBossTips } from './lib/bosses.mjs';
import { ask, buildPrompt } from './lib/ask.mjs';
import { normalizeCharacter } from './lib/character.mjs';
import { ClientLog } from './lib/clientlog.mjs';
import { ClipboardWatch } from './lib/clipboard.mjs';
import { loadConfig, repoRoot } from './lib/config.mjs';
import { chooseGuide, describeGuide, loadGuides, SLUG } from './lib/guides.mjs';
import { parseItemText, parseReadText } from './lib/itemtext.mjs';
import { refusedAttempts, run, testMode } from './lib/outside.mjs';
import { readPicture } from './lib/snapreader.mjs';
import { readGridOnly, readHover, wordingIndex } from './lib/hoverreader.mjs';
import { baseOf } from './lib/tooltip.mjs';
import { boxList, rarityList } from './lib/altgear.mjs';
import { holdsOff, SIGNED_OUT } from './lib/signedout.mjs';
import { checkAgainstCopy, inventory, itemDetail, keep, loadStash, noteHover, notePicture, pressBefore, remove, sameItem, stashView, tidy, trimWaiting } from './lib/stash.mjs';
import { inTown, syncTownFlag } from './lib/townflag.mjs';
import { searchStrings } from './lib/stashsearch.mjs';
import { keywords, PatchWatch } from './lib/patchwatch.mjs';
import { PathOfBuilding } from './lib/pob.mjs';

const log = (...a) => console.log(new Date().toISOString(), ...a);
let config;
try { config = loadConfig(); } catch (e) { console.error(e.message); process.exit(2); }
allowFetch(config.art?.fetch);
if (testMode) log(`test mode: data in ${config.dataDir}; no Path of Building, clipboard, game log, network or claude command`);
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
// Every guide in guide/builds/, plus, in test mode only, the fixture guides a test names.
const guideDirs = [join(repoRoot, 'guide/builds'), ...(testMode && process.env.POE2_COMPANION_GUIDES ? process.env.POE2_COMPANION_GUIDES.split(':').filter(Boolean) : [])];
const guides = loadGuides(guideDirs, { fixtures: testMode, log });
const tree = readJson(join(repoRoot, 'companion/data/tree.json'));
// Campaign boss tips, every step checked against a quoted source (tools/import-boss-tips.mjs).
// No file, no tips.
// A test copy can be handed a made-up file of them.
const bossTips = loadBossTips((testMode && process.env.POE2_COMPANION_BOSS_TIPS) || join(repoRoot, 'guide/boss-tips.json'));
// The uniques a levelling guide ranks as the best to level with, which the alt gear box keeps first
// (tools/import-levelling-uniques.mjs). No file, no list.
// The character level each level of a skill gem needs, each skill gem's attribute shares and each
// support's colour (tools/build-gemlevels.mjs).
const gemLevels = existsSync(join(repoRoot, 'companion/data/gemlevels.json')) ? JSON.parse(readFileSync(join(repoRoot, 'companion/data/gemlevels.json'), 'utf8')) : null;
const levellingUniques = existsSync(join(repoRoot, 'guide/levelling-uniques.json')) ? JSON.parse(readFileSync(join(repoRoot, 'guide/levelling-uniques.json'), 'utf8')) : null;
const data = (name) => join(config.dataDir, name);

const state = {
  startedAt: new Date().toISOString(),
  character: null,
  characters: [],
  advice: null,
  live: { gameRunning: false, inWorld: null, focused: null, afk: false, area: null, areaCode: null, areaLevel: null, act: null, town: false, lastEventAt: null, session: { since: null, deaths: 0, levels: 0 } },
  events: [],
  items: [],
  clips: [],
  patches: null,
  sync: {
    character: { status: 'never', at: null, error: null, via: testMode ? 'test mode: the data folder' : 'Path of Building' },
    log: { status: config.clientLog ? 'starting' : 'off: the game log was not found', file: config.clientLog },
    clipboard: { status: 'starting' },
  },
  guide: null,
  stash: null,
  bosses: null,
};

// Which guide each character follows when the player chose one, kept with the character choice.
const choice = existsSync(data('selected.json')) ? readJson(data('selected.json')) : {};
let selected = choice.name || null;
const pins = { ...(choice.guides || {}) };
const saveChoice = () => writeFileSync(data('selected.json'), JSON.stringify({ name: selected, guides: pins }));

// ---- persistence -------------------------------------------------------------------------
if (existsSync(data('character.json'))) {
  try {
    const saved = readJson(data('character.json'));
    state.character = normalizeCharacter(saved.raw, tree, saved.fetchedAt);
    state.characters = saved.characters || [];
    state.sync.character = { ...state.sync.character, status: 'ok', at: saved.fetchedAt };
  } catch (e) { log('saved character unreadable:', e.message); }
}
if (existsSync(data('items.jsonl'))) {
  // Items are read again from their saved text, so a better reader improves old copies too.
  state.items = readFileSync(data('items.jsonl'), 'utf8').split('\n').filter(Boolean).slice(-200)
    .map((l) => JSON.parse(l)).map((i) => ({ ...i, parsed: parseItemText(i.text) || i.parsed })).reverse();
}
// The stash inventory: every copied item, kept. The first time, it starts from every item copied before.
const earlierCopies = () => (existsSync(data('items.jsonl')) ? readFileSync(data('items.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  .map((i) => ({ text: i.text, parsed: parseItemText(i.text), at: i.at, via: i.via })).filter((i) => i.parsed);
let stash;
try { stash = loadStash(existsSync(data('stash.json')) ? readJson(data('stash.json')) : null, existsSync(data('stash.json')) ? [] : earlierCopies()); } catch (e) { log('stash.json unreadable, starting a new one beside it:', e.message); stash = loadStash(null, earlierCopies()); }
const saveStash = () => writeFileSync(data('stash.json'), JSON.stringify(stash));
// Every area entered, newest first, and the newest time each one was entered: from events.jsonl
// (the areas seen in earlier runs) and from each area the log shows in this run.
const areaLog = [];
const visits = new Map();
function noteArea(ev) {
  areaLog.unshift({ at: ev.at, area: ev.text, act: ev.act ?? null });
  if (!visits.has(ev.text) || visits.get(ev.text) < ev.at) visits.set(ev.text, ev.at);
}
if (existsSync(data('events.jsonl'))) {
  for (const line of readFileSync(data('events.jsonl'), 'utf8').split('\n')) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev?.type === 'area' && ev.text) noteArea(ev);
  }
  areaLog.sort((a, b) => (a.at < b.at ? 1 : -1));
}

const clients = new Set();
let pushTimer = null;
let townFlagOn = syncTownFlag(data('in-town'), null); // off until the game is seen running in a town
function changed() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    refreshAdvice();
    if (inTown(state.live) !== townFlagOn) townFlagOn = syncTownFlag(data('in-town'), state.live);
    const body = `data: ${JSON.stringify(publicState())}\n\n`;
    for (const res of clients) res.write(body);
    writeFileSync(data('state.json'), JSON.stringify(publicState(), null, 1));
    writeFileSync(data('summary.txt'), summary());
  }, 150);
}

// The guide in use, and the one shown when none is: the only guide, or the first by name.
// The general checks of a character with no guide read the shown guide's rules (flask levels).
let inUse = null;
let shown = guides[0] || null;
function refreshGuide() {
  const pick = chooseGuide(guides, state.character, pins);
  if (pick.guide !== inUse) for (const item of state.items) item.verdict = null;
  inUse = pick.guide;
  shown = inUse || guides[0] || null;
  state.guide = {
    ...(describeGuide(shown) || {}),
    fits: state.character ? !!inUse : null, // null before any character: the page shows no "another class" note
    inUse: inUse?.slug || null,
    why: pick.why,
    reason: pick.reason,
    pinned: state.character ? pins[state.character.name] || null : null,
    available: guides.map(describeGuide),
  };
}
const judge = (parsed) => judgeItem(parsed, state.character, inUse?.build || null, (inUse || shown)?.notes);

function refreshAdvice() {
  refreshGuide();
  refreshBosses();
  if (!state.character) { state.advice = null; return; }
  const advice = inUse ? advise(state.character, inUse.build, inUse.notes, tree) : adviseWithoutGuide(state.character, shown?.notes);
  // Which attribute to pick on an attribute node, for a guided and an unguided character alike.
  state.advice = withAttributes(advice, { character: state.character, tree, gems: gemLevels, bases: wordingIndex(wordingFile).bases, build: inUse?.build || null, notes: inUse?.notes || null, ...(inUse ? activeBracket(inUse.build, state.character) : {}) });
  for (const item of state.items) if (!item.verdict) item.verdict = judge(item.parsed);
  refreshStash();
}

function refreshBosses() {
  state.bosses = bossState(bossTips, { live: state.live, areaLog, visits, character: state.character });
}

function refreshStash() {
  // While the game says the player is away, nothing in the stash moves by hand: an item's age
  // stops counting at the moment the player went away.
  const l = state.live;
  const awaySince = l.gameRunning && l.afk && l.afkSince ? Math.min(Date.now(), Date.parse(l.afkSince)) : null;
  // The list tidies itself: an item a later whole check of its place did not find is dropped.
  const dropped = tidy(stash, state.character);
  if (dropped.length) { saveStash(); log(`dropped ${dropped.length} item${dropped.length === 1 ? '' : 's'} from the stash list: ${dropped.map((d) => `${d.name} (${d.why})`).join('; ')}`); }
  state.stash = { ...stashView(stash, state.character, { build: inUse?.build || null, notes: (inUse || shown)?.notes }, Date.now(), awaySince, wordingIndex(wordingFile), { ...config.altGear, special: levellingUniques }, { steps: state.advice?.steps || [], tree, gemLevels, gemNeeds: gemNeedsNow(state.advice?.attributes) }), search: searchStrings(state.character, inUse?.build || null) };
}

// The state as served. In test mode it says so, with anything the outside door refused.
const publicState = () => {
  refreshBosses(); // where the character is can change without a push (the log's replay at start)
  state.testMode = testMode ? { on: true, note: 'Test mode: a test copy of the companion with its own data. It starts no program and asks no website for anything.', dataDir: config.dataDir, refused: refusedAttempts() } : { on: false };
  return state;
};

// A plain-text digest for anything that wants the picture without the dashboard.
function summary() {
  const c = state.character;
  const l = state.live;
  const lines = [`Path of Exile 2 companion, written ${new Date().toISOString()}`];
  if (!c) return lines.concat('No character synced yet.').join('\n') + '\n';
  lines.push(`Character: ${c.name}, level ${c.level} ${c.ascendancy || c.class}, ${c.league} league, game version ${c.gameVersion}. Synced ${c.fetchedAt}.`);
  lines.push(`Now: ${l.gameRunning ? 'game running' : 'game closed'}${l.area ? `, in ${l.area}` : ''}${l.act ? ` (Act ${l.act}, area level ${l.areaLevel})` : ''}${l.afk ? ', AFK' : ''}.`);
  lines.push(state.advice.bracket ? `Guide: ${inUse.build.source.name} by ${inUse.build.source.author} (${inUse.build.source.url}), section ${state.advice.bracket.title}.` : `No guide is set for this character: ${state.guide.reason}`);
  if (testMode) lines.splice(1, 0, 'TEST MODE: this is a test copy of the companion, not the live one.');
  lines.push('', 'Gear:');
  for (const i of c.equipment) lines.push(`  ${i.slotName}: ${i.name ? `${i.name}, ` : ''}${i.base} (${i.rarity}) | ${[...i.implicit, ...i.explicit, ...i.rune].join('; ') || 'no modifiers'}`);
  lines.push('', 'Skills:');
  for (const s of c.skills) lines.push(`  ${s.name} level ${s.level}, ${s.sockets} sockets: ${s.supports.map((x) => x.name).join(', ') || 'no supports'}`);
  lines.push('', 'What to do now:');
  for (const s of state.advice.steps) lines.push(`  ${s.id}. [${s.source}] ${s.title}. ${s.detail}`);
  // Which attribute to take on a "+5 to any Attribute" passive, and what each one is needed for.
  lines.push('', ...attributeLines(state.advice.attributes));
  if (state.items.length) {
    lines.push('', 'Items copied in game (newest first):');
    for (const i of state.items.slice(0, 10)) lines.push(`  ${i.at}: ${i.verdict?.headline || i.parsed.base}`);
  }
  lines.push('', ...stashSummary());
  lines.push('', ...bossLines(state.bosses));
  return lines.join('\n') + '\n';
}

// The stash inventory and the picks, for the summary. Anything read from a picture says so.
// The Armoury's upgrade view in plain words (companion/lib/upgrades.mjs): each slot with a pick,
// every number the swap changes, the lines gained and lost, and what must be read first.
function upgradeLines(u) {
  if (!u) return [];
  const out = [];
  const a = u.attributes;
  out.push(a ? `Attributes, calculated from class start, passives taken and gear (the game does not send them): ${a.str} Strength, ${a.dex} Dexterity, ${a.int} Intelligence.${a.unread.length ? ` Not added up: ${a.unread.join('; ')}.` : ''} A swap is also checked against what your skill gems and support gems need (see Attributes above).` : 'Attribute totals are not known for this class.');
  if (u.rarity && (u.rarity.worn || u.rarity.slots.length)) out.push(`Rarity gear (kept for roaming easy zones and for new characters, never to sell): worn now ${u.rarity.worn}% increased Rarity of Items found.${u.rarity.slots.length ? ` From the stash: ${u.rarity.slots.map((s) => `${s.label} ${s.name} +${s.gain}% (${s.loses.length ? `loses ${s.loses.join(', ')}` : 'loses nothing'})`).join('; ')}.` : ''}`);
  const word = { swap: 'better in every line', trade: 'a trade (gains and losses)', blocked: 'picked, but cannot be worn yet' };
  const sw = u.slots.filter((x) => x.swap);
  out.push(sw.length ? `Swaps waiting, slot by slot (${u.summary.clean} better in every way, ${u.summary.trades} trade-offs, ${u.summary.blocked} not wearable yet):` : 'Nothing in the stash is suggested over what is worn.');
  for (const x of sw) {
    const c = x.swap;
    const rows = c.ledger.filter((r) => r.tone !== 'same').map((r) => `${r.label} ${r.from}${r.unit} to ${r.to}${r.unit}${r.total ? ` (total ${r.total.now}${r.unit} to ${r.total.after}${r.unit})` : ''}`);
    out.push(`  ${x.label}: ${c.name ? `${c.name}, ` : ''}${c.base} (${c.place?.label || 'place not known'}) for ${x.worn ? x.worn.name || x.worn.base : 'the empty slot'}: ${word[x.state]}. ${rows.join('; ')}.${c.gains.length ? ` Also gains: ${c.gains.join('; ')}.` : ''}${c.loses.length ? ` Also loses: ${c.loses.join('; ')}.` : ''}${c.cautions.length ? ` Read first: ${c.cautions.map((k) => k.text).join(' ')}` : ''}`);
  }
  if (u.summary.all && sw.length > 1) out.push(`  All of them together: ${u.summary.all.rows.map((r) => `${r.label} ${r.now}${r.unit} to ${r.after}${r.unit}`).join('; ')}.${u.summary.all.cautions.length ? ` ${u.summary.all.cautions.map((k) => k.text).join(' ')}` : ''}`);
  for (const x of u.slots) for (const i of x.improve) out.push(`  For the worn ${x.label.toLowerCase()}: ${i.title}. ${i.detail}${i.wait ? ` ${i.wait}` : ''}${i.items.length ? ` Held: ${i.items.map((it) => `${it.name}${it.count > 1 ? ` x${it.count}` : ''} (${it.place?.label || 'place not known'})${it.does.length ? `: ${it.does.join('; ')}` : ''}`).join(', ')}.` : ''}`);
  for (const r of u.gems.raise) out.push(`  Skill gem: ${r.skill} can go from level ${r.from} to ${r.to} with the ${r.gem.name} in the stash (${r.gem.place?.label || 'place not known'}); level ${r.to} needs character level ${r.needsLevel}.`);
  for (const w of u.gems.waiting) out.push(`  ${w.gem}: keep it for later, a skill of that level needs character level ${w.level}.`);
  return out;
}

function stashSummary() {
  const s = state.stash;
  if (!s) return ['Stash inventory: not worked out yet.'];
  const req = (r) => [r.level ? `level ${r.level}` : null, r.str ? `${r.str} Str` : null, r.dex ? `${r.dex} Dex` : null, r.int ? `${r.int} Int` : null].filter(Boolean).join(', ') || 'none shown';
  const where = (p) => {
    if (p.how === 'seen') return `${p.label} (seen there in a screenshot taken ${p.at}${p.stillAt ? `; its square still held an item at ${p.stillAt}` : ''}; certain as of then)`;
    if (p.how === 'moved') return `${p.label} (it left ${p.from} by ${p.leftBy}; probable, not seen there)`;
    return p.kind === 'tab' ? `stash tab ${p.tab} (from a screenshot taken ${p.pictureAt})` : p.label;
  };
  const source = (e) => (e.picture ? `seen in a Ctrl screenshot at ${e.picture.at} (${e.picture.method}${e.picture.notSure?.length ? `; not sure of: ${e.picture.notSure.map((l) => l.text).join('; ')}` : ''})` : `last copied ${e.lastSeen}`);
  const out = [`Stash list for ${s.character}, as of ${s.computedAt}: ${s.counts.total} items known from Ctrl+C copies and Ctrl screenshots (shared by every character; ${s.counts.worn} worn now, ${s.counts.gear} gear not worn, ${s.counts.mayBeGone} may have moved). The game's API offers no stash data, so only these items are known.`];
  out.push(`What is not known (square counts come from screenshots; item counts marked "about" are estimates): ${s.unknowns.lines.join(' ')}${s.unknowns.pending ? ` ${s.unknowns.pending} screenshot${s.unknowns.pending > 1 ? 's are' : ' is'} still being processed.` : ''}`);
  if (s.tidied?.length) out.push(`Dropped from the list automatically in the last day: ${s.tidied.map((d) => `${d.name} (${d.why})`).join('; ')}.`);
  out.push('Where items are, item by item: ' + (s.entries.filter((e) => !e.worn).slice(0, 40).map((e) => `${e.name || e.base}: ${where(e.place)}, ${source(e)}`).join('; ') || 'none') + '.');
  out.push(`Upgrade suggestions (rated by the advice's item rules${s.bracket ? `, guide section ${s.bracket}` : ''}):`);
  for (const g of s.picks) {
    const worn = g.worn.map((w) => (w.empty ? 'nothing' : `${w.name ? `${w.name}, ` : ''}${w.base}`)).join(' and ');
    if (!g.candidates.length) { out.push(`  ${g.label}: wearing ${worn}. Nothing in the stash fits.`); continue; }
    out.push(`  ${g.label}: ${g.action}. Wearing ${worn}.`);
    for (const c of g.candidates.slice(0, 4)) {
      out.push(`    ${c.wear ? 'WEAR THIS' : c.glance.word.toUpperCase()}: ${c.name ? `${c.name}, ` : ''}${c.base} (${c.rarity}). ${c.glance.reason}${/[.!]$/.test(c.glance.reason) ? '' : '.'}${c.glance.reason === c.headline ? '' : ` ${c.headline}.`}${c.differences.length ? ` Compared with ${c.comparedWith}: ${c.differences.join(', ')}.` : ''} Requires ${req(c.requirements)}.${c.unmet.length ? ` The copy marks ${c.unmet.join(' and ')} unmet.` : ''} ${c.picture ? `Read from a picture at ${c.picture.at}` : `Last copied ${c.lastSeen}`}, ${where(c.place)}.${c.mayBeGone ? ` MAY HAVE MOVED: ${c.mayBeGone}` : ''}`);
    }
  }
  out.push(...upgradeLines(s.upgrades));
  const w = s.wholeSet;
  if (w) {
    const words = { life: 'maximum Life', fire: 'Fire Resistance', cold: 'Cold Resistance', lightning: 'Lightning Resistance', chaos: 'Chaos Resistance', movementSpeed: 'movement speed' };
    const unit = (k) => (k === 'life' ? '' : '%');
    out.push(w.swaps ? `Whole set: with ${w.swaps > 1 ? `all ${w.swaps} "Wear this" picks` : 'the one "Wear this" pick'} taken, ${Object.keys(words).map((k) => `${words[k]} ${w.now[k]}${unit(k)} -> ${w.after[k]}${unit(k)}`).join('; ')}.${w.drops.length ? ` Goes down: ${w.drops.map((k) => words[k]).join(', ')}.` : ''}` : 'Whole set: no kept item is a "Wear this" pick, so nothing changes.');
  }
  const others = s.entries.filter((e) => !e.slot || e.slot === 'jewel' || e.slot === 'charm');
  if (others.length) out.push(`Other known items: ${others.slice(0, 30).map((e) => `${e.name || e.base}${e.stackSize ? ` x${e.stackSize.have}` : ''} (${e.glance.word}: ${e.glance.reason})`).join('; ')}.`);
  if (s.stackables.length) out.push(`Stackable items (estimates from screenshots): ${s.stackables.map((x) => `tab ${x.tab}: ${x.count} ${x.name}`).join('; ')}.`);
  if (s.gold) out.push(`Gold: ${s.gold.amount} (seen in a screenshot taken ${s.gold.pictureAt}).`);
  if (s.search.strings.length) {
    out.push("Search strings for the stash's Highlight Items box (they use the guide's vendor search syntax and are untested in the stash box):");
    for (const x of s.search.strings) out.push(`  ${x.text}  ${x.description}`);
  }
  return out;
}

// ---- character sync ----------------------------------------------------------------------
// A test copy has no Path of Building at all: a sync rereads the character saved in its data folder.
const pob = testMode ? null : new PathOfBuilding(config, log);

// Which of the character's skills have a preview clip. Missing ones are looked up once, in the background.
// The preview clips of the character's skills and of the skills the guide's current bracket wants,
// which the page shows on the skills the character has not added yet.
function refreshClips() {
  if (!state.character) return;
  const bracket = inUse ? activeBracket(inUse.build, state.character).bracket : null;
  const names = [...new Set([...state.character.skills.map((s) => s.name), ...(bracket?.skills.gems.map((g) => g.skill) || [])])];
  state.clips = names.filter(hasClip);
  for (const name of names) {
    if (!hasClip(name)) fetchClip(name).then((got) => { if (got && !state.clips.includes(name)) { state.clips.push(name); changed(); } });
  }
}
// Path of Building signed out (lib/signedout.mjs). The mark is kept in the data folder, so a
// restart of the companion does not forget it.
const signedOutFile = data('signed-out.json');
let signedOutAt = null;
try { if (!testMode && existsSync(signedOutFile)) signedOutAt = readJson(signedOutFile).at || null; } catch { signedOutAt = null; }

async function syncCharacter({ force = false, why = 'manual' } = {}) {
  if (state.sync.character.status === 'syncing') return state.sync.character;
  if (!force && holdsOff(signedOutAt, Date.now())) {
    if (!state.sync.character.signedOut) { state.sync.character = { ...state.sync.character, status: 'error', signedOut: true, failedAt: signedOutAt, error: 'Path of Building is signed out, so your character is not being read. It needs signing in again (README, "Signing in again").' }; changed(); }
    return state.sync.character;
  }
  const before = state.sync.character;
  state.sync.character = { ...before, status: 'syncing', why };
  changed();
  try {
    const wanted = selected || config.character || state.character?.name || null;
    const r = testMode ? savedCharacter(wanted) : await pob.sync(wanted, { force });
    if (r.skipped) { state.sync.character = { ...before, skipped: r.reason }; changed(); return state.sync.character; }
    const previous = state.character;
    state.character = normalizeCharacter(r.raw, tree, r.fetchedAt);
    if (r.characters) state.characters = r.characters.map(({ id, ...c }) => c);
    writeFileSync(data('character.json'), JSON.stringify({ fetchedAt: r.fetchedAt, raw: r.raw, characters: state.characters }));
    state.sync.character = { status: 'ok', at: r.fetchedAt, error: null, via: testMode ? 'test mode: the data folder' : 'Path of Building', why };
    if (signedOutAt) { signedOutAt = null; rmSync(signedOutFile, { force: true }); }
    noteChanges(previous, state.character);
    refreshClips();
    for (const item of state.items) item.verdict = null;
    log(`synced ${state.character.name} level ${state.character.level} (${why})`);
  } catch (e) {
    const failedAt = new Date().toISOString();
    const signedOut = SIGNED_OUT.test(e.message);
    state.sync.character = { ...before, status: 'error', error: e.message, failedAt, signedOut };
    if (signedOut && !testMode) { signedOutAt = failedAt; writeFileSync(signedOutFile, JSON.stringify({ at: failedAt })); log('Path of Building is signed out: no read is started by itself for six hours'); }
    log('sync failed:', e.message);
  }
  changed();
  return state.sync.character;
}

// Test mode's sync: the character saved in the data folder, as Path of Building would answer.
function savedCharacter(wanted) {
  if (!existsSync(data('character.json'))) throw new Error('Test mode: the data folder has no character.json.');
  const saved = readJson(data('character.json'));
  if (wanted && saved.raw?.character?.name !== wanted) throw new Error(`Test mode: the data folder holds ${saved.raw?.character?.name}, not ${wanted}.`);
  return { raw: saved.raw, characters: saved.characters || null, fetchedAt: saved.fetchedAt };
}

// What changed on the character between two syncs becomes a line in the timeline.
function noteChanges(a, b) {
  if (!a || a.name !== b.name) return;
  const at = b.fetchedAt;
  const gear = (c) => new Map(c.equipment.map((i) => [i.slot, `${i.name} ${i.base} ${[...i.explicit, ...i.rune].join('|')}`]));
  const [ga, gb] = [gear(a), gear(b)];
  for (const item of b.equipment) {
    if (ga.get(item.slot) !== gb.get(item.slot)) addEvent({ at, type: 'gear', text: `${item.slotName}: now ${item.name || item.base}` });
  }
  const gems = (c) => new Map(c.skills.map((s) => [s.name, s]));
  const [sa, sb] = [gems(a), gems(b)];
  for (const [name, s] of sb) {
    const old = sa.get(name);
    if (!old) { addEvent({ at, type: 'gem', text: `Added ${name}` }); continue; }
    if (old.level !== s.level) addEvent({ at, type: 'gem', text: `${name} is now level ${s.level}` });
    const added = s.supports.map((x) => x.name).filter((x) => !old.supports.some((y) => y.name === x));
    if (added.length) addEvent({ at, type: 'gem', text: `${name}: added ${added.join(', ')}` });
  }
  for (const name of sa.keys()) if (!sb.has(name)) addEvent({ at, type: 'gem', text: `Removed ${name}` });
  const gained = b.passives.allocated.filter((id) => !a.passives.allocated.includes(id));
  if (gained.length) addEvent({ at, type: 'passive', text: `Passives taken: ${gained.map((id) => tree.nodes[id]?.[3] || id).join(', ')}` });
}

function addEvent(ev, persist = true) {
  if (ev.type === 'area') noteArea(ev);
  state.events.unshift(ev);
  if (state.events.length > 250) state.events.length = 250;
  if (persist) appendFileSync(data('events.jsonl'), JSON.stringify(ev) + '\n');
}

// ---- game log ----------------------------------------------------------------------------
let pendingSync = null;
function wantSync(why, delayMs = 4000) {
  clearTimeout(pendingSync);
  pendingSync = setTimeout(() => { if (state.live.gameRunning) syncCharacter({ why }); }, delayMs);
}

function onLogEvent(ev, { replay }) {
  const l = state.live;
  l.lastEventAt = ev.at;
  const mine = (name) => !state.character || name === state.character.name;
  switch (ev.type) {
    case 'start':
      // A game just started is not away, whatever the last game's log said when it closed, and
      // stands at its sign-in or character screen until it loads an area.
      l.afk = false; l.afkSince = null; l.inWorld = false;
      break;
    case 'login':
      l.session = { since: ev.at, deaths: 0, levels: 0 };
      l.afk = false; l.afkSince = null; l.inWorld = false;
      break;
    case 'area':
      l.inWorld = true;
      Object.assign(l, { areaCode: ev.areaCode, areaLevel: ev.areaLevel, act: ev.act ?? l.act, town: ev.town });
      break;
    case 'areaName':
      if (ev.town) l.town = true;
      if (l.area === ev.name) break; // the same place again: another floor, or a return through a portal
      l.area = ev.name;
      addEvent({ at: ev.at, type: 'area', text: ev.name, town: l.town, areaLevel: l.areaLevel, act: l.act }, !replay);
      if (!replay && l.town) wantSync(`arrived in ${ev.name}`);
      break;
    case 'level':
      if (mine(ev.character)) { l.session.levels++; addEvent({ at: ev.at, type: 'level', text: `${ev.character} reached level ${ev.level}`, level: ev.level }, !replay); if (!replay) wantSync('level up'); }
      break;
    case 'death':
      if (mine(ev.character)) { l.session.deaths++; addEvent({ at: ev.at, type: 'death', text: `Died${l.area ? ` in ${l.area}` : ''}` }, !replay); }
      break;
    case 'passivePoints':
      addEvent({ at: ev.at, type: 'reward', text: `Received ${ev.points} ${ev.weaponSet ? 'weapon set ' : ''}passive point${ev.points > 1 ? 's' : ''}` }, !replay);
      break;
    case 'questReward':
      if (mine(ev.character)) { addEvent({ at: ev.at, type: 'reward', text: `Quest reward: ${ev.reward}` }, !replay); if (!replay) wantSync('quest reward'); }
      break;
    case 'afk': l.afk = ev.on; l.afkSince = ev.on ? ev.at : null; break;
    case 'focus': l.focused = ev.focused; if (ev.focused) { l.afk = false; l.afkSince = null; } break;
    default: return;
  }
  if (!replay) changed();
}

const clientLog = new ClientLog(config.clientLog, onLogEvent);

function gameSeen(running) {
  if (running === state.live.gameRunning) return;
  state.live.gameRunning = running;
  log(running ? 'game running' : 'game closed');
  if (running) wantSync('game started', 30000);
  else pob.stop().catch(() => {}); // no reason to keep Path of Building in memory
  changed();
}
function checkGame() {
  run('pgrep', ['-f', config.gameProcess]).then(({ stdout }) => stdout.trim().length > 0, () => false).then(gameSeen);
}

// ---- items copied in game ----------------------------------------------------------------
function addItem(text, via) {
  const parsed = parseItemText(text);
  if (!parsed) return null;
  const item = { at: new Date().toISOString(), via, text, parsed, verdict: judge(parsed) };
  state.items.unshift(item);
  if (state.items.length > 200) state.items.length = 200;
  appendFileSync(data('items.jsonl'), JSON.stringify({ at: item.at, via, text, parsed }) + '\n');
  // Where the character was and at what level when this item was first copied.
  const foundAt = state.live?.area ? { area: state.live.area, act: state.live.act ?? null, town: Boolean(state.live.town), level: state.character?.level ?? null, character: state.character?.name ?? null } : null;
  const { entry } = keep(stash, { text, parsed, at: item.at, via, foundAt });
  // Ctrl+C presses Ctrl first: that press's picture shows where the copied item was.
  const press = pressBefore(stash, item.at);
  if (press && !press.copyKey && !press.copyOther) linkCopy(press, entry);
  saveStash();
  findArt(item);
  changed();
  return item;
}
// The picture for a copied item, looked up by its base name the first time it is seen.
function findArt(item) {
  artByName(item.parsed.base || item.parsed.name).then((a) => { if (a && item.art !== a) { item.art = a; changed(); } });
}
for (const item of state.items) findArt(item);

const clipboard = new ClipboardWatch((text) => addItem(text, 'copied in game'), log);

// ---- stash pictures ----------------------------------------------------------------------
// Each picture a key press saves in snaps/ is read once, one at a time. On the first look,
// only the newest pictures are read; older ones are noted and left.
const snapsDir = data('snaps');
const FIRST_LOOK_READS = 20;
let firstLook = true;
let readingPicture = false;
function scanPictures() {
  if (!existsSync(snapsDir)) { firstLook = false; return; }
  const files = readdirSync(snapsDir).filter((f) => /^snap-\d{8}T\d{6}-\d{3}Z\.png$/.test(f)).sort().reverse();
  let added = 0;
  files.forEach((f, n) => {
    const old = firstLook && n >= FIRST_LOOK_READS;
    if (notePicture(stash, f, old ? 'skipped' : 'pending', old ? `Not read: older than the newest ${FIRST_LOOK_READS} pictures when the companion started.` : null)) added++;
  });
  firstLook = false;
  if (added) { trimWaiting(stash); saveStash(); changed(); }
  readNextPicture();
}
function readNextPicture() {
  if (readingPicture) return;
  const next = stash.pictures.find((p) => p.status === 'pending');
  if (!next) return;
  if (!existsSync(join(snapsDir, next.file))) { Object.assign(next, { status: 'error', error: 'The picture file is gone.' }); saveStash(); changed(); readNextPicture(); return; }
  readingPicture = true;
  next.status = 'reading';
  changed();
  readPicture(config, join(snapsDir, next.file))
    .then((answer) => { Object.assign(next, { status: 'read', answer, error: null, readAt: new Date().toISOString() }); log(`read picture ${next.file}: ${answer.stashOpen ? `stash tab ${answer.tab}, ${answer.itemCount} items` : 'no stash open'}`); })
    .catch((e) => { Object.assign(next, { status: 'error', error: e.message, readAt: new Date().toISOString() }); log(`picture ${next.file} not read: ${e.message}`); })
    .finally(() => { readingPicture = false; saveStash(); changed(); readNextPicture(); gridNextSnap(); });
}

// A copy and the Ctrl press it came from: the press's picture places the copied item. When the
// picture's tooltip was read too, the read is compared with the copy (the reader's real accuracy).
// A read of another item (the pointer moved while Ctrl was held) keeps the press for the item it
// read: the copy is not placed by it.
function linkCopy(press, entry) {
  if (!press.read?.text) { press.copyKey = entry.key; return; }
  const same = sameItem(parseReadText(press.read.text), entry.parsed, press.read.notSure || 0);
  press.check = { ...checkAgainstCopy(press, entry.parsed), sameItem: same };
  if (same) { press.copyKey = entry.key; delete press.copyOther; } else { delete press.copyKey; press.copyOther = entry.key; }
}
const keepRead = (press, record) => {
  const parsed = parseReadText(record.read.text);
  // A read that is not a whole item (no line under its name) is never kept.
  if (!parsed) { press.read = { ...record.read, status: 'not read', why: 'Only the name was read, so there is nothing to judge.' }; return; }
  const foundAt = state.live?.area ? { area: state.live.area, act: state.live.act ?? null, town: Boolean(state.live.town), level: state.character?.level ?? null, character: state.character?.name ?? null } : null;
  const notSure = record.read.lines.filter((l) => !l.sure).map((l) => ({ text: l.text, why: l.why || null }));
  const { entry } = keep(stash, { text: record.read.text, parsed, at: press.at, via: 'seen with Ctrl', foundAt, picture: { at: press.at, method: record.read.method, notSure } });
  press.itemKey = entry.key;
};

// The square Ctrl was pressed over, told to an open page the moment the picture's grids are read
// and before its text is: a time and a square, nothing read from the tooltip. The page shows the
// item it already knows there; the read that follows confirms or replaces it. It goes out by
// itself (a named event), not with the next whole state, which waits and is hundreds of kilobytes.
const look = (press, seen) => {
  if (!seen?.hovered?.cells?.length) return;
  press.seenMs = seen.ms;
  const body = `event: look\ndata: ${JSON.stringify({ at: press.at, area: seen.hovered.area, tab: seen.hovered.tab ?? seen.tab ?? null, cells: seen.hovered.cells })}\n\n`;
  for (const res of clients) res.write(body);
};

// ---- Ctrl-press pictures -------------------------------------------------------------------
// Each picture a Ctrl press saves in hover/ is read once, one at a time, at the lowest
// priority, and then deleted: only the read text and the grids as letters are kept. A burst of
// presses is read in order; when more than config.hover.modelQueue are waiting, the model is not
// asked (lines the text reader is not sure of stay "not sure"), and past waitingMost the oldest
// are deleted unread.
const hoverDir = data('hover');
const hoverWork = data('.hover-work');
const wordingFile = join(repoRoot, 'companion/data/wording.json');
let readingHover = false;
function scanHovers() {
  if (!existsSync(hoverDir)) return;
  const files = readdirSync(hoverDir).filter((f) => /^hover-\d{8}T\d{6}-\d{3}Z-x-?\d+-y-?\d+\.jpg$/.test(f)).sort();
  let added = 0;
  for (const f of files) if (noteHover(stash, f)) added++;
  const waiting = stash.hovers.filter((h) => h.status === 'pending');
  for (const h of waiting.slice(0, Math.max(0, waiting.length - config.hover.waitingMost))) {
    Object.assign(h, { status: 'skipped', error: `Not read: more than ${config.hover.waitingMost} pictures were waiting.` });
    rmSync(join(hoverDir, h.file), { force: true });
  }
  if (added) { saveStash(); changed(); }
  readNextHover();
}
// An earlier read of the same tooltip at the same cell, so the same item pressed twice is read once.
function knownRead(fingerprint, hovered) {
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const h = [...stash.hovers].reverse().slice(0, 60).find((x) => x.status === 'read' && x.fingerprint === fingerprint && x.read?.text && same(x.hovered, hovered));
  return h ? h.read : null;
}
function readNextHover() {
  if (readingHover) return;
  const next = stash.hovers.find((h) => h.status === 'pending');
  if (!next) return;
  const file = join(hoverDir, next.file);
  if (!existsSync(file)) { Object.assign(next, { status: 'error', error: 'The picture file is gone.' }); saveStash(); changed(); readNextHover(); return; }
  readingHover = true;
  next.status = 'reading';
  const waiting = stash.hovers.filter((h) => h.status === 'pending').length;
  readHover(config, file, { work: hoverWork, wordingFile, known: knownRead, useModel: waiting <= config.hover.modelQueue, early: (seen) => look(next, seen) })
    .then((record) => {
      Object.assign(next, record, { status: 'read', error: null, readAt: new Date().toISOString() });
      // A copy made from this press before its read finished: compare them now.
      const copied = next.copyKey && stash.entries.find((e) => e.key === next.copyKey);
      if (record.read?.text && copied) linkCopy(next, copied);
      if (record.read?.text && !next.copyKey) keepRead(next, record);
      log(`read Ctrl-press picture ${next.file}: ${record.left} open, ${record.hovered ? `over the ${record.hovered.area}` : 'over nothing found'}${record.read?.base ? `, ${record.read.base} (${record.read.method}, ${record.read.notSure} not sure)` : ''}, ${record.ms} ms`);
    })
    .catch((e) => { Object.assign(next, { status: 'error', error: e.message.slice(0, 300), readAt: new Date().toISOString() }); log(`Ctrl-press picture ${next.file} not read: ${e.message}`); })
    .finally(() => {
      // The whole-window picture can show other players' chat: it is never kept once read.
      rmSync(file, { force: true });
      readingHover = false;
      saveStash();
      changed();
      readNextHover();
    });
}

// The arrow-key pictures' grids: once the model has read a picture (or passed it over), its grid is
// counted from its pixels and the picture is deleted.
let griddingSnap = false;
function gridNextSnap() {
  if (griddingSnap) return;
  const next = stash.pictures.find((p) => !p.grid && !p.gridError && p.status !== 'pending' && p.status !== 'reading' && existsSync(join(snapsDir, p.file)));
  if (!next) return;
  griddingSnap = true;
  const file = join(snapsDir, next.file);
  readGridOnly(file)
    .then((grid) => { next.grid = grid; })
    .catch((e) => { next.gridError = e.message.slice(0, 200); })
    .finally(() => {
      rmSync(file, { force: true });
      griddingSnap = false;
      saveStash();
      changed();
      gridNextSnap();
    });
}

// ---- http --------------------------------------------------------------------------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.pdf': 'application/pdf', '.webm': 'video/webm', '.jpg': 'image/jpeg' };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req, limit = 200_000) => new Promise((resolve, reject) => {
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > limit) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error('The request body is not JSON.')); } });
});

function serveFile(res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/state') return json(res, 200, publicState());
    if (url.pathname === '/api/summary.txt') { res.writeHead(200, { 'content-type': TYPES['.txt'] }); return res.end(summary()); }
    if (url.pathname === '/api/guide') {
      // The guide in use, or the shown one when none is; ?slug= asks for any guide by its slug.
      const want = url.searchParams.get('slug');
      const g = want ? guides.find((x) => x.slug === want) : shown;
      if (want && !g) return json(res, 404, { error: `No guide is called ${want}.` });
      return json(res, 200, { slug: g?.slug || null, inUse: !!g && g === inUse, build: g?.build || null, notes: g?.notes || withDefaults(null) });
    }
    if (url.pathname === '/api/bosses') return json(res, 200, allActs(bossTips, { live: state.live, areaLog, visits, character: state.character }) || { acts: [] });
    if (url.pathname === '/api/tree') return serveFile(res, join(repoRoot, 'companion/data/tree.json'));
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`data: ${JSON.stringify(publicState())}\n\n`);
      clients.add(res);
      const beat = setInterval(() => res.write(': beat\n\n'), 20000);
      req.on('close', () => { clearInterval(beat); clients.delete(res); });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/sync') return json(res, 200, await syncCharacter({ force: true, why: 'you pressed Sync' }));
    if (req.method === 'POST' && url.pathname === '/api/item') {
      const { text } = await readBody(req);
      const item = addItem(String(text || ''), 'pasted');
      return item ? json(res, 200, item) : json(res, 400, { error: 'That is not item text from the game. Hover the item in game, press Ctrl+C, then paste here.' });
    }
    if (url.pathname === '/api/stash/item') {
      // Everything about one kept item, when it is opened on the page.
      const detail = itemDetail(inventory(stash, state.character, Date.now()), url.searchParams.get('key') || '');
      return detail ? json(res, 200, detail) : json(res, 404, { error: 'That item is not in the stash inventory.' });
    }
    if (req.method === 'POST' && url.pathname === '/api/stash/remove') {
      // The item was sold or thrown away: it leaves the inventory until it is copied again.
      const { key } = await readBody(req);
      const removed = remove(stash, String(key || ''));
      if (!removed) return json(res, 404, { error: 'That item is not in the stash inventory.' });
      saveStash();
      changed();
      return json(res, 200, { removed });
    }
    // The alt gear tab as a short list: which pieces belong in it, in what order, and where each
    // lies now. The companion itself moves nothing.
    if (url.pathname === '/api/alt-gear') {
      // `tab` is the stash tab named for it in the settings, counted from 1 as the page counts.
      // Null until one is named.
      const tab = state.stash?.alt?.tab ?? null;
      return json(res, 200, { computedAt: state.stash?.computedAt || null, character: state.character?.name || null, tab, weaponsFirst: state.stash?.alt?.weaponsFirst || [], first: state.stash?.alt?.first || [], rarityGear: rarityList(state.stash?.alt || null), counts: state.stash?.alt?.counts || null, items: boxList(state.stash?.alt || null) });
    }
    if (req.method === 'POST' && url.pathname === '/api/ask') {
      const { question, itemAt } = await readBody(req);
      if (!question || !String(question).trim()) return json(res, 400, { error: 'Type a question first.' });
      const item = itemAt ? state.items.find((i) => i.at === itemAt) : null;
      const bracket = state.character && inUse ? activeBracket(inUse.build, state.character).bracket : null;
      const prompt = buildPrompt({ question: String(question).slice(0, 4000), state, bracket, build: inUse?.build || null, itemText: item?.text });
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      try { await ask(config, prompt, (chunk) => res.write(chunk)); } catch (e) { res.write(`\n\n[The question could not be answered: ${e.message}]`); }
      return res.end();
    }
    if (req.method === 'POST' && url.pathname === '/api/character') {
      const { name } = await readBody(req);
      if (!state.characters.some((c) => c.name === name)) return json(res, 400, { error: 'That character is not on the account. Press Sync now to refresh the list.' });
      selected = name;
      saveChoice();
      return json(res, 200, await syncCharacter({ force: true, why: `switched to ${name}` }));
    }
    if (req.method === 'POST' && url.pathname === '/api/guide-choice') {
      // Pins a guide to a character, or unpins it (slug null) so the guide that fits is used.
      const { character, slug } = await readBody(req);
      const known = new Set([...state.characters.map((c) => c.name), state.character?.name].filter(Boolean));
      if (!known.has(character)) return json(res, 400, { error: 'That character is not on the account. Press Sync now to refresh the list.' });
      if (slug !== null && slug !== undefined && !(typeof slug === 'string' && SLUG.test(slug) && guides.some((g) => g.slug === slug))) return json(res, 400, { error: 'There is no guide by that name.', available: guides.map((g) => g.slug) });
      if (slug) pins[character] = slug; else delete pins[character];
      saveChoice();
      refreshAdvice();
      refreshClips();
      changed();
      return json(res, 200, { character, guide: state.guide });
    }
    if (url.pathname === '/api/art-by-name') {
      // A magic item's name wraps its base ("Smouldering Sapphire Ring of the Sky"): the base has the art.
      const asked = url.searchParams.get('name') || '';
      const found = (await artByName(asked)) || (await artByName(baseOf([asked], 'Magic', wordingIndex(wordingFile))?.name || ''));
      if (!found) { res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'max-age=3600' }); return res.end('No art known for that name'); }
      res.writeHead(302, { location: found, 'cache-control': 'max-age=86400' });
      return res.end();
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'No such address.' });
    if (url.pathname.startsWith('/art/')) {
      const rel = normalize(decodeURIComponent(url.pathname)).slice(5);
      if (!/^[A-Za-z0-9_./ -]+$/.test(rel) || rel.includes('..')) return json(res, 400, { error: 'Bad art address.' });
      let file = join(artDir, rel);
      if (!existsSync(file) && rel.startsWith('game/') && rel.endsWith('.webp')) file = (await gameArt(rel.slice(5, -5))) || file;
      if (!existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('No such art'); }
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'public, max-age=604800' });
      return createReadStream(file).pipe(res);
    }
    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    return serveFile(res, join(repoRoot, 'web', rel === '/' ? 'index.html' : rel));
  } catch (e) {
    log('request failed:', req.url, e.message);
    if (!res.headersSent) json(res, 500, { error: e.message });
    else res.end();
  }
});

// ---- start -------------------------------------------------------------------------------
// Patch notes are matched against the words of every guide, so a change to any build shows.
const patches = new PatchWatch(config, [...new Set(guides.flatMap((g) => keywords(g.build, g.notes.patchWords || [])))], (p) => { state.patches = p; changed(); });
state.patches = patches.state;

server.listen(config.port, config.host, async () => {
  log(`dashboard on http://${config.host}:${server.address().port}/`);
  refreshAdvice();
  refreshClips();
  const logOk = await clientLog.start();
  state.sync.log.status = logOk ? 'on' : testMode ? 'off: test mode reads no game log' : state.sync.log.status.replace('starting', 'off: the game log was not found');
  // The game's log is replayed at every start, which brings back areas, levels, deaths and
  // rewards. Changes seen only by comparing two reads of the character (gear, gems, passives) are
  // in no log but our own, so they are read back from it, or the page would forget them.
  if (existsSync(data('events.jsonl'))) {
    const have = new Set(state.events.map((e) => `${e.at}|${e.type}|${e.text}`));
    for (const line of readFileSync(data('events.jsonl'), 'utf8').split('\n').filter(Boolean)) {
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (!['gear', 'gem', 'passive'].includes(ev.type) || have.has(`${ev.at}|${ev.type}|${ev.text}`)) continue;
      have.add(`${ev.at}|${ev.type}|${ev.text}`);
      state.events.push(ev);
    }
  }
  state.events.sort((a, b) => (a.at < b.at ? 1 : -1));
  if (state.events.length > 250) state.events.length = 250;
  clipboard.start();
  state.sync.clipboard.status = clipboard.status;
  if (!existsSync(data('stash.json'))) saveStash();
  scanPictures();
  setInterval(scanPictures, 3000);
  scanHovers();
  setInterval(scanHovers, 1000);
  gridNextSnap();
  if (testMode) { patches.start(); state.patches = patches.state; changed(); log(`test server ready on http://${config.host}:${server.address().port}/`); return; } // nothing below runs in a test copy
  checkGame();
  setInterval(checkGame, 20000);
  setInterval(() => {
    const l = state.live;
    // A long stretch in one area writes nothing to the log, so the log's age is no sign of
    // being away. The game says when it goes AFK and when its window loses focus.
    const active = l.gameRunning && !l.afk && l.focused !== false;
    if (active) syncCharacter({ why: 'regular check' });
  }, config.pob.beatMinutes * 60_000);
  patches.start();
  state.patches = patches.state;
  // The guide names gear and gems the character does not have yet. Their pictures are looked up
  // once, in the background, so the page has them when it asks.
  const named = new Set(guides.flatMap((g) => g.build.brackets).flatMap((b) => [...Object.values(b.equipment.slots || {}).map((i) => i.name), ...b.skills.gems.flatMap((g) => [g.skill, ...g.supports])]));
  (async () => { for (const name of named) await artByName(name); })();
  changed();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    clientLog.stop();
    clipboard.stop();
    patches.stop();
    if (pob) await pob.stop().catch(() => {});
    process.exit(0);
  });
}
