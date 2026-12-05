#!/usr/bin/env node
// Builds guide/levelling-uniques.json: the uniques a levelling guide names as the best to level
// with, so the alt gear tab keeps them. The guide is Maxroll's "The Best Leveling Uniques" by
// ZiggyD. Nothing of its text is kept but each unique's name, the section it is ranked in and its
// place there; the page says which version of the game it was written for, and so does the file.
//
//   node tools/import-levelling-uniques.mjs [the guide's address, or a saved copy of its page]
//
// A name is kept only when it is a unique the game data has (companion/data/wording.json), read
// from the guide's own headings ("#1: Wanderlust, Wrapped Sandals"). Run it again when the guide is
// updated for a new version of the game.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADDRESS = 'https://maxroll.gg/poe2/meta/the-best-leveling-uniques';
const from = process.argv[2] || ADDRESS;
const html = existsSync(from) ? readFileSync(from, 'utf8') : await (await fetch(from, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) exiles-ledger/1.0' } })).text();

const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#x27;|&rsquo;|’/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const headings = [...html.matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => ({ level: Number(m[1]), text: plain(m[2]) }));
const title = headings.find((h) => h.level === 1)?.text || '';
const version = /(\d+\.\d+(?:\.\d+)?)\s*$/.exec(title)?.[1] || null;
const updated = /Updated ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(plain(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')))?.[1] || null;
if (!/Leveling Uniques/i.test(title) || !version) { console.error(`This does not look like the guide: its title is "${title}".`); process.exit(2); }

const known = Object.keys(JSON.parse(readFileSync(join(root, 'companion/data/wording.json'), 'utf8')).uniques);
const named = (text) => known.filter((n) => new RegExp(`(?<![A-Za-z])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`).test(text));

// The ranked sections run from the first one after "What Makes a Good Leveling Unique" to "How to
// Get Leveling Uniques". The guide's own joke awards say which section is praise and which is not.
const uniques = {};
const unknown = [];
let section = null;
let on = false;
for (const h of headings) {
  if (h.level === 2) { on = on ? !/^How to Get/i.test(h.text) : /^What Makes a Good/i.test(h.text); section = h.text; continue; }
  if (!on || h.level !== 3 || /^What Makes a Good/i.test(section)) continue;
  const place = /^(#\d+|Honourable Mention|The Winner|1st Runner Up|Second Runner Up)/i.exec(h.text)?.[1] || null;
  const names = named(h.text);
  if (!names.length) { if (place) unknown.push(`${section}: ${h.text}`); continue; }
  // A second heading about a unique already ranked in this section (a note on it) is no new rank.
  for (const name of names.filter((n) => place || !(uniques[n] || []).some((e) => e.section === section))) (uniques[name] ||= []).push({ section, place, ...(/Truly Tragic/i.test(section) ? { poor: true } : {}), ...(/Decadent/i.test(section) ? { costly: true } : {}) });
}
if (Object.keys(uniques).length < 20) { console.error(`Only ${Object.keys(uniques).length} uniques were read from the guide's headings: its layout has changed. Nothing written.`); process.exit(2); }

const out = {
  about: 'The uniques a levelling guide ranks as the best to level with: each name, the section it is ranked in and its place there. Built by tools/import-levelling-uniques.mjs. A unique marked poor is one the guide warns against.',
  source: { address: ADDRESS, title, author: 'ZiggyD (Maxroll)', gameVersion: version, updated, readAt: new Date().toISOString().slice(0, 10) },
  uniques,
};
writeFileSync(join(root, 'guide/levelling-uniques.json'), `${JSON.stringify(out, null, 1)}\n`);
console.log(`${Object.keys(uniques).length} uniques from "${title}" (updated ${updated}) -> guide/levelling-uniques.json`);
if (unknown.length) console.log(`Ranked entries with no unique the game data has (left out):\n  ${unknown.join('\n  ')}`);
