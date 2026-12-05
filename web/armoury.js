// The Armoury: what the player wears, slot by slot, and beside each piece the kept item that could take its
// place, with every number the swap changes. The server works all of it out
// (companion/lib/upgrades.mjs, sent as state.stash.upgrades); this draws it.
//
// A badge on a slot of the doll says there is something to look at: a piece better in every line,
// a trade (better by the guide's ranking, with losses), a pick the player cannot wear yet, or something the player
// holds that improves the piece the player wears.
import { byName, isComparison, picture } from './source.js';
import { tabSay } from './itemcardmodel.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const img = (src, fallback, cls = '') => picture(src, fallback, cls);
const artOf = (i) => i.art || i.icon || '';
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const day = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const frozen = new URLSearchParams(location.search).has('frozen');
function age(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (frozen) return `at ${clock.format(new Date(iso))}${s > 64800 ? ` on ${day.format(new Date(iso))}` : ''}`;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 5400) return 'an hour ago';
  if (s < 86400) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} day${Math.round(s / 86400) === 1 ? '' : 's'} ago`;
}

// Where each slot sits on the doll: column, row, width, height in cells.
const DOLL = { weapon: [1, 1, 2, 4], helmet: [4, 1, 2, 2], amulet: [6, 2, 1, 1], body: [4, 3, 2, 3], offHand: [7, 1, 2, 4], ringLeft: [3, 3, 1, 1], ringRight: [6, 3, 1, 1], gloves: [2, 5, 2, 2], boots: [6, 5, 2, 2], belt: [4, 6, 2, 1], flaskLife: [1, 5, 1, 2], flaskMana: [8, 5, 1, 2] };
const SLOT_WORD = { weapon: 'Weapon', helmet: 'Helmet', amulet: 'Amulet', body: 'Body armour', offHand: 'Off hand', weaponSet2: 'Weapon set 2', ringLeft: 'Ring', ringRight: 'Ring', gloves: 'Gloves', boots: 'Boots', belt: 'Belt', flaskLife: 'Life flask', flaskMana: 'Mana flask' };
// What each state of a slot is called, and its mark on the doll. A title is worded when it is
// read, not when the page loads: who the page speaks to is known only once its data has come.
const STATE = {
  swap: { mark: 'up', word: 'Wear it', title: 'Better in every way' },
  trade: { mark: 'trade', word: 'A trade-off', get title() { return `A trade-off: you gain some things and lose others`; } },
  blocked: { mark: 'wait', word: 'Not yet', get title() { return `Better, but you cannot wear it yet`; } },
  improve: { mark: 'gem', word: 'Improve', get title() { return `You have something that improves this piece`; } },
};
const MARKS = {
  up: '<path d="M12 4l7 8h-4.4v8H9.4v-8H5z"/>',
  trade: '<path d="M7 4l-4 4 4 4V9h9V7H7zM17 12v3H8v2h9v3l4-4z"/>',
  wait: '<path d="M11 5h2v9h-2zM11 16.5h2v2.5h-2z"/>',
  gem: '<path d="M12 3l7 6-7 12L5 9z"/>',
};
const mark = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${MARKS[k]}</svg>`;

let state = null;
let selected = null;
let shownFor = null; // the character the selection belongs to
const chosen = {}; // slot -> which candidate is shown beside the worn piece
let entered = null; // the slot whose panel last played its entrance
let rarityOpen = false; // whether the rarity line is open, kept across redraws
let methodOpen = false; // whether "How this is worked out" is open, kept across redraws

