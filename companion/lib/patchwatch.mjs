// Watches the official Early Access Patch Notes forum and marks the lines of each new set
// of notes that touch this build (its skills, supports, class and weapon types).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { request, testMode } from './outside.mjs';

const UA = 'exiles-ledger/1.0';

const decode = (s) => s.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<input[^>]*>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(li|p|h\d|div)>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');

export function parseForum(html) {
  const rows = [...html.matchAll(/<div class="title">\s*<a href="(\/forum\/view-thread\/(\d+))"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="post_date">([\s\S]*?)<\/span>/g)];
  return rows.map((r) => ({
    id: r[2],
    url: `https://www.pathofexile.com${r[1]}`,
    title: decode(r[3]).trim(),
    posted: decode(r[4]).replace(/^[\s,]+/, '').trim(),
  }));
}

export function parseThread(html) {
  // Full content updates are a "news post" with boxes inside boxes; smaller notes are an ordinary
  // first post. Replies below either are players' comments and are left out.
  const news = /<tr class="newsPost">\s*<td[^>]*>\s*<div class="content">([\s\S]*?)<\/td>\s*<\/tr>/.exec(html);
  const m = news || /<div class="contentStart"><\/div>\s*<div class="content">([\s\S]*?)<\/div>\s*(?:<div class="(?:signature|last_bumped)|<\/td>)/.exec(html);
  return m ? decode(m[1]).split('\n').map((l) => l.trim()).filter(Boolean) : [];
}

// Every name the guide uses, in any level bracket, its class and ascendancy, and any further
// words its notes list (patchWords).
export function keywords(build, extra = []) {
  const words = new Set(extra);
  for (const t of build.source?.tags || []) {
    const m = /^(?:class|ascendancy): (.+)$/.exec(t);
    if (m) words.add(m[1]);
  }
  for (const b of build.brackets) {
    for (const g of b.skills.gems) {
      words.add(g.skill);
      for (const s of g.supports) words.add(s.replace(/ (I|II|III|IV|V)$/, ''));
    }
    for (const p of [...(b.passives.mainOrder || []), ...(b.passives.ascendancyOrder || [])]) words.add(p.name);
    for (const i of Object.values(b.equipment.slots || {})) if (i.unique) words.add(i.name);
  }
  return [...words].filter((w) => w.length > 3);
}

// A line about a cosmetic (a skin, a Mystery Box, a supporter pack or any other microtransaction)
// changes nothing about how a build plays, so it never counts as naming the build, even when it
// names the build's weapon type or a skill ("the Watchmen Weapon Skin ... could not be applied to
// Crossbows", 0.5.5).
const COSMETIC = /\bmicrotransactions?\b|\bcosmetics?\b|\b(?:weapon|armour|armor|character|skill|effect|portal|pet) skins?\b|\bmystery box(?:es)?\b|\bsupporter packs?\b/i;
export const isCosmetic = (line) => COSMETIC.test(line);

export function relevantLines(lines, words) {
  const res = words.map((w) => [w, new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')]);
  const out = [];
  for (const line of lines) {
    if (isCosmetic(line)) continue;
    const hits = res.filter(([, re]) => re.test(line)).map(([w]) => w);
    if (hits.length) out.push({ line, hits });
  }
  return out;
}

// The official site is asked seldom, never twice at once, and never while it has said to wait.
// A setting cannot change that: a huge "every" would overflow the timer into one check a
// millisecond, and the site refuses an address that asks too often.
const SOONEST = 15 * 60_000;
const LONGEST = 2 ** 31 - 1; // the longest wait a timer holds; past it Node fires every millisecond
const USUAL = 180 * 60_000;

export class PatchWatch {
  constructor(config, build, onChange = () => {}, fetcher = request) {
    this.enabled = Boolean(config.patchNotes.enabled);
    this.url = config.patchNotes.forumUrl;
    const every = Number(config.patchNotes.everyMinutes) * 60_000;
    this.every = Math.min(LONGEST, Math.max(SOONEST, Number.isFinite(every) ? every : USUAL));
    this.file = join(config.dataDir, 'patches.json');
    this.words = Array.isArray(build) ? build : keywords(build); // a guide, or the words of every guide
    this.onChange = onChange;
    this.fetcher = fetcher;
    this.running = null;
    this.state = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : { checkedAt: null, error: null, threads: [] };
    // Notes saved before a rule above changed are read again with today's rules.
    for (const t of this.state.threads || []) if (t.relevant) t.relevant = t.relevant.filter((r) => !isCosmetic(r.line));
  }

  async fetchText(url) {
    const res = await this.fetcher(url, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(30000) });
    if (res.status === 429) {
      // "Too many requests": the site says how long to stay away, and that is obeyed in full.
      const seconds = Number(res.headers.get('retry-after'));
      const e = new Error('The official site asked this address to wait before asking again.');
      e.holdUntil = new Date(Date.now() + Math.max(SOONEST, (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000)).toISOString();
      throw e;
    }
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res.text();
  }

  held() {
    return Boolean(this.state.holdUntil && Date.now() < Date.parse(this.state.holdUntil));
  }

  check() {
    if (this.running) return this.running;
    if (this.held()) return Promise.resolve(this.state);
    this.running = this.checkNow().finally(() => { this.running = null; });
    return this.running;
  }

  async checkNow() {
    try {
      const list = parseForum(await this.fetchText(this.url));
      if (!list.length) throw new Error('The patch notes forum page had no threads in the expected layout.');
      const known = new Map(this.state.threads.map((t) => [t.id, t]));
      const threads = [];
      for (const t of list) {
        if (known.has(t.id)) { threads.push(known.get(t.id)); continue; }
        const lines = /Patch Notes|Hotfix/i.test(t.title) ? parseThread(await this.fetchText(t.url)) : [];
        threads.push({ ...t, lineCount: lines.length, relevant: relevantLines(lines, this.words), firstSeen: new Date().toISOString() });
        await new Promise((r) => setTimeout(r, this.pause ?? 1500));
      }
      this.state = { checkedAt: new Date().toISOString(), error: null, holdUntil: null, threads };
    } catch (e) {
      this.state = { ...this.state, checkedAt: new Date().toISOString(), error: e.message, holdUntil: e.holdUntil || null };
    }
    writeFileSync(this.file, JSON.stringify(this.state, null, 1));
    this.onChange(this.state);
    return this.state;
  }

  start() {
    if (testMode) { this.state = { ...this.state, error: 'Test mode: the patch notes are never checked.' }; return; }
    if (!this.enabled) { this.state = { ...this.state, off: true }; return; }
    delete this.state.off;
    const stale = !this.state.checkedAt || Date.now() - Date.parse(this.state.checkedAt) > this.every;
    if (stale) this.check();
    this.timer = setInterval(() => this.check(), this.every);
  }

  stop() { clearInterval(this.timer); }
}
