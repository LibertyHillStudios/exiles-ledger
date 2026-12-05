#!/usr/bin/env node
// Builds guide/boss-tips.json from a boss research file, keeping only what its quotes support.
//
//   node tools/import-boss-tips.mjs <research file> [--out guide/boss-tips.json]
//
// The research file lists each campaign boss with its dangers. Each danger has a "do" text of
// numbered steps written by the researcher, and the sources it came from: the page address, the
// exact sentence quoted from it, and the page's date or patch. The steps are the researcher's own
// words, so every one is checked against the quotes of its own danger before it reaches the page.
//
// The rulings are made by a person reading each step beside its quotes, and are kept in
// tools/boss-tips-rulings.json so the import can be run again. Each ruling is one of:
//   keep      the whole step, with the quotes that support it
//   trimmedTo a shorter step made only by leaving words out of the original, with its quotes and
//             why the rest was removed
//   remove    why no quote of the danger supports the step
// A step without a ruling, a ruling whose step is gone, a quote number that does not exist and a
// trimmed step that adds a word stop the import, and nothing is written.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RULINGS = join(root, 'tools/boss-tips-rulings.json');

const SITES = { 'maxroll.gg': 'Maxroll', 'poe-vault.com': 'PoE Vault', 'pathofexile2.wiki.fextralife.com': 'Fextralife wiki', 'ign.com': 'IGN', 'poe2db.tw': 'PoE2DB' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "1. Do this. 2. Then that." -> ['Do this.', 'Then that.']
export const splitSteps = (text) => String(text).split(/\s(?=\d+\. )/).map((s) => s.replace(/^\d+\.\s*/, '').trim()).filter(Boolean);
const words = (s) => String(s).toLowerCase().match(/[a-z0-9%]+/g) || [];
// True when every word of `short` appears in `long` in the same order: words were only left out.
export function onlyLeavesWordsOut(long, short) {
  const a = words(long);
  let i = 0;
  for (const w of words(short)) {
    while (i < a.length && a[i] !== w) i++;
    if (i === a.length) return false;
    i++;
  }
  return words(short).length > 0;
}
// A step is matched to its ruling by its text and the exact quotes it is judged against.
export const stepKey = (text, quotes) => createHash('sha256').update(`${text}\n${quotes.join('\n')}`).digest('hex').slice(0, 16);
const sentence = (s) => { const t = s.trim(); const c = t.charAt(0).toUpperCase() + t.slice(1); return /[.!?)]$/.test(c) ? c : `${c}.`; };

export function siteName(url) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  return SITES[host] || host;
}

