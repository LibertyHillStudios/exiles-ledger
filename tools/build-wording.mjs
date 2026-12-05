#!/usr/bin/env node
// Builds companion/data/wording.json: the game's own wording of every item modifier and every
// item base, from the data that ships with Path of Building (its Data/Mod*.lua, Data/Bases and
// Data/Uniques). A line read from a tooltip picture is trusted only when it matches one of these
// (companion/lib/tooltip.mjs). Rebuild it when Path of Building updates for a new patch:
//
//   node tools/build-wording.mjs [Path of Building's Data folder]
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { templateOf } from '../companion/lib/tooltip.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.argv[2] || join(homedir(), '.var/app/community.pathofbuilding.PathOfBuilding/data/RustyPathOfBuilding2/Data');
if (!existsSync(dataDir)) { console.error(`No Path of Building data at ${dataDir}`); process.exit(2); }
const read = (f) => readFileSync(join(dataDir, f), 'utf8');
const unquote = (s) => s.replace(/\\n/g, '\n').replace(/\\"/g, '"');

const lines = new Set();
const add = (text) => { for (const l of unquote(text).split('\n')) if (/[a-z]/i.test(l) && l.trim().includes(' ')) lines.add(l.trim()); };

// Mod files: the modifier's own lines sit between `affix = "..."` and `statOrder`.
for (const f of readdirSync(dataDir).filter((n) => /^Mod.*\.lua$/.test(n) && n !== 'ModCache.lua')) {
  for (const row of read(f).split('\n')) {
    const seg = /affix = "(?:[^"\\]|\\.)*",(.*?)statOrder/.exec(row);
    if (seg) { for (const m of seg[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)) add(m[1]); continue; }
    // Rune and soul core files list each line on its own row.
    const alone = /^\s*"((?:[^"\\]|\\.)*)",\s*$/.exec(row);
    if (alone) add(alone[1]);
  }
}

// Bases: name, kind, the implicit modifier, and the level it needs.
const bases = {};
for (const f of readdirSync(join(dataDir, 'Bases'))) {
  const text = readFileSync(join(dataDir, 'Bases', f), 'utf8');
  for (const block of text.split(/^itemBases\[/m).slice(1)) {
    const name = /^"((?:[^"\\]|\\.)*)"\]/.exec(block)?.[1];
    if (!name) continue;
    const type = /\btype = "([^"]+)"/.exec(block)?.[1] || null;
    const subType = /\bsubType = "([^"]+)"/.exec(block)?.[1] || null;
    const implicit = /\bimplicit = "((?:[^"\\]|\\.)*)"/.exec(block)?.[1];
    const level = Number(/req = \{[^}]*level = (\d+)/.exec(block)?.[1]) || null;
    // A charm's or flask's own numbers, which its tooltip shows as properties.
    const nums = (body) => Object.fromEntries([...String(body || '').matchAll(/(\w+) = (\d+(?:\.\d+)?)/g)].map((m) => [m[1], Number(m[2])]));
    const charmBody = /\bcharm = \{(.*?)\},\s*$/m.exec(block)?.[1];
    const charm = charmBody ? { ...nums(charmBody.replace(/buff = \{.*?\}/, '')), buff: [.../buff = \{(.*?)\}/.exec(charmBody)?.[1].matchAll(/"((?:[^"\\]|\\.)*)"/g) || []].map((m) => unquote(m[1])).filter(Boolean) } : null;
    const flask = /\bflask = \{([^}]*)\}/.exec(block)?.[1];
    // What a weapon hits for and how fast, what a piece of armour gives, what it asks of the wearer,
    // and the tags that say which modifiers the base can roll (companion/lib/altgear.mjs).
    const weapon = /\bweapon = \{([^}]*)\}/.exec(block)?.[1];
    const armour = /\barmour = \{([^}]*)\}/.exec(block)?.[1];
    const req = /\breq = \{([^}]*)\}/.exec(block)?.[1];
    const tags = [...(/\btags = \{([^}]*)\}/.exec(block)?.[1] || '').matchAll(/(\w+) = true/g)].map((m) => m[1]);
    // The Spirit a sceptre gives before its own modifiers.
    const spirit = Number(/^\tspirit = (\d+)/m.exec(block)?.[1]) || null;
    bases[unquote(name)] = { type, subType, implicit: implicit ? unquote(implicit).split('\n') : [], level, ...(charm ? { charm } : {}), ...(flask ? { flask: nums(flask) } : {}), ...(weapon ? { weapon: nums(weapon) } : {}), ...(armour ? { armour: nums(armour) } : {}), ...(spirit ? { spirit } : {}), ...(req && Object.keys(nums(req)).length ? { req: nums(req) } : {}), tags };
    if (implicit) add(implicit);
  }
}