// ---- the game's tooltip ---------------------------------------------------------------------------
const line = (cls) => (m) => `<div class="mod ${cls}">${esc(m)}</div>`;
function tip({ rarity, name, base, sections }) {
  const body = sections.filter((s) => s && s.length).map((s) => s.join('')).join('<div class="sep"></div>');
  return `<div class="gt r-${esc(rarity)}"><div class="gt-head"><div class="n">${esc(name)}</div>${base ? `<div class="b">${esc(base)}</div>` : ''}</div><div class="gt-body">${body || '<div class="small">No more details are known.</div>'}</div></div>`;
}
function wornTip(i) {
  const props = i.properties.filter((p) => (p.value ? !/^Requires/.test(p.name) : /Recovers|Lasts|Consumes/.test(p.name))).map((p) => `<div class="props">${esc(p.name)}${p.value ? `: <b>${esc(p.value)}</b>` : ''}</div>`);
  const r = i.requirements || {};
  const needs = [r.level || i.requiredLevel ? `Level <b>${r.level || i.requiredLevel}</b>` : null, r.str ? `<b>${r.str}</b> Str` : null, r.dex ? `<b>${r.dex}</b> Dex` : null, r.int ? `<b>${r.int}</b> Int` : null].filter(Boolean);
  const req = [i.itemLevel ? `<div class="props">Item level <b>${i.itemLevel}</b></div>` : '', needs.length ? `<div class="props">Requires ${needs.join(', ')}</div>` : ''].filter(Boolean);
  const runes = i.socketed.length ? [`<div class="props">Sockets: <b>${esc(i.socketed.join(', '))}</b></div>`] : i.sockets.length ? [`<div class="props">${i.sockets.length} empty socket${i.sockets.length > 1 ? 's' : ''}</div>`] : [];
  return tip({ rarity: i.rarity, name: i.name || i.base, base: i.name ? i.base : '', sections: [props, [...req, ...runes], i.enchant.map(line('craft')), i.implicit.map(line('imp')), i.rune.map(line('rune')), i.explicit.map((m) => line(i.crafted.includes(m) ? 'craft' : '')(m)), i.flavour ? [`<div class="flav">${esc(i.flavour)}</div>`] : []] });
}
function candTip(c) {
  const props = Object.entries(c.properties || {}).map(([k, v]) => `<div class="props">${esc(k)}${v === true || v === '' ? '' : `: <b>${esc(v)}</b>`}</div>`);
  const r = c.requirements || {};
  const needs = [r.level ? `Level <b>${r.level}</b>` : null, r.str ? `<b>${r.str}</b> Str` : null, r.dex ? `<b>${r.dex}</b> Dex` : null, r.int ? `<b>${r.int}</b> Int` : null].filter(Boolean);
  const req = [c.itemLevel ? `<div class="props">Item level <b>${c.itemLevel}</b></div>` : '', needs.length ? `<div class="props">Requires ${needs.join(', ')}</div>` : ''].filter(Boolean);
  const l = c.lines;
  return tip({ rarity: c.rarity, name: c.name || c.base, base: c.name ? c.base : '', sections: [props, req, l.enchant.map(line('craft')), l.implicit.map(line('imp')), l.rune.map(line('rune')), l.explicit.map((m) => line(l.crafted.includes(m) ? 'craft' : '')(m)), c.unidentified ? ['<div class="mod craft">Unidentified</div>'] : []] });
}