// The page's date and patch, in plain words, from the researcher's note about the page.
export function pageFacts(note) {
  const raw = String(note || '');
  const patch = /\b(\d+\.\d+(?:\.\d+)?)\b/.exec(raw)?.[1] || null;
  let updated = null;
  let shown = false;
  let verb = 'Updated';
  const m = /(Updated|Last edited|Published)\s+([A-Z][a-z]+) (\d{1,2}), (\d{4})/.exec(raw);
  if (m && MONTHS.includes(m[2])) {
    verb = m[1];
    updated = `${m[4]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    shown = true;
  } else {
    const d = /dateModified (\d{4}-\d\d-\d\d)/.exec(raw);
    if (d) updated = d[1];
  }
  const long = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
  // "changelog last notes 0.2": the page's list of changes ends at that patch.
  const forPatch = patch ? (/changelog/i.test(raw) ? `, its list of changes ends at patch ${patch}` : `, written for patch ${patch}`) : '';
  let page;
  if (updated && shown) page = `${verb} ${long(updated)}${forPatch}`;
  else if (updated) page = `No date shown on the page; the page's own data says it was changed ${long(updated)}${forPatch}`;
  else page = patch ? `No date on the page${forPatch}` : 'No date on the page';
  return { patch, updated, page };
}

function actOf(name) {
  const a = /^Act (\d+)$/.exec(name);
  if (a) return { act: name, order: Number(a[1]), title: null };
  const i = /^Interlude (\d+)(?:: (.+))?$/.exec(name);
  if (i) return { act: `Interlude ${i[1]}`, order: 100 + Number(i[1]), title: i[2] || null };
  throw new Error(`Unknown act name: ${name}`);
}

// research: the research file's array. rulings: the rulings file. Returns { out, removed, errors }.
export function importBossTips(research, rulings, { researchFile = null } = {}) {
  const byKey = new Map(rulings.rulings.map((r) => [r.key, r]));
  const used = new Set();
  const errors = [];
  const removed = [];
  const bosses = [];
  for (const b of research) {
    const { act, order, title } = actOf(b.act);
    const judge = (d, kind, n) => {
      const quotes = d.sources.map((s) => s.quote);
      const sources = d.sources.map((s) => ({ site: siteName(s.url), url: s.url, quote: s.quote, ...pageFacts(s.pageDateOrPatch), pageNote: s.pageDateOrPatch, readOn: s.readOn }));
      const steps = [];
      splitSteps(d.do).forEach((text, i) => {
        const where = `${b.boss}, ${kind} ${n + 1}, step ${i + 1}`;
        const key = stepKey(text, quotes);
        const r = byKey.get(key);
        if (!r) { errors.push(`${where}: no ruling for "${text}" (key ${key})`); return; }
        used.add(key);
        if (r.text !== text) { errors.push(`${where}: the ruling's text does not match the step`); return; }
        if (r.remove) { removed.push({ boss: b.boss, in: `${kind} ${n + 1}`, step: i + 1, text, removed: text, why: r.remove }); return; }
        const q = r.keep || [];
        if (!q.length || q.some((x) => !Number.isInteger(x) || x < 0 || x >= quotes.length)) { errors.push(`${where}: the ruling cites quote numbers that do not exist (${JSON.stringify(q)})`); return; }
        let kept = text;
        if (r.trimmedTo) {
          if (!onlyLeavesWordsOut(text, r.trimmedTo)) { errors.push(`${where}: the trimmed step adds or reorders words: "${r.trimmedTo}"`); return; }
          if (!r.why) { errors.push(`${where}: a trimmed step needs the reason the rest was removed`); return; }
          kept = r.trimmedTo;
          removed.push({ boss: b.boss, in: `${kind} ${n + 1}`, step: i + 1, text, kept: sentence(kept), why: r.why });
        }
        steps.push({ text: sentence(kept), sources: q });
      });
      return { what: d.what, confidence: d.confidence, steps, sources };
    };
    bosses.push({
      act, actOrder: order, actTitle: title, boss: b.boss, area: b.area, required: !!b.required, reward: b.reward || null, note: b.notFound || null,
      dangers: b.dangers.map((d, n) => judge(d, 'danger', n)),
      classNotes: (b.classNotes || []).map((d, n) => judge(d, 'class note', n)),
    });
  }
  for (const r of rulings.rulings) if (!used.has(r.key)) errors.push(`Ruling ${r.key} (${r.boss}, ${r.in}, step ${r.step}) matches no step in the research: remove it or rule again.`);
  // A note shared by many bosses is one change, listed once with every boss it applies to.
  const changes = [];
  for (const r of removed) {
    const same = changes.find((c) => c.text === r.text && c.kept === r.kept);
    if (same) same.alsoFor.push(r.boss);
    else changes.push({ ...r, alsoFor: [] });
  }
  // Bosses in act order; within an act, the research's order, which is the campaign's.
  const ordered = bosses.map((b, i) => [b, i]).sort((x, y) => x[0].actOrder - y[0].actOrder || x[1] - y[1]).map(([b]) => b);
  const readOn = [...new Set(research.flatMap((b) => [...b.dangers, ...(b.classNotes || [])].flatMap((d) => d.sources.map((s) => s.readOn))))].sort();
  const out = {
    about: 'Campaign boss tips. Each step is kept only where a quoted sentence from its source supports it; tools/import-boss-tips.mjs checks every step against tools/boss-tips-rulings.json. Made by tools/import-boss-tips.mjs: do not edit by hand.',
    research: researchFile,
    readOn,
    classNotesFor: { class: 'Mercenary', words: 'grenade Mercenary builds', why: 'The research attached these notes from grenade Mercenary levelling guides and the patch notes.' },
    ruledSteps: rulings.rulings.length,
    removedCount: changes.filter((r) => !r.kept).length,
    trimmedCount: changes.filter((r) => r.kept).length,
    bosses: ordered,
    removed: changes,
  };
  return { out, removed: changes, errors };
}

function main() {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const outFile = resolve(outAt >= 0 ? args[outAt + 1] : join(root, 'guide/boss-tips.json'));
  const file = args.find((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1));
  if (!file) { console.error('Usage: node tools/import-boss-tips.mjs <research file> [--out guide/boss-tips.json]'); process.exit(2); }
  const research = JSON.parse(readFileSync(file, 'utf8'));
  const rulings = JSON.parse(readFileSync(RULINGS, 'utf8'));
  const { out, removed, errors } = importBossTips(research, rulings, { researchFile: resolve(file).replace(/^.*\/poe2-companion\//, '~/.local/share/poe2-companion/') });
  if (errors.length) {
    console.error(`Not written: ${errors.length} problem${errors.length > 1 ? 's' : ''}.`);
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
  }
  for (const r of removed) {
    const also = r.alsoFor.length ? ` (and ${r.alsoFor.length} more bosses)` : '';
    console.log(r.kept ? `TRIMMED  ${r.boss}, ${r.in}, step ${r.step}${also}\n  was:  ${r.text}\n  now:  ${r.kept}\n  why:  ${r.why}` : `REMOVED  ${r.boss}, ${r.in}, step ${r.step}${also}\n  step: ${r.text}\n  why:  ${r.why}`);
  }
  const steps = out.bosses.reduce((n, b) => n + [...b.dangers, ...b.classNotes].reduce((m, d) => m + d.steps.length, 0), 0);
  writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
  console.log(`\nWrote ${outFile}: ${out.bosses.length} bosses. Of ${out.ruledSteps} different steps ruled on, ${out.trimmedCount} were trimmed and ${out.removedCount} removed; the page shows ${steps} steps in all (a note shared by several bosses counts once per boss).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