// Uniques: the name, then the base, then the modifier lines (with {variant:..} and {tags:..} marks).
const uniques = {};
for (const f of readdirSync(join(dataDir, 'Uniques')).filter((n) => n.endsWith('.lua'))) {
  for (const m of readFileSync(join(dataDir, 'Uniques', f), 'utf8').matchAll(/\[\[\n([\s\S]*?)\]\]/g)) {
    const rows = m[1].split('\n').map((l) => l.trim()).filter(Boolean);
    if (rows.length < 2) continue;
    uniques[rows[0]] = rows[1];
    for (const r of rows.slice(2)) {
      if (/^(Source|Variant|Selected|Has Alt|League|Requires|Limited to|Implicits|Radius|LevelReq|Sockets|Upgrade|Item Level|Quality)\b/i.test(r)) continue;
      add(r.replace(/\{[^}]*\}/g, ''));
    }
  }
}

// One entry per wording: the line with each number replaced by #, and each number's lowest and
// highest value over every tier that words it so.
const byTemplate = new Map();
for (const line of lines) {
  const t = templateOf(line);
  if (!t || t.template.length < 6) continue;
  const have = byTemplate.get(t.key);
  if (!have) { byTemplate.set(t.key, { text: t.template, ranges: t.ranges }); continue; }
  if (have.ranges.length !== t.ranges.length) continue;
  have.ranges = have.ranges.map(([lo, hi], i) => [Math.min(lo, t.ranges[i][0]), Math.max(hi, t.ranges[i][1])]);
}
const mods = [...byTemplate.values()].sort((a, b) => (a.text < b.text ? -1 : 1));

// Every tier of every modifier gear can roll (Data/ModItem.lua): the level the tier belongs to, the
// range of each number, and the base tags it rolls on with their weights (the first tag a base has
// decides; a weight of 0 means it cannot roll there). One list per wording.
const tiers = {};
for (const row of read('ModItem.lua').split('\n')) {
  const seg = /affix = "(?:[^"\\]|\\.)*",(.*?)statOrder/.exec(row);
  const level = /\blevel = (\d+)/.exec(row);
  if (!seg || !level) continue;
  const on = [...(/weightKey = \{([^}]*)\}/.exec(row)?.[1] || '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const weights = (/weightVal = \{([^}]*)\}/.exec(row)?.[1] || '').split(',').map((x) => x.trim()).filter(Boolean).map(Number);
  for (const m of seg[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
    for (const line of unquote(m[1]).split('\n')) {
      const t = templateOf(line);
      if (!t) continue;
      (tiers[t.key] ||= []).push({ level: Number(level[1]), ranges: t.ranges, on, weights });
    }
  }
}
// Which Path of Building this is, and which version of the game its newest passive tree is for:
// what is worked out from this file is for that version of the game and no later one.
const beside = (f) => { try { return readFileSync(join(dataDir, '..', f), 'utf8'); } catch { return ''; } };
const version = {
  pathOfBuilding: /<Version[^>]*\bnumber="([^"]+)"/.exec(beside('manifest.xml'))?.[1] || null,
  game: (/treeVersionList = \{([^}]*)\}/.exec(beside('GameVersions.lua'))?.[1].match(/"(\d+_\d+)"/g) || []).map((v) => v.replace(/"/g, '').replace('_', '.')).pop() || null,
};
const out = { builtFrom: 'Path of Building (PoE2) data: Data/Mod*.lua, Data/Bases, Data/Uniques', version, mods, bases, uniques, tiers };
const file = join(root, 'companion/data/wording.json');
writeFileSync(file, JSON.stringify(out));
console.log(`${mods.length} modifier wordings, ${Object.keys(bases).length} bases, ${Object.keys(uniques).length} uniques, ${Object.keys(tiers).length} wordings with tiers -> ${file}`);