// ---- the ledger of one swap -----------------------------------------------------------------------
const fmt = (n, unit) => `${n}${unit}`;
const signed = (n, unit) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}${unit}`;
function ledger(c) {
  if (!c.ledger.length && !c.gains.length && !c.loses.length) return '<p class="ar-none">The two pieces are the same in everything this page compares.</p>';
  const rows = c.ledger.map((r) => {
    // The bar is the change as a share of the larger of the two numbers: a line that goes to
    // nothing, or comes from nothing, fills its side.
    const share = r.tone === 'same' ? 0 : Math.max(8, Math.round((Math.abs(r.delta) / Math.max(Math.abs(r.from), Math.abs(r.to), 1)) * 100));
    const total = r.total ? `<span class="lg-total">Your total: <b>${fmt(r.total.now, r.unit)}</b> to <b class="${r.tone}">${fmt(r.total.after, r.unit)}</b>${r.total.cap && r.total.after > r.total.cap ? ` <i>(the game counts ${r.total.cap}% at most)</i>` : ''}</span>` : '';
    return `<li class="lg-row ${r.tone}"><span class="lg-label">${esc(r.label)}</span><span class="lg-from">${fmt(r.from, r.unit)}</span>
      <span class="lg-beam" aria-hidden="true"><i style="--w:${share}%"></i></span><span class="lg-to">${fmt(r.to, r.unit)}</span>
      <span class="lg-delta">${r.tone === 'same' ? 'same' : signed(r.delta, r.unit)}</span>${total}</li>`;
  }).join('');
  const words = (list, cls, head) => (list.length ? `<div class="lg-words ${cls}"><h5>${head}</h5><ul>${list.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>` : '');
  return `<ol class="ledger" aria-label="What the swap changes">${rows}</ol>
    ${c.gains.length || c.loses.length ? `<div class="lg-lines">${words(c.gains, 'gain', `You also gain`)}${words(c.loses, 'loss', `You also lose`)}</div>` : ''}`;
}
const cautions = (c) => (c.cautions.length ? `<ul class="ar-cautions">${c.cautions.map((x) => `<li class="${x.tone}">${esc(x.text)}</li>`).join('')}</ul>` : '');

// Where the piece lies: the tab, the cell on a small map of it, and a search string for the game.
function where(c) {
  const p = c.place || {};
  const cell = p.cell;
  const grid = p.kind === 'tab' || p.kind === 'bag' ? { cols: 12, rows: p.kind === 'bag' ? 5 : 12 } : null;
  const map = cell && grid ? `<div class="ar-map" style="--cols:${grid.cols};--rows:${grid.rows}" role="img" aria-label="Row ${cell.row + 1}, column ${cell.col + 1}"><i style="grid-column:${cell.col + 1} / span ${cell.w || 1};grid-row:${cell.row + 1} / span ${cell.h || 1}"></i></div>` : '';
  const find = c.name || c.base;
  return `<div class="ar-where">${map}<div>
    <p class="ar-place"><b>${esc(p.label ? p.label[0].toUpperCase() + p.label.slice(1) : 'Place not known')}</b>${cell ? `, row ${cell.row + 1}, column ${cell.col + 1}` : ''}${c.lastSeen ? ` · seen ${age(c.lastSeen)}` : ''}</p>
    <p class="ar-find"><code>"${esc(find)}"</code> <button class="ghost small" type="button" data-copy="${esc(`"${find}"`)}">Copy</button> <span>for the stash's Highlight Items box</span></p>
  </div></div>`;
}

// ---- what the player holds for the piece the player wears ---------------------------------------------------------
// A line under the "From the guide" mark does not also open "Guide:".
const untag = (source, text) => (source === 'Guide' ? String(text).replace(/^Guide: /, '') : text);
const src = (s) => `<span class="src ${s === 'Guide' ? 'guide' : ''}">${s === 'Guide' ? 'From the guide' : s === 'Check' ? `Your character` : esc(s)}</span>`;
function improve(slot) {
  const cards = [
    ...slot.advice.map((a) => `<li class="ar-card"><h5>${esc(a.title)}</h5><p>${src(a.source)}${esc(untag(a.source, a.detail))}</p></li>`),
    ...slot.improve.map((i) => `<li class="ar-card"><h5>${esc(i.title)}</h5><p>${src(i.source)}${esc(untag(i.source, i.detail))}</p>
      ${i.wait ? `<p class="ar-wait">${esc(i.wait)}</p>` : ''}
      ${i.items.length ? `<ul class="ar-held">${i.items.map((it) => `<li><button class="ar-open" type="button" data-open="${esc(it.key)}">${img(byName(it.name), '', 'ar-ico')}<span><b>${esc(it.name)}</b>${it.count > 1 ? ` × ${it.count}` : ''}<em>${esc(it.place?.label || '')}</em>${it.does.map((d) => `<i>${esc(d)}</i>`).join('')}</span></button></li>`).join('')}</ul>` : ''}</li>`),
  ];
  return cards.length ? `<section class="ar-improve"><h4>For the piece you wear</h4><ul>${cards.join('')}</ul></section>` : '';
}

// ---- one slot, in full ------------------------------------------------------------------------------
function versus(worn, c, label) {
  const side = (cls, eyebrow, name, rarity, art) => `<div class="vs-side ${cls}"><span class="vs-eyebrow">${esc(eyebrow)}</span><div class="vs-art">${art}</div><span class="vs-name r-${esc(rarity)}">${esc(name)}</span></div>`;
  const place = c.place?.kind === 'tab' ? `In ${tabSay(c.place, { stash: true })}` : c.place?.kind === 'bag' ? `In your bag` : `In your stash`;
  return `<div class="versus">${worn ? side('worn', `You wear`, worn.name || worn.base, worn.rarity, img(artOf(worn), worn.icon)) : side('worn none', `You wear`, `No ${label.toLowerCase()}`, 'Normal', '')}
    <div class="vs-arrow" aria-hidden="true"><svg viewBox="0 0 120 24"><path d="M2 12h104"/><path d="M98 4l12 8-12 8"/></svg></div>
    ${side('new', place, c.name || c.base, c.rarity, img(byName(c.base), ''))}</div>`;
}

// Why a piece is or is not suggested, when there is more to say than the numbers above already do:
// a rule of the guide's, or a piece the guide does not want. The line that only repeats the
// differences is left out.
function why(c) {
  const more = c.reasons.filter((r) => !isComparison(r));
  if (c.wear && !more.length) return '';
  return `<section class="ar-why"><h4>${c.wear ? 'Why it is suggested' : 'What the guide says about it'}</h4><p>${src(c.source)}${esc(c.headline)}.</p>${more.map((r) => `<p>${esc(r)}</p>`).join('')}</section>`;
}

function panel(slot, c, charms) {
  const worn = slot.worn;
  const s = STATE[slot.state];
  // A charm slot: the charm the player wears, and the others the player holds.
  if (slot.charm) {
    return `<header class="ar-head"><span class="label">Charm</span><h3>${esc(worn.name || worn.base)}</h3></header>
      <div class="ar-pair one">${wornTip(worn)}</div>
      ${charms.held.length ? `<section class="ar-improve"><h4>Other charms you have</h4><ul>${charms.held.map((h) => `<li><button class="ar-open" type="button" data-open="${esc(h.key)}">${img(byName(h.base), '', 'ar-ico')}<span><b>${esc(h.name)}</b><em>${esc(h.place?.label || '')}</em>${h.lines.filter((l) => !/^Currently has /.test(l)).map((l) => `<i>${esc(l)}</i>`).join('')}</span></button></li>`).join('')}</ul></section>` : ''}`;
  }
  // The pick comes first. Without one the worn piece does, and the others kept for the slot can be
  // looked at beside it.
  const cands = [slot.swap, ...slot.others].filter(Boolean);
  const tab = (i, on, head, name) => `<button type="button" class="${on ? 'on' : ''}" data-cand="${i}"${i >= 0 && cands[i] ? ` data-card="${esc(cands[i].key)}"` : ''} aria-pressed="${on}">${head}<small>${esc(name)}</small></button>`;
  const tabs = cands.length > (slot.swap ? 1 : 0) ? `<div class="ar-tabs" role="group" aria-label="Your pieces for this slot">${slot.swap ? '' : tab(-1, !c, `You wear`, worn ? worn.name || worn.base : 'Nothing')}${cands.map((x, i) => tab(i, x === c, x.wear ? 'Suggested' : 'Another option', x.name || x.base)).join('')}</div>` : '';
  if (!c) {
    const none = slot.state === 'empty' ? `Nothing is worn here, and nothing in your stash fits.` : slot.state === 'improve' ? `Nothing in your stash beats it, but you have something that improves it.` : `Nothing in your stash beats this.`;
    return `<header class="ar-head"><span class="label">${esc(slot.label)}</span>${s ? `<span class="ar-pill ${s.mark}">${mark(s.mark)}${esc(s.word)}</span>` : `<span class="ar-pill fine">${worn ? 'Keep it on' : 'Empty'}</span>`}<h3>${esc(worn ? worn.name || worn.base : `No ${slot.label.toLowerCase()}`)}</h3><p>${esc(none)}</p></header>
      ${tabs}${improve(slot)}${worn ? `<div class="ar-pair one">${wornTip(worn)}</div>` : ''}`;
  }
  const pill = c.wear ? (c.blocked ? STATE.blocked : c.clean ? STATE.swap : STATE.trade) : { mark: 'fine', word: 'Not suggested' };
  return `<header class="ar-head"><span class="label">${esc(slot.label)}</span><span class="ar-pill ${pill.mark}">${MARKS[pill.mark] ? mark(pill.mark) : ''}${esc(pill.word)}</span></header>
    ${tabs}${versus(worn, c, slot.label)}
    ${cautions(c)}${ledger(c)}
    ${why(c)}
    <section class="ar-why"><h4>Where it is</h4>${where(c)}
      <p class="ar-acts"><button class="ghost small" type="button" data-open="${esc(c.key)}">Full details</button></p></section>
    ${improve(slot)}
    <section class="ar-why"><h4>The two pieces</h4><div class="ar-pair">${worn ? wornTip(worn) : ''}${candTip(c)}</div></section>`;
}

// ---- skill gems -----------------------------------------------------------------------------------
function gems(g) {
  const raise = g.raise.map((r) => `<li class="ar-gem"><div class="ar-gem-art">${r.art ? img(r.art, '') : ''}</div><div><h5>${esc(r.skill)}: level ${r.from} to ${r.to}</h5>
    <p>${src('Check')}You have an <button class="ar-link" type="button" data-open="${esc(r.gem.key)}">${esc(r.gem.name)}</button> ${esc(r.gem.place?.label || '')}. Right-click it and pick ${esc(r.skill)} to raise the gem you already use. Level ${r.to} needs character level ${r.needsLevel}.</p>
    ${r.gem.mayBeGone ? '<p class="ar-fine">It may have moved since it was last seen.</p>' : ''}</div></li>`).join('');
  const waiting = g.waiting.map((w) => `<li class="ar-gem quiet"><div><h5>${esc(w.gem)}</h5><p>Keep it. A skill of that level needs character level ${w.level}.</p></div></li>`).join('');
  const sup = g.supports.missing.length ? `<li class="ar-gem"><div><h5>Supports the guide still wants</h5><p>${src('Guide')}${esc(g.supports.missing.map((m) => `${m.support} on ${m.skill}`).join(', '))}. ${g.supports.count ? `You have ${g.supports.count} uncut support gem${g.supports.count > 1 ? 's' : ''}: right-click one and look for it in the list.` : `No uncut support gem is known in your stash.`}</p></div></li>` : '';
  if (!raise && !waiting && !sup) return '';
  return `<section class="ar-gems"><header><span class="label">Skill gems</span><h3>${g.raise.length ? `${g.raise.length} skill${g.raise.length > 1 ? 's' : ''} you can raise with a gem you have` : `Gems you have`}</h3></header>
    <ul>${raise}${sup}${waiting}</ul>${g.keep ? `<p class="ar-fine">${esc(g.keep)}</p>` : ''}</section>`;
}

// ---- the whole section ------------------------------------------------------------------------------
// Rarity gear, for roaming when a zone is easy: one closed line with how much the player wears and what the player's
// stash could add, and inside it each slot's piece with what the swap loses and gains besides.
function rarity(r) {
  if (!r || (!r.worn && !r.slots.length)) return '';
  const head = `Rarity gear: you wear ${r.worn}% increased Rarity of Items found${r.slots.length ? `, and your stash could add ${r.most}%` : ''}`;
  if (!r.slots.length) return `<p class="ar-fine ar-rarity-line">${esc(head)}.</p>`;
  const row = (s) => `<li><span class="ar-rarity-slot">${esc(s.label)}</span><button class="ar-link" type="button" data-open="${esc(s.key)}">${esc(s.name)}</button><b>+${s.gain}%</b>
    <span class="ar-rarity-cost">${s.loses.length ? `loses ${esc(s.loses.join(', '))}` : 'loses nothing'}${s.gains.length ? `; gains ${esc(s.gains.join(', '))}` : ''}</span></li>`;
  return `<details class="st-more ar-rarity"${rarityOpen ? ' open' : ''}><summary>${esc(head)}</summary><ul class="ar-rarity-list">${r.slots.map(row).join('')}</ul></details>`;
}

function summary(u) {
  const s = u.summary;
  const chip = (n, k, one, many, jump) => (n ? `<button type="button" class="ar-chip ${k}" data-jump="${jump}">${mark(k)}<b>${n}</b><span>${n === 1 ? one : many}</span></button>` : '');
  const chips = [chip(s.clean, 'up', 'better in every way', 'better in every way', 'swap'), chip(s.trades, 'trade', 'trade-off to compare', 'trade-offs to compare', 'trade'), chip(s.blocked, 'wait', `you cannot wear yet`, `you cannot wear yet`, 'blocked'), chip(s.improve, 'gem', `piece you can improve`, `pieces you can improve`, 'improve'), chip(s.gems, 'gem', 'skill to raise', 'skills to raise', 'gems')].join('');
  const all = s.all && s.swaps > 1 ? `<div class="ar-all"><span class="label">If you make all ${s.swaps} swaps</span><ul>${s.all.rows.map((r) => `<li class="${r.tone}"><span>${esc(r.label)}</span><b>${fmt(r.now, r.unit)}</b><i aria-hidden="true">→</i><b class="to">${fmt(r.after, r.unit)}</b></li>`).join('')}</ul>${s.all.cautions.length ? `<ul class="ar-cautions">${s.all.cautions.map((x) => `<li class="${x.tone}">${esc(x.text)}</li>`).join('')}</ul>` : ''}</div>` : '';
  // Said only when it matters: a suggested piece not seen for a while may no longer be where it was.
  const fresh = s.mayBeGone && s.oldestRead ? `${s.mayBeGone === s.swaps ? 'These pieces' : `${s.mayBeGone} of these pieces`} may have moved: last seen ${age(s.oldestRead)}.` : '';
  return `${chips ? `<div class="ar-chips">${chips}</div>` : `<p class="ar-none lead">Nothing in your stash beats what you wear or improves it.</p>`}${all}${fresh ? `<p class="ar-fine ar-fresh">${esc(fresh)}</p>` : ''}`;
}

function totals(st, u) {
  const t = st.advice?.totals;
  if (!t) return '';
  const cell = (v, label, cls, title) => `<div class="total ${cls || ''}"${title ? ` title="${esc(title)}"` : ''}><b>${v}</b><span>${label}</span></div>`;
  const a = u?.attributes;
  const three = (p) => `${p.str}, ${p.dex}, ${p.int}`;
  const how = a ? `${a.how} Strength, Dexterity and Intelligence in that order: ${three(a.parts.start)} from your class, ${three(a.parts.tree)} from passives, ${three(a.parts.gear)} from gear.` : '';
  return [cell(`+${t.life}`, 'life', t.life < 100 ? 'low' : ''), cell(`${t.fire}%`, 'fire resistance', 'fire'), cell(`${t.cold}%`, 'cold resistance', 'cold'), cell(`${t.lightning}%`, 'lightning resistance', 'lightning'), cell(`${t.chaos}%`, 'chaos resistance'), cell(`${t.movementSpeed}%`, 'movement speed', t.movementSpeed === 0 ? 'low' : ''), cell(`+${t.spirit}`, 'spirit'),
    ...(a ? [cell(a.str, 'strength', 'attr', how), cell(a.dex, 'dexterity', 'attr', how), cell(a.int, 'intelligence', 'attr', how)] : [])].join('');
}

function render(st) {
  state = st;
  const c = st?.character;
  const u = st?.stash?.upgrades || null;
  const [doll, duel] = [$('doll'), $('duel')];
  if (!doll || !duel) return;
  if (!c) { doll.innerHTML = ''; duel.innerHTML = '<p class="empty">No gear to show yet.</p>'; $('totals').innerHTML = ''; $('upSummary').innerHTML = ''; $('upGems').innerHTML = ''; hud(null); return; }
  if (shownFor !== c.name) { shownFor = c.name; selected = null; for (const k of Object.keys(chosen)) delete chosen[k]; }
  $('totals').innerHTML = totals(st, u);
  const slots = new Map((u?.slots || []).map((s) => [s.slot, s]));
  const by = new Map(c.equipment.map((i) => [i.slot, i]));
  const places = { ...DOLL };
  c.equipment.filter((i) => i.slot.startsWith('charm')).forEach((ch, i) => { places[ch.slot] = [4 + i, 7, 1, 1]; });
  if (by.has('weaponSet2') && !by.has('offHand')) { places.weaponSet2 = DOLL.offHand; delete places.offHand; }
  // The first look lands on the best news: a clean upgrade, then a trade, then the weapon.
  if (!selected || !(selected in places)) selected = ['swap', 'trade', 'blocked', 'improve'].map((k) => (u?.slots || []).find((s) => s.state === k)?.slot).find(Boolean) || (by.has('weapon') ? 'weapon' : c.equipment[0]?.slot);
  doll.innerHTML = Object.entries(places).map(([slot, [col, row, w, h]]) => {
    const i = by.get(slot);
    const s = slots.get(slot);
    const st2 = s ? STATE[s.state] : null;
    const pos = `grid-column:${col} / span ${w};grid-row:${row} / span ${h}`;
    const badge = st2 ? `<span class="ar-badge ${st2.mark}" title="${esc(st2.title)}">${mark(st2.mark)}</span>` : '';
    if (!i) return `<button type="button" class="slot vacant ${slot === selected ? 'sel' : ''} ${st2 ? `has-${st2.mark}` : ''}" style="${pos}" data-slot="${esc(slot)}" aria-label="${esc(SLOT_WORD[slot] || 'Charm')}: empty${st2 ? `. ${st2.title}` : ''}"><span>${esc(SLOT_WORD[slot] || 'Charm')}</span>${badge}</button>`;
    const pips = (i.socketedArt || []).filter(Boolean).map((p) => img(p)).join('');
    return `<button type="button" class="slot r-${esc(i.rarity)} ${slot === selected ? 'sel' : ''} ${st2 ? `has-${st2.mark}` : ''}" style="${pos}" data-slot="${esc(slot)}" aria-pressed="${slot === selected}" aria-label="${esc(i.slotName)}: ${esc(i.name || i.base)}${st2 ? `. ${st2.title}` : ''}">${img(artOf(i), i.icon)}${pips ? `<span class="pips">${pips}</span>` : ''}${badge}</button>`;
  }).join('');
  $('upSummary').innerHTML = u ? summary(u) : '';
  const slot = slots.get(selected) || (by.has(selected) ? { slot: selected, label: SLOT_WORD[selected] || 'Charm', worn: by.get(selected), state: 'fine', swap: null, others: [], improve: [], advice: [], charm: selected.startsWith('charm') } : null);
  const cands = slot ? [slot.swap, ...slot.others].filter(Boolean) : [];
  // Which piece stands beside the worn one: the pick, unless the player chose another. A slot with no pick
  // opens on the worn piece alone.
  const want = chosen[selected] ?? (slot?.swap ? 0 : -1);
  const c2 = want < 0 ? null : cands[Math.min(want, cands.length - 1)] || null;
  duel.innerHTML = slot ? panel(slot, c2, u?.charms || { held: [] }) : '<p class="empty">Choose a piece on the left.</p>';
  duel.classList.toggle('enter', entered !== `${selected}:${want}`);
  entered = `${selected}:${want}`;
  // How the comparison is made, once for the section, closed until asked for.
  const method = st.stash?.method?.length ? `<details class="st-more ar-method"${methodOpen ? ' open' : ''}><summary>How this is worked out</summary>${st.stash.method.map((m) => `<p>${esc(m)}</p>`).join('')}</details>` : '';
  $('upGems').innerHTML = (u ? gems(u.gems) : '') + (u ? rarity(u.rarity) : '') + method;
  hud(u);
}

// The top bar's count: how much is waiting, wherever the player is on the page.
function hud(u) {
  const el = $('hudUp');
  if (!el) return;
  const s = u?.summary;
  const n = s ? s.swaps + s.gems + s.improve : 0;
  el.hidden = !n;
  if (!n) return;
  const parts = [s.swaps ? `${s.swaps} gear swap${s.swaps > 1 ? 's' : ''}` : null, s.improve ? `${s.improve} to improve` : null, s.gems ? `${s.gems} gem${s.gems > 1 ? 's' : ''} to use` : null].filter(Boolean);
  el.innerHTML = `${mark(s.clean ? 'up' : s.swaps ? 'trade' : 'gem')}<span>${esc(parts.join(' · '))}</span>`;
  el.className = `hud-up ${s.clean ? 'up' : s.swaps ? 'trade' : 'gem'}`;
}

$('gear')?.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || !state) return;
  if (b.dataset.slot) { selected = b.dataset.slot; render(state); }
  else if (b.dataset.cand !== undefined) { chosen[selected] = Number(b.dataset.cand); render(state); }
  else if (b.dataset.open) dispatchEvent(new CustomEvent('ledger:open-item', { detail: b.dataset.open }));
  else if (b.dataset.copy) { await navigator.clipboard.writeText(b.dataset.copy).catch(() => {}); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1600); }
  else if (b.dataset.jump) {
    if (b.dataset.jump === 'gems') { $('upGems').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const s = state.stash?.upgrades?.slots.find((x) => x.state === b.dataset.jump);
    if (s) { selected = s.slot; render(state); $('duel').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  }
});

$('upGems')?.addEventListener('toggle', (e) => { if (e.target.classList?.contains('ar-method')) methodOpen = e.target.open; if (e.target.classList?.contains('ar-rarity')) rarityOpen = e.target.open; }, true);
$('upGems')?.addEventListener('click', (e) => { const b = e.target.closest('button[data-open]'); if (b) dispatchEvent(new CustomEvent('ledger:open-item', { detail: b.dataset.open })); });
addEventListener('ledger:state', (e) => render(e.detail));
// Ages move on while nothing else changes.
if (!frozen) setInterval(() => { if (state) render(state); }, 60000);
