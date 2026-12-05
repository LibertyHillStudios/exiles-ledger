// The campaign bosses for where the character is: the act the player is in, that act's bosses in order,
// the one whose area the player is in, the ones whose areas the player has entered, and the next one.
//
// The tips come from guide/boss-tips.json (made by tools/import-boss-tips.mjs), where every step
// is kept only where a quoted sentence from its source supports it. Nothing here adds a fact: it
// only picks the act and marks bosses from the game log's areas.
//
// Where the player is comes from the game log: the live area, or, with the game closed and no live area,
// the newest area the companion has seen. An area's act is the act of the boss tips that name
// it, else the act number in the game's own area code (state.live.act).
import { existsSync, readFileSync } from 'node:fs';

// The date each patch's notes were published, from the pages the boss research read. A page with
// no patch named, last updated before these notes, was written before that patch.
//   0.5: IGN, "Path of Exile 2: Return of the Ancients 0.5.0 Patch Notes", updated May 28, 2026.
//   1.0: the announced launch date, December 11, 2026.
export const PATCH_DATES = { '0.5': '2026-05-28', '1.0': '2026-12-11' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const majorMinor = (v) => { const m = /^(\d+)\.(\d+)/.exec(String(v || '')); return m ? [Number(m[1]), Number(m[2])] : null; };
const older = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

export function loadBossTips(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

// The plain line shown under a source written for an older patch than the game's, or null.
export function olderLine(source, gameVersion) {
  const now = majorMinor(gameVersion);
  if (!now) return null;
  const was = majorMinor(source.patch);
  if (was) return older(was, now) ? `This page is from patch ${source.patch}; the fight may have changed.` : null;
  const name = `${now[0]}.${now[1]}`;
  const since = PATCH_DATES[name];
  if (source.updated && since && source.updated < since) return `This page was last updated ${longDate(source.updated)}, before patch ${name}; the fight may have changed.`;
  return null;
}

// Every act in the tips, in campaign order: [{ act, title, bosses }].
export function acts(tips) {
  const out = [];
  for (const b of tips?.bosses || []) {
    let a = out.find((x) => x.act === b.act);
    if (!a) out.push((a = { act: b.act, order: b.actOrder, title: b.actTitle, bosses: [] }));
    a.bosses.push(b);
  }
  return out.sort((x, y) => x.order - y.order);
}

// The act an area belongs to, by the boss tips that name it, else by the game's act number.
export function actOfArea(tips, area, actNumber = null) {
  const hit = (tips?.bosses || []).find((b) => b.area === area);
  if (hit) return hit.act;
  return actNumber ? `Act ${actNumber}` : null;
}

// Where the character is, or was last: { area, act, actFrom, from: 'live' | 'last known', at }.
// The area is always the newest one known; its act comes from that area, or, when neither the
// tips nor the game name its act (a town seen in an earlier run), from the newest area before it
// whose act is known (actFrom names that area).
// areaLog: area visits, newest first: [{ at, area, act }] (act is the game's act number, if known).
export function whereNow(tips, live, areaLog) {
  const now = live?.area ? { area: live.area, act: live.act, at: live.lastEventAt || null, from: live.gameRunning ? 'live' : 'last known' }
    : areaLog[0] ? { area: areaLog[0].area, act: areaLog[0].act, at: areaLog[0].at, from: 'last known' } : null;
  if (!now) return null;
  const own = actOfArea(tips, now.area, now.act);
  if (own) return { area: now.area, act: own, actFrom: null, from: now.from, at: now.at };
  for (const v of areaLog) {
    if (v.area === now.area) continue;
    const act = actOfArea(tips, v.area, v.act);
    if (act) return { area: now.area, act, actFrom: v.area, from: now.from, at: now.at };
  }
  return null;
}

// One boss as the page shows it: each step with its sources, each source with its older-patch line.
function showBoss(b, flags, { gameVersion, classNotes, classFor }) {
  const danger = (d, forClass = null) => ({
    what: d.what, confidence: d.confidence, forClass,
    steps: d.steps.map((s) => ({ text: s.text, sources: s.sources.map((i) => { const src = d.sources[i]; return { site: src.site, url: src.url, quote: src.quote, page: src.page, readOn: src.readOn, older: olderLine(src, gameVersion) }; }) })),
  });
  return {
    boss: b.boss, area: b.area, act: b.act, required: b.required, reward: b.reward, note: b.note, ...flags,
    dangers: b.dangers.map((d) => danger(d)),
    classNotes: classNotes ? b.classNotes.map((d) => danger(d, classFor)) : [],
  };
}

// One act's bosses with their marks. visits: Map(area name -> newest time entered).
export function actView(tips, act, { here = null, visits = new Map(), character = null, gameRunning = false } = {}) {
  const a = acts(tips).find((x) => x.act === act);
  if (!a) return null;
  const forClass = tips.classNotesFor;
  const ctx = { gameVersion: character?.gameVersion || null, classNotes: !!character && character.class === forClass?.class, classFor: forClass?.words || null };
  const marks = a.bosses.map((b) => ({ here: !!here && b.area === here, visited: visits.has(b.area), visitedAt: visits.get(b.area) || null }));
  // The next boss: the first after the furthest one reached (entered, or where the player is) not yet entered.
  let furthest = -1;
  marks.forEach((m, i) => { if (m.here || m.visited) furthest = i; });
  const nextAt = marks.findIndex((m, i) => i > furthest && !m.visited && !m.here);
  const bosses = a.bosses.map((b, i) => showBoss(b, { ...marks[i], next: i === nextAt }, ctx));
  const leadAt = bosses.findIndex((b) => b.here) >= 0 ? bosses.findIndex((b) => b.here) : nextAt;
  return {
    act: a.act, title: a.title, gameRunning, lead: leadAt >= 0 ? leadAt : null, bosses,
    allVisited: nextAt < 0 && !bosses.some((b) => b.here),
  };
}

// state.bosses: the act the player is in, with its bosses. null when there are no tips.
export function bossState(tips, { live, areaLog, visits, character }) {
  if (!tips) return null;
  const where = whereNow(tips, live, areaLog);
  const base = {
    source: 'guide/boss-tips.json',
    readOn: tips.readOn,
    visitsNote: `Areas count as visited when the game log showed you entering them. The log does not say which character entered.`,
    classNote: character && tips.classNotesFor ? (character.class === tips.classNotesFor.class ? `Notes for ${tips.classNotesFor.words} are shown because ${character.name} is a ${character.class}.` : `Notes for ${tips.classNotesFor.words} are hidden: ${character.name} is a ${character.class}.`) : null,
  };
  if (!where) return { ...base, where: null, view: null, why: `No area is known yet: the game log has not shown where you are.` };
  const view = actView(tips, where.act, { here: where.area, visits, character, gameRunning: !!live?.gameRunning && where.from === 'live' });
  if (!view) return { ...base, where, view: null, why: `The boss tips have nothing for ${where.act} yet.` };
  return { ...base, where, view, why: null };
}

// Every act, for the written guide.
export function allActs(tips, { live, areaLog, visits, character }) {
  if (!tips) return null;
  const where = whereNow(tips, live, areaLog);
  return {
    readOn: tips.readOn, where, removedCount: tips.removedCount, trimmedCount: tips.trimmedCount, ruledSteps: tips.ruledSteps,
    acts: acts(tips).map((a) => actView(tips, a.act, { here: where?.act === a.act ? where.area : null, visits, character, gameRunning: !!live?.gameRunning && where?.from === 'live' })),
  };
}

// Plain-text lines for summary.txt and the questions box: the boss for where the player is.
export function bossLines(b) {
  const s = b?.view;
  if (!b) return ['Bosses: no boss tips are loaded.'];
  if (!s) return [`Bosses: ${b.why}`];
  const lead = s.lead === null ? null : s.bosses[s.lead];
  const w = b.where;
  const out = [`Bosses in ${s.act}${s.title ? ` (${s.title})` : ''}: ${w.from === 'live' ? `you are in` : 'last known area'} ${w.area}. Tips from guide/boss-tips.json: each step is kept only where a quoted sentence from its source supports it.`];
  if (lead) {
    const label = lead.here ? (s.gameRunning ? `You are here` : `You were last here`) : 'Next';
    out.push(`  ${label}: ${lead.boss}, in ${lead.area}${lead.required ? '' : ' (optional)'}.${lead.reward ? ` Reward (from the research list, not quoted): ${lead.reward}.` : ''}`);
    let n = 0;
    for (const d of [...lead.dangers, ...lead.classNotes]) {
      for (const st of d.steps) {
        const src = st.sources.map((x) => `${x.site}, ${x.page}${x.older ? ` (${x.older.replace(/\.$/, '')})` : ''}`);
        out.push(`    ${++n}. ${d.forClass ? `[For ${d.forClass}] ` : ''}${st.text} Source: ${[...new Set(src)].join(' | ')}.`);
      }
    }
  } else if (s.allVisited) out.push(`  Every boss area in ${s.act} has been visited.`);
  out.push(`  ${s.act} in order: ${s.bosses.map((x) => `${x.boss} (${x.area}${x.here ? ', here' : x.visited ? ', area visited' : x.next ? ', next' : ''}${x.required ? '' : ', optional'})`).join('; ')}.`);
  out.push(`  ${b.visitsNote}`);
  return out;
}
