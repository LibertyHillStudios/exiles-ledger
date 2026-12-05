// The Stash section: what is not known yet, the upgrade picks by slot, what the swaps do
// together, search strings for the stash's Highlight Items box, and every kept item with where it
// is now and how that is known. It draws from state.stash, which the companion works out again on
// every sync, copy, removal and picture, and redraws whenever the page receives a new state.
import { byName, isComparison, itemDetail, picture } from './source.js';
import { goneNames, panelLines, placeParts, tabSay } from './itemcardmodel.js';
import { tidyCard } from './itemcard.js';
import { find, gameSearch, indexItems, insideOf, ordered, split, statsOf, typesOf, statKey as statKeyOf } from './stashfind.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const frozen = new URLSearchParams(location.search).has('frozen');

// "3 minutes ago", "yesterday at 6:05 PM": how old what the advice rests on is.
function age(iso, now = Date.now()) {
  // A time the page was not given is never worded as a number.
  if (!iso || Number.isNaN(Date.parse(iso))) return 'some time ago';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 50) return 'just now';
  if (s < 90) return 'a minute ago';
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 5400) return 'an hour ago';
  if (s < 86400) return `${Math.round(s / 3600)} hours ago`;
  return s < 172800 ? `yesterday at ${clock.format(new Date(iso))}` : `${Math.round(s / 86400)} days ago`;
}
// Where an item is now, in a word or two, and whether a picture showed it there (seen) or it was
// worked out from what moved (likely).
const PLACE = { tab: (p) => tabSay(p), bag: () => 'Bag', worn: () => 'Worn', sold: () => 'Sold', gone: () => 'Gone', stash: () => 'Stash', moved: () => 'Moved', pending: () => 'Reading', unknown: () => 'Not known' };
const placeWord = (p) => (PLACE[p.kind] || PLACE.unknown)(p);
const likely = (p) => p.how === 'moved';
function placeHow(p) {
  if (p.how === 'seen') return `seen there ${age(p.at)}`;
  if (p.how === 'moved') return `${p.label}: it left ${p.from} ${age(p.leftBy)}`;
  if (p.kind === 'tab') return `the tab that was open when you copied it`;
  if (p.kind === 'pending') return 'still being looked up';
  return 'place not known';
}
const placeTag = (p) => `<span class="st-place ${likely(p) ? 'likely' : p.kind === 'unknown' || p.kind === 'pending' ? 'none' : 'seen'} k-${esc(p.kind)}"><b>${esc(placeWord(p))}</b>${likely(p) ? '<i>probably</i>' : ''}</span>`;
const unsure = (e) => (e.picture?.notSure?.length ? `<p class="st-unsure"><b>${e.picture.notSure.length} line${e.picture.notSure.length > 1 ? 's' : ''} could not be read clearly.</b> Copy the item with Ctrl+C to count ${e.picture.notSure.length > 1 ? 'them' : 'it'}.</p>` : '');

const WORD_CLASS = { 'Wear it': 'w-wear', Keep: 'w-keep', Sell: 'w-sell', 'Identify first': 'w-ident', Worn: 'w-worn', 'Use it': 'w-wear', Check: 'w-keep' };
const word = (g) => `<span class="st-word ${WORD_CLASS[g.word] || 'w-keep'}">${esc(g.word)}</span>`;
// The reason without the item's own name in front: the name is already beside it.
const sentence = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
const reason = (e) => { const n = `${e.name || e.base}: `; const r = e.glance.reason; return sentence(r.startsWith(n) ? r[n.length].toUpperCase() + r.slice(n.length + 1) : r); };
const art = (base, cls = '') => picture(byName(base), '', `st-art ${cls}`, 'mark');
// Rarity gear carries a tag wherever a piece is named, so it can be told at a glance.
const rarityTag = (n) => (n ? `<span class="st-rarity" title="${n}% increased Rarity of Items found">Rarity ${n}%</span>` : '');
// The alt gear tab as the page says it: by its number.
const altTab = (a) => tabSay({ tab: a.tab }, { stash: true });
const gone = (why) => (why ? `<p class="st-gone"><b>May have moved.</b> ${esc(why)}</p>` : '');
// The one hand correction left: in an item's own panel, for an item that is not there any more.
// The list drops the rest by itself (companion/lib/stash.mjs tidy).
const sold = (key) => `<button class="st-sold" type="button" data-sold="${esc(key)}">Not there any more</button>`;

// What the list did by itself and what it is still working on: one short line each, only when
// there is something to say.
function status(s) {
  const names = goneNames(s.tidied, s.entries);
  const tidied = names.length ? `<p class="st-fine">No longer there, so taken off this list: ${esc(names.slice(0, 6).join(', '))}${names.length > 6 ? ` and ${names.length - 6} more` : ''}.</p>` : '';
  const busy = (s.unknowns?.pending || 0) + (s.presses?.waiting || 0);
  const waiting = busy ? `<p class="st-fine">${busy} screenshot${busy > 1 ? 's' : ''} still being processed.</p>` : '';
  return `${tidied}${waiting}`;
}

// ---- the stash as the game lays it out, and one item opened ----------------------------------
// Every stash tab and the bag as a grid (companion/lib/stash.mjs tabsView): each kept item in its
// own cells. Any item, here or anywhere else in the section, opens into everything known about it.
let tabShown = 'all';
const opener = (key, inner, cls = 'st-open') => `<button class="${cls}" type="button" data-item="${esc(key)}">${inner}</button>`;
const areaName = (a) => (a.kind === 'bag' ? 'Bag' : tabSay({ tab: a.tab }));
// A grid of `cols` by `rows` cells with tiles placed in it, drawn like the game's stash.
const grid = (cols, rows, tiles, label) => `<div class="st-grid" role="group" aria-label="${esc(label)}" style="--cols:${cols};--rows:${rows}">${tiles}</div>`;
const tileAt = (c) => `grid-column:${c.col + 1} / span ${c.w || 1};grid-row:${c.row + 1} / span ${c.h || 1}`;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function tabGrid(a, byKey, s, alone = false) {
  const items = a.items.map((i) => {
    const e = byKey.get(i.key);
    if (!e) return '';
    const stale = e.mayBeGone ? 'stale' : '';
    return `<button class="st-tile r-${esc(e.rarity)} ${stale}" type="button" data-item="${esc(i.key)}" style="${tileAt(i)}" title="${esc(`${e.name || e.base}${e.name ? `, ${e.base}` : ''}`)}">${art(e.base)}${e.stackSize ? `<i>${e.stackSize.have}</i>` : ''}</button>`;
  }).join('');
  const loose = a.loose.map((k) => byKey.get(k)).filter(Boolean);
  const count = a.items.length + loose.length;
  // A tab whose items have no known squares is a plain list of names.
  const listOnly = !a.items.length && loose.length > 0;
  const body = listOnly
    ? `<ul class="st-area-list">${loose.map((e) => `<li>${opener(e.key, `<span class="r-${esc(e.rarity)}">${esc(e.name || e.base)}${e.stackSize ? ` &times;${e.stackSize.have}` : ''}</span>`)}</li>`).join('')}</ul>`
    : grid(a.cols, a.rows, items, `${areaName(a)}: ${a.items.length} items`);
  const isBox = a.kind === 'tab' && s.alt?.tab === a.tab;
  return `<section class="st-area">
    <header><h3>${esc(areaName(a))}${isBox ? ' <span class="st-area-note">your alt gear tab</span>' : ''}</h3>
      <span class="st-fine">${plural(count, 'item', 'items')} known</span></header>
    ${body}
    ${loose.length && !listOnly ? `<p class="st-fine">Also here, spot not known: ${loose.map((e) => opener(e.key, `<span class="r-${esc(e.rarity)}">${esc(e.name || e.base)}</span>`)).join(', ')}.</p>` : ''}
    ${alone ? inside(a, byKey) : ''}
  </section>`;
}

// What is in one tab, by name, beside its picture: each type where its first item lies, each name a
// button like its tile. Drawn only for a tab opened by itself, where the picture leaves room.
function inside(a, byKey) {
  // A tab with no squares known is already a list of names.
  if (!a.items.length) return '';
  const groups = insideOf(a, (k) => byKey.get(k));
  if (!groups.length) return '';
  const row = (i) => { const e = byKey.get(i.key); return `<li>${opener(i.key, `<span class="r-${esc(e.rarity)}">${esc(e.name || e.base)}</span>${e.name ? `<small>${esc(e.base)}</small>` : ''}${i.n > 1 ? `<small>&times;${i.n}</small>` : e.stackSize ? `<small>&times;${e.stackSize.have}</small>` : ''}`)}</li>`; };
  return `<aside class="st-inside" aria-label="${esc(areaName(a))}, by name">${groups.map((g) => `<section><h4>${esc(g.type)} <i>${g.n}</i></h4><ul>${g.items.map(row).join('')}</ul></section>`).join('')}</aside>`;
}

function tabsPanel(s) {
  const areas = s.tabs || [];
  if (!areas.length) return '';
  const byKey = new Map(s.entries.map((e) => [e.key, e]));
  if (tabShown !== 'all' && !areas.some((a) => a.id === tabShown)) tabShown = 'all';
  const strip = [{ id: 'all', label: 'All tabs' }, ...areas.map((a) => ({ id: a.id, label: areaName(a), box: a.kind === 'tab' && s.alt?.tab === a.tab }))]
    .map((t) => `<button class="st-tabbtn ${t.id === tabShown ? 'on' : ''}" type="button" role="tab" aria-selected="${t.id === tabShown}" data-tab="${esc(t.id)}">${esc(t.label)}${t.box ? '<i>alt gear</i>' : ''}</button>`).join('');
  const shown = tabShown === 'all' ? areas : areas.filter((a) => a.id === tabShown);
  return `<div class="st-board">
    <p class="st-fine">Click an item for its details.</p>
    <div class="st-tabstrip" role="tablist">${strip}</div>
    <div class="st-areas ${shown.length === 1 ? 'one' : ''}">${shown.map((a) => tabGrid(a, byKey, s, shown.length === 1)).join('')}</div></div>`;
}

// The game's tooltip for one item, from its full detail (the server's /api/stash/item) or, until
// that arrives, from the lines the list holds.
function gameTip(e, d) {
  const line = (cls) => (m) => `<div class="mod ${cls}">${esc(m)}</div>`;
  const props = d ? [...Object.entries(d.properties).map(([k, v]) => `<div class="props">${esc(k)}${v === true ? '' : `: <b>${esc(v)}</b>`}</div>`), ...(d.stackSize ? [`<div class="props">Stack: <b>${d.stackSize.have}${d.stackSize.max ? ` / ${d.stackSize.max}` : ''}</b></div>`] : [])] : [];
  const r = d?.requirements || e.requirements || {};
  const needs = [r.level ? `Level <b>${r.level}</b>` : null, r.str ? `<b>${r.str}</b> Str` : null, r.dex ? `<b>${r.dex}</b> Dex` : null, r.int ? `<b>${r.int}</b> Int` : null].filter(Boolean);
  const reqs = [d?.itemLevel ? `<div class="props">Item level <b>${d.itemLevel}</b></div>` : '', needs.length ? `<div class="props">Requires ${needs.join(', ')}</div>` : '', d?.sockets ? `<div class="props">Sockets: <b>${d.sockets}</b></div>` : ''].filter(Boolean);
  const state = [d?.unidentified || e.unidentified ? 'Unidentified' : null, d?.corrupted ? 'Corrupted' : null, d?.mirrored ? 'Mirrored' : null].filter(Boolean).map((x) => `<div class="mod craft">${x}</div>`);
  const sections = d
    ? [props, reqs, d.enchant.map(line('craft')), d.implicit.map(line('imp')), d.rune.map(line('rune')), d.explicit.map((m) => line(d.crafted.includes(m) ? 'craft' : '')(m)), d.notes.map((n) => `<div class="small">${esc(n)}</div>`), state, d.flavour ? [`<div class="flav">${esc(d.flavour)}</div>`] : []]
    : [reqs, (e.mods || []).map(line('')), state];
  const body = sections.filter((x) => x && x.length).map((x) => x.join('')).join('<div class="sep"></div>');
  const name = e.name || e.base;
  return `<div class="gt r-${esc(e.rarity)}"><div class="gt-head"><div class="n">${esc(name)}</div>${e.name ? `<div class="b">${esc(e.base)}</div>` : ''}</div><div class="gt-body">${body || '<div class="small">No more details are known.</div>'}</div></div>`;
}

const same = (text) => String(text || '').replace(/[.\s]+$/, '').trim();
// Whether the one sentence beside the word already says the pick's headline (it does for a piece kept for rarity).
// Everything the section knows about one item: the verdict, where it lies and how that is known,
// what it would do for a new character, how it compares with what the player wears, and its own text.
function itemPanel(key, d = null) {
  const s = last?.stash;
  const e = s?.entries.find((x) => x.key === key);
  if (!e) return '<p class="empty">That item is no longer on this page: it was sold, moved or replaced.</p>';
  const pick = (s.picks || []).flatMap((g) => g.candidates).find((c) => c.key === key);
  const piece = s.alt ? [...s.alt.classes.flatMap((k) => k.pieces.map((p) => [p, k])), ...s.alt.left.map((p) => [p, null])].find(([p]) => p.key === key) : null;
  const facts = [];
  facts.push(`<section><h4>What to do with it</h4><div class="st-verdict">${word(e.glance)}${rarityTag(e.rarityFound)}<span class="st-reason">${esc(reason(e))}</span></div>
    ${pick ? `${panelLines(e.glance.reason, pick, e.name || e.base, `what you wear`).map((l) => `<p>${esc(l)}</p>`).join('')}${pick.reasons.filter((r) => !(pick.differences.length && isComparison(r))).map((r) => `<p>${esc(r)}</p>`).join('')}` : ''}</section>`);
  // Where it is, how fresh that is, and what is missing from what is known of it.
  const cell = e.place.cell ? `<span>, row ${e.place.cell.row + 1}, column ${e.place.cell.col + 1}</span>` : '';
  const how = placeHow(e.place);
  facts.push(`<section><h4>Where it is</h4><p>${placeTag(e.place)}${cell}<span> · ${esc(how)}</span></p>
    ${gone(e.mayBeGone)}${unsure(e)}</section>`);
  if (piece) {
    const [p, k] = piece;
    const of = k ? esc(k.label.toLowerCase()) : '';
    const where = p.fits && p.to ? `It has a place in your alt gear tab${s.alt.tab ? ` (${altTab(s.alt)})` : ''}: row ${p.to.row + 1}, column ${p.to.col + 1}.` : p.reasons?.length ? 'It would suit a new character, but the alt gear tab has no room for it: other pieces took its squares first.' : '';
    // A piece kept back for the player's own character says so under its own heading.
    const forMain = !where && !p.reasons?.length && /^(kept for |for .+ to wear now)/i.test(p.why || '');
    facts.push(`<section><h4>${forMain ? 'Not for a new character' : 'For a new character'}</h4>${where ? `<p>${esc(where)}</p>` : ''}
      ${p.reasons?.length ? `<ul class="st-reasons">${p.reasons.map((r) => `<li>${altReason(r, of)}</li>`).join('')}</ul>` : ''}
      ${p.why ? `<p>${esc(sentence(p.why[0].toUpperCase() + p.why.slice(1)))}</p>` : ''}${p.warned ? `<p>${esc(sentence(p.warned))}</p>` : ''}
      ${p.level !== undefined ? `<p class="st-fine">${p.level > 1 ? `Wearable from level ${p.level}` : 'Wearable at any level'}${p.levelHow === 'worked out' ? ' (estimated from its modifiers)' : p.levelHow === 'base' ? ' (at least: only its base type is known)' : ''}${altNeeds(p) ? `; needs ${altNeeds(p)}` : ''}.</p>` : ''}</section>`);
  }
  const find = e.name || e.base;
  if (!e.worn && e.place.kind !== 'bag') facts.push(`<section><h4>Find it in game</h4><p class="st-find"><code id="stItemFind">"${esc(find)}"</code> <button class="ghost small" type="button" data-find>Copy</button> <span class="st-fine">for the stash's Highlight Items box</span></p></section>`);
  // A copy is the game's own text; any other read is what the reader made of the tooltip.
  if (d?.text) facts.push(`<section><details class="st-more"><summary>${e.copies ? 'The item\'s full text from the game' : 'The item\'s text as this page read it'}</summary><pre class="st-raw">${esc(d.text)}</pre></details></section>`);
  return `<header class="st-item-bar"><span class="st-item-name r-${esc(e.rarity)}">${esc(e.name || e.base)}</span><button class="st-close" type="button" data-close autofocus>Close</button></header>
    <div class="st-item-top">${art(e.base, 'st-item-art')}<div>${gameTip(e, d)}</div></div>
    <div class="st-item-facts">${facts.join('')}</div>
    ${e.worn ? '' : `<footer>${sold(e.key)}</footer>`}`;
}

// One dialog for the whole section, outside the part of the page that is drawn again on every
// update, so an opened item stays open.
function itemDialog() {
  let d = document.getElementById('stItem');
  if (d) return d;
  d = document.createElement('dialog');
  d.id = 'stItem';
  d.className = 'st-item';
  d.innerHTML = '<div class="st-item-body"></div>';
  document.body.append(d);
  d.addEventListener('click', async (e) => {
    if (e.target === d) { d.close(); return; } // the dimmed page around the panel
    const b = e.target.closest('button');
    if (!b) return;
    if ('close' in b.dataset) d.close();
    else if ('find' in b.dataset) { await navigator.clipboard.writeText(document.getElementById('stItemFind').textContent).catch(() => {}); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1600); }
    else if (b.dataset.sold) { b.disabled = true; b.textContent = 'Removing'; if (await post('/api/stash/remove', { key: b.dataset.sold })) d.close(); else { b.disabled = false; b.textContent = 'Could not remove'; } }
  });
  return d;
}

async function openItem(key) {
  const d = itemDialog();
  const body = d.querySelector('.st-item-body');
  d.dataset.key = key;
  body.innerHTML = itemPanel(key);
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  // The full read arrives a moment later: every line by its kind, and the game's own text.
  const detail = await itemDetail(key);
  if (detail && d.open && d.dataset.key === key) body.innerHTML = itemPanel(key, detail);
}

// The alt gear box (companion/lib/altgear.mjs): the pieces with a reason to be kept for a new
// character, each reason one stat compared only with itself, placed in one stash tab.
const LEVEL_HOW = { 'worked out': ['about', 'Estimated from its modifiers: the exact level it needs is not known.'], base: ['at least', 'Only its base type\'s level is known. The piece itself may need more.'] };
const altReason = (r, of) => (r.purpose === 'guide' ? `<b>${esc(r.text[0].toUpperCase() + r.text.slice(1))}</b>` : altReasonOf(r, of));
const altReasonOf = (r, of) => (r.spare ? `A spare with ${esc(r.label)}: <b>${r.value}${r.unit}</b>, ${r.from > 1 ? `from level ${r.from}` : 'from the start'}` : altReasonSteps(r, of));
const cap = (t) => t[0].toUpperCase() + t.slice(1);
const altReasonSteps = (r, of) => `${r.worn > 1 ? `One of your ${r.worn === 2 ? 'two' : r.worn} best ${of} for ${esc(r.label)}` : `${cap(r.most || 'most')} ${esc(r.label)} of your ${of}`}: <b>${r.about ? 'about ' : ''}${r.value}${r.unit}</b>, ${r.from > 1 ? `from level ${r.from}` : 'from the start'}${r.until ? ` until level ${r.until}` : ''}`;
const altNeeds = (x) => ['str', 'dex', 'int'].filter((k) => x.needs?.[k]).map((k) => `${x.needs[k]} ${{ str: 'Str', dex: 'Dex', int: 'Int' }[k]}`).join(', ');
function altPiece(x, of) {
  const [tag, tip] = x.levelUnsure ? ['at least', `Its level is not known: a unique, or a base that grants a skill, can need more than its base type. Hover it in town and press Ctrl for exact details.`] : LEVEL_HOW[x.levelHow] || ['', ''];
  const needs = altNeeds(x);
  const notes = [
    x.status === 'judge' ? 'A unique: its special effects are not compared, so it is a judgement call' : null,
    needs ? `needs ${needs}${x.needsHow === 'base' ? ' (its base)' : ''}` : null,
    x.warned || null,
    x.covers && x.fits ? 'here so every kind of character has one' : null,
    x.favoured ? `a weapon type you asked to have room first` : null,
    x.roomFirst < 2 && x.fits ? `rarity gear, which you asked to have room first` : null,
    x.fits ? null : 'no room in the tab',
  ].filter(Boolean);
  return `<li class="st-step ${x.fits ? '' : 'waits'} ${x.mayBeGone ? 'stale' : ''}">
    <span class="st-lv" ${tip ? `title="${esc(tip)}"` : ''}><i>${esc(tag || 'level')}</i><b>${x.level > 1 ? x.level : 'any'}</b></span>
    ${art(x.baseName || x.base)}
    <div class="st-cand-body">
      <div class="st-name r-${esc(x.rarity)}">${opener(x.key, `${esc(x.name || x.base)}${x.name ? ` <span class="st-base">${esc(x.base)}</span>` : ''}`)}</div>
      <ul class="st-reasons">${x.reasons.map((r) => `<li>${altReason(r, of)}</li>`).join('')}</ul>
      <div class="st-meta">${placeTag(x.place)}${rarityTag(x.rarityFound)}${notes.map((n) => `<span>${esc(n)}</span>`).join('')}</div>
    </div>
  </li>`;
}
// The tab as it would be laid out: each piece in the cell the arrangement gives it.
function altMap(a) {
  if (!a.box.length) return '';
  const tiles = a.box.map((x) => `<button class="st-tile r-${esc(x.rarity)}" type="button" data-item="${esc(x.key)}" style="${tileAt(x.to)}" title="${esc(`${x.title}: ${x.level > 1 ? `level ${x.level}` : 'any level'}`)}">${art(x.baseName || x.base)}<i>${x.level > 1 ? x.level : ''}</i></button>`).join('');
  return `<figure class="st-alt-map">${grid(12, 12, tiles, `The alt gear tab, ${a.counts.cells} of ${a.counts.tabCells} squares used`)}
    <figcaption>How ${a.tab ? altTab(a) : 'the tab'} would be laid out. The number is the level a piece needs. Click a piece to see why it is here.</figcaption></figure>`;
}

// The rarity gear together, lowest level first: what a new character can put on as it levels, and
// what the player roams in themselves. Each piece opens like any other.
function rarityGear(a) {
  if (!a.rarity?.length) return '';
  const row = (r) => `<li>${opener(r.key, `<span class="r-${esc(r.itemRarity)}">${esc(r.title)}</span>`)}<b>${r.value}%</b><span>${esc(r.class.toLowerCase())}, ${r.level > 1 ? `level ${r.level}` : 'any level'}${r.fits ? '' : ', no room in the tab'}</span></li>`;
  return `<div class="st-rarity-gear"><p class="label">Rarity gear</p>
    <p class="st-fine">${a.rarity.length} piece${a.rarity.length === 1 ? '' : 's'} with increased Rarity of Items found${a.first?.includes('rarity') ? `, kept and given room in the tab before anything else` : ''}.</p>
    <ul>${a.rarity.map(row).join('')}</ul></div>`;
}

function altBox(s, state) {
  const a = s.alt;
  if (!a) return '';
  const c = a.counts;
  const me = (state.characters || []).find((x) => x.current);
  const others = (state.characters || []).filter((x) => !x.current);
  const here = others.filter((x) => me && x.league === me.league);
  const away = others.filter((x) => !me || x.league !== me.league);
  const canWear = (level) => a.box.filter((x) => x.level <= level).length;
  const lead = !c.inBox ? `Nothing in your stash is worth handing down to a new character yet.`
    : `${c.inBox} piece${c.inBox === 1 ? ' is' : 's are'} worth keeping for a new character and fit${c.inBox === 1 ? 's' : ''} in ${a.tab ? `${altTab(a)}, your alt gear tab` : 'one stash tab'} (${c.cells} of ${c.tabCells} squares).${c.waiting ? ` ${c.waiting} more ${c.waiting === 1 ? 'has' : 'have'} no room.` : ''}`;
  // The reasons were built from one version of the game's data: say so when the game has moved on.
  const built = a.version?.game || null;
  const playing = state.character?.gameVersion || null;
  const stale = built && playing && !String(playing).startsWith(built);
  const cards = a.classes.map((k) => {
    const of = esc(k.label.toLowerCase());
    const wanted = k.pieces.filter((x) => x.status === 'wanted' || x.status === 'judge');
    const rest = k.pieces.filter((x) => x.status === 'mix' || x.status === 'outclassed');
    const inBox = wanted.filter((x) => x.fits).length;
    return `<article class="st-slot st-alt-class">
      <span class="corner tl"></span><span class="corner tr"></span>
      <header><h3>${esc(k.label)}</h3><span class="st-action">${inBox ? `${inBox} in the box` : wanted.length ? 'no room' : 'none to keep'}</span></header>
      ${wanted.length ? `<ol class="st-steps">${wanted.map((x) => altPiece(x, of)).join('')}</ol>` : ''}
      ${rest.length ? `<details class="st-more"><summary>${rest.length} with no reason to keep</summary><ul class="st-mods">${rest.map((x) => `<li><b class="r-${esc(x.rarity)}">${esc(x.title)}</b>, ${x.level > 1 ? `level ${x.level}` : 'any level'}. ${esc(x.why)}. It has: ${esc(x.mods.join('; ') || 'no lines')}.</li>`).join('')}</ul></details>` : ''}
    </article>`;
  }).join('');
  return `<div class="st-alt"><p class="label">Alt gear tab: best in class for the level</p>
    <p class="st-unknown-lead">${esc(lead)}</p>
    ${stale ? `<p class="st-fine st-warn">These choices use game data for version ${esc(built)}. The game is now ${esc(playing)}, so they have not been checked for it.</p>` : ''}
    ${here.map((x) => `<p class="st-fine"><b>${esc(x.name)}</b> (${esc(x.class)}, level ${x.level}) can wear ${canWear(x.level)} of these now.</p>`).join('')}
    ${away.map((x) => `<p class="st-fine"><b>${esc(x.name)}</b> (${esc(x.class)}, level ${x.level}) is in another league (${esc(x.league)}), which has its own stash.</p>`).join('')}
    ${rarityGear(a)}
    ${altMap(a)}
    <details class="st-more st-alt-all"><summary>Every piece, by kind</summary><div class="st-picks st-alt-classes">${cards}</div></details>
    ${a.left.length ? `<details class="st-more"><summary>${a.left.length} piece${a.left.length === 1 ? '' : 's'} left out of the comparison</summary><ul class="st-mods">${a.left.map((x) => `<li><b class="r-${esc(x.rarity)}">${esc(x.title)}</b>: ${esc(x.why)}.</li>`).join('')}</ul></details>` : ''}
    <details class="st-more"><summary>How these are chosen</summary>
      <p>There is no score. No source says how much life a point of resistance is worth, so a piece is never given one number made of different stats.</p>
      <p>A piece is kept for one stat compared with itself: the most movement speed of your boots, the most cold resistance of your rings. Going up the levels, a piece is kept when it has at least a tenth more of that stat than the best piece wearable sooner. The tenth is this page's own choice. Rings keep the best two, because you wear two.</p>
      <p>A weapon is kept for its damage, never for the life on it. Attributes count only on rings, amulets and belts, which are what you swap to meet a requirement.</p>
      <p>"No reason to keep" means one of two things. Outclassed: another piece of its kind, wearable no later and needing no more Strength, Dexterity or Intelligence, has at least as much of everything. Or a mix: not the best at any one thing, and not beaten on everything. A unique is never called outclassed, because its special effects are not compared.</p>
      <p>The tab is for characters of every class, the ones you have and any made later. So room goes first to the uniques a levelling guide ranks as the best to level with${a.special ? ` (Maxroll's "${esc(a.special.title)}", updated ${esc(a.special.updated || '')}, written for game version ${esc(a.special.gameVersion || '')})` : ''}, then one piece for every kind of gear (each weapon type, and each piece of armour for each attribute it is built for), then everything else.</p>
      <p>The tab is 12 by 12 squares and the pieces are placed in it as shapes, so "fits" means a real arrangement exists. When there is not room for all, who gets in first follows the order Maxroll's levelling guide (version 0.5.5, by ZiggyD) gives for what matters while levelling: ${esc(a.groups.slice(0, 6).join(', '))}; then ${esc(a.groups[6])}. Inside a group, the pieces that serve the most levels come first, counted up to level ${a.roadEnd}.${a.weaponsFirst?.length ? ` Among weapons, ${esc(a.weaponsFirst.join(', ').toLowerCase())} come first: your choice.` : ''}</p>
      <p>"About" means estimated: a level or number calculated from the piece's base type and modifiers the way Path of Building does, without quality or runes. On 3 December 2026 the level matched the game for 31 of your 33 fully known rare and magic pieces, and the numbers matched for 4 of 5 weapons and 15 of 19 armour pieces. "At least" means only the base type's level is known.</p>
      <p>A piece is compared by the modifiers this page knows. Sometimes one is missing: hover the piece in town and press Ctrl for exact details.</p>
      <p>${built ? `Built from Path of Building ${esc(a.version.pathOfBuilding || '')}'s data for game version ${esc(built)}. ` : ''}This page moves nothing in the game.</p>
    </details></div>`;
}

function searches(s) {
  const q = s.search;
  if (!q) return '';
  if (!q.strings.length) return `<div class="st-search"><p class="label">Highlight search</p><p class="st-fine">${esc(q.why || `No search string fits your gear right now.`)}</p></div>`;
  return `<div class="st-search"><p class="label">Find upgrades: paste into the stash's Highlight Items box</p>
    <ol>${q.strings.map((x, i) => `<li><code id="stq${i}">${esc(x.text)}</code><button class="ghost small" type="button" data-copy="${i}">Copy</button><p>${esc(x.description)}${x.tried ? '' : ' A string of this form has not been tried in the game yet.'}</p></li>`).join('')}</ol>
    <p class="st-fine">Built from the guide's vendor search. The game dims every item that does not match.</p></div>`;
}

let showAll = false;
function kept(s) {
  const list = s.entries;
  if (!list.length) return '';
  const shown = showAll ? list : list.slice(0, 12);
  return `<div class="st-kept"><p class="label">All items (${s.counts.total}), newest first</p>
    <ul>${shown.map((e) => `<li class="${e.mayBeGone || e.place.kind === 'sold' || e.place.kind === 'gone' ? 'stale' : ''}">${word(e.glance)}<span class="st-kname r-${esc(e.rarity)}">${opener(e.key, `${esc(e.name || e.base)}${e.stackSize ? ` &times;${e.stackSize.have}` : ''}`)}${e.count > 1 ? ` <b class="st-count">${e.stackSize ? `in ${e.count} stacks` : `${e.count} of these`}</b>` : ''}${rarityTag(e.rarityFound)}</span><span class="st-reason">${esc(reason(e))}</span><span class="st-where">${e.worn ? '' : placeTag(e.place)}<span class="st-src">${e.worn ? '' : esc(placeHow(e.place))}${e.mayBeGone ? ' &middot; <b>may have moved</b>' : ''}</span></span></li>`).join('')}</ul>
    ${list.length > 12 ? `<button class="link" type="button" data-all>${showAll ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}</div>`;
}

function stackables(s) {
  if (!s.stackables.length && !s.gold) return '';
  const byTab = new Map();
  for (const x of s.stackables) byTab.set(x.tab, [...(byTab.get(x.tab) || []), x]);
  return `<details class="st-more st-stacks"><summary>Stacks and gold (estimates from screenshots)</summary>
    ${s.gold ? `<p>Gold: <b>${s.gold.amount.toLocaleString('en-US')}</b>${s.gold.pictureAt ? `, seen ${esc(age(s.gold.pictureAt))}` : ''}.</p>` : ''}
    ${[...byTab].map(([tab, xs]) => `<p class="st-fine">Tab ${tab}${xs[0].pictureAt ? `, seen ${esc(age(xs[0].pictureAt))}` : ''}:</p><ul>${xs.map((x) => `<li><b>${x.count}</b> ${esc(x.name)}</li>`).join('')}</ul>`).join('')}
    <p class="st-fine">These names and numbers are estimates. Copy an item with Ctrl+C for its exact text.</p></details>`;
}

let last = null;
// ---- finding things: the search across every tab, and the report of one type -------------------
// One bar above the tabs. What the player types is looked for in every item the page holds (stashfind.js);
// a type shows every item of that type from every tab. The found items are listed, each a button,
// with where it lies; in the tabs below the found ones stay lit and the rest dim. The bar is drawn
// once and kept, outside the part of the section that is drawn again on every update, so what the player
// typed, the type the player chose and the place of the cursor all stay as the stash changes under them.
// Nothing typed is sent anywhere or kept.
const finder = { q: '', type: null, order: 'level', at: -1, drawn: '', tabBefore: null, shown: null };
const finding = () => !!(finder.q.trim() || finder.type);
let found = { terms: [], found: [] };
let items = [];
const ICON_FIND = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';
const ICON_DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const ICON_GO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

const finderBar = () => `<div class="st-finder" id="stFinder" role="search">
    <label class="st-find-box">${ICON_FIND}<input id="stFind" type="search" placeholder="Search your stash" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="Search your stash" aria-controls="stFound"><kbd class="st-key" aria-hidden="true">/</kbd><button type="button" class="st-find-clear" data-find="clear" aria-label="Clear the search" hidden>Clear</button></label>
    <button type="button" class="st-type-btn" data-find="types" aria-haspopup="dialog"><span id="stTypeNow">All types</span>${ICON_DOWN}</button>
  </div>`;

// Where an item lies, in the page's own names for the tabs, and which tab that is.
function placer(s) {
  const areas = s.tabs || [];
  const byId = new Map(areas.map((a) => [a.id, a]));
  return (e) => {
    const p = e.place || {};
    const a = p.kind === 'bag' ? byId.get('bag') : p.kind === 'tab' ? byId.get(`tab ${p.tab}`) : null;
    if (!a) return { areaId: null, at: areas.length, row: 0, col: 0, text: 'Place not known' };
    const placed = !!p.cell && a.items.some((i) => i.key === e.key);
    return { areaId: a.id, at: areas.indexOf(a), row: placed ? p.cell.row : 99, col: placed ? p.cell.col : 99, text: `${areaName(a)}${placed ? ` · row ${p.cell.row + 1}, column ${p.cell.col + 1}` : ''}` };
  };
}

const marked = (text, terms) => split(text, terms).map(([part, hit]) => (hit ? `<mark>${esc(part)}</mark>` : esc(part))).join('');

function foundPanel(s) {
  if (!finding()) return '';
  const terms = found.terms;
  const n = found.found.length;
  const typed = terms.length > 0;
  const head = typed
    ? `${plural(n, 'item matches', 'items match')}${finder.type ? ` in ${esc(finder.type)}` : ''}`
    : `${esc(finder.type)} <span class="st-found-n">${found.found.reduce((sum, f) => sum + f.item.n, 0)}</span>`;
  // A type on its own can be put in order: by level, by name, or by one stat compared with itself.
  const inOrder = !!finder.type;
  const stats = inOrder ? statsOf(found.found) : [];
  if (finder.order.startsWith('stat:') && !stats.some((x) => `stat:${x.key}` === finder.order)) finder.order = 'level';
  const rows = inOrder ? ordered(found.found, finder.order) : found.found;
  const orderBar = !inOrder || n < 2 ? '' : `<div class="st-order" role="group" aria-label="Order">
      <button type="button" class="st-orderbtn ${finder.order === 'level' ? 'on' : ''}" data-order="level">Level</button><button type="button" class="st-orderbtn ${finder.order === 'name' ? 'on' : ''}" data-order="name">Name</button>
      ${stats.length ? `<details class="st-statmenu" id="stOrderStat"><summary class="st-orderbtn ${finder.order.startsWith('stat:') ? 'on' : ''}">${finder.order.startsWith('stat:') ? `By ${esc(stats.find((x) => `stat:${x.key}` === finder.order).label)}` : 'Order by one stat'}${ICON_DOWN}</summary><div class="st-statlist" role="menu">${stats.map((x) => `<button type="button" role="menuitem" class="${finder.order === `stat:${x.key}` ? 'on' : ''}" data-order="stat:${esc(x.key)}">${esc(x.label)}<span>${x.count}</span></button>`).join('')}</div></details>` : ''}</div>`;
  const statKey = finder.order.startsWith('stat:') ? finder.order.slice(5) : null;
  const list = rows.map((f, i) => {
    const it = f.item;
    const e = it.entry;
    // The line shown under an item: the stat the list is ordered by, else the line that made it match.
    const stat = statKey ? it.lines.find((l) => statKeyOf(l) === statKey) : null;
    const shown = [...new Set([stat, ...f.lines].filter(Boolean))].slice(0, 3);
    // Under the name: the base, the type (not said again on every row of one type's report), and what is not known of it.
    // The type and the rarity are said when they are what made it match, so nothing found is left unexplained.
    const sub = [it.name ? it.base : null, finder.type && !f.shows.includes('type') ? null : it.type, f.shows.includes('rarity') ? it.rarity : null].filter(Boolean);
    return `<li class="st-result ${e.mayBeGone ? 'stale' : ''} ${i === finder.at ? 'active' : ''}" style="--i:${Math.min(i, 14)}" data-key="${esc(it.key)}">
      <button type="button" class="st-res-main" data-item="${esc(it.key)}">
        <span class="st-res-pic r-${esc(it.rarity)}">${art(it.base)}${e.stackSize ? `<i>${e.stackSize.have}</i>` : ''}</span>
        <span class="st-res-text"><b class="r-${esc(it.rarity)}">${marked(it.name || it.base, terms)}</b>${sub.length ? `<small>${sub.map((x) => marked(x, terms)).join(' · ')}</small>` : ''}${shown.map((l) => `<span class="st-res-line">${marked(l, terms)}</span>`).join('')}</span>
        ${it.level ? `<span class="st-res-lv">Level ${it.level}</span>` : ''}
      </button>
      ${it.place.areaId ? `<button type="button" class="st-res-where" data-show="${esc(it.key)}" title="Show it in its tab"><span class="dots">${placeParts(it.place.text).map((part, i, all) => `<span class="ic-part">${esc(part)}${i < all.length - 1 ? '<i> ·</i>' : ''}</span>`).join(' ')}</span><b>Show ${ICON_GO}</b></button>` : `<span class="st-res-where none">${esc(placeWords(it.place.text))}</span>`}
    </li>`;
  }).join('');
  // The same search for the game's own Highlight Items box, where the guide's syntax can say it.
  const cls = finder.type && found.found.length && found.found.every((f) => f.item.entry.itemClass === finder.type) ? finder.type : null;
  const game = gameSearch({ terms, cls, type: finder.type }, s.search?.vendor?.operators || null, s.search?.tried || null);
  const inGame = !game ? '' : game.text
    ? `<div class="st-game"><span class="label">In game</span><code id="stFindGame">${esc(game.text)}</code><button class="ghost small" type="button" data-find="copy">Copy</button><p class="st-fine">Paste it into the Highlight Items box of your stash in game: it dims every item whose text does not hold ${terms.length + (cls ? 1 : 0) > 1 ? 'all of these' : 'this'}.${cls ? ` "s: ${esc(cls)}" is how the game's line "Item Class: ${esc(cls)}" ends.` : ''}${game.tried ? '' : ' A string of this form has not been tried in the game yet.'}</p></div>`
    : `<div class="st-game"><span class="label">In game</span><p class="st-fine">${esc(game.why)}</p></div>`;
  const sig = `${finder.type}|${finder.order}`;
  const fresh = finder.drawn !== sig;
  finder.drawn = sig;
  return `<section class="st-found ${fresh ? 'fresh' : ''}" aria-label="Found in your stash">
    <header><h3>${head}</h3>${orderBar}</header>
    ${n ? `<ol class="st-results">${list}</ol>` : `<p class="st-none">Nothing in your stash matches.</p>`}
    ${inGame}
  </section>`;
}

// The tabs under the bar: what was found stays lit, the rest dims; the item the player asked to be shown is ringed.
function lightTabs() {
  const board = document.querySelector('#stRest .st-board');
  if (!board) return;
  const on = finding();
  const keys = new Set(found.found.map((f) => f.item.key));
  board.classList.toggle('finding', on);
  for (const el of board.querySelectorAll('[data-item]')) {
    el.classList.toggle('hit', on && keys.has(el.dataset.item));
    el.classList.toggle('shown', finder.shown === el.dataset.item);
  }
  // A tab's button says how many of the found items lie in it.
  const per = new Map();
  if (on) for (const f of found.found) if (f.item.place.areaId) per.set(f.item.place.areaId, (per.get(f.item.place.areaId) || 0) + 1);
  for (const b of board.querySelectorAll('.st-tabbtn[data-tab]')) {
    b.querySelector('.st-tabhits')?.remove();
    const n = per.get(b.dataset.tab);
    b.classList.toggle('none', on && b.dataset.tab !== 'all' && !n);
    if (n) b.insertAdjacentHTML('beforeend', `<span class="st-tabhits">${n}</span>`);
  }
}

// What was found, drawn again; the bar itself is only brought in line (its text is never replaced).
function drawFound() {
  const s = last?.stash;
  if (!s || !$('stFound')) return;
  found = find(items, { q: finder.q, type: finder.type });
  if (finder.at >= found.found.length) finder.at = found.found.length ? 0 : -1;
  if (!finding()) finder.drawn = '';
  $('stFound').innerHTML = foundPanel(s);
  tidyCard($('stFound')); // a dot left at a line's end in a found item's place is hidden
  $('stTypeNow').textContent = finder.type || 'All types';
  document.querySelector('.st-type-btn').classList.toggle('on', !!finder.type);
  document.querySelector('.st-find-clear').hidden = !finding();
  lightTabs();
}

// A change to what is looked for. The tab the player was looking at is remembered, so clearing puts the page back as it was.
function seek(change) {
  const was = finding();
  Object.assign(finder, change, { at: -1 });
  if (!was && finding()) finder.tabBefore = tabShown;
  if (was && !finding()) {
    finder.shown = null;
    if (finder.tabBefore !== null && finder.tabBefore !== tabShown) { tabShown = finder.tabBefore; finder.tabBefore = null; render(last); return; }
    finder.tabBefore = null;
  }
  drawFound();
}
function clearFinder() {
  const box = $('stFind');
  if (box) box.value = '';
  seek({ q: '', type: null, order: 'level' });
}

// The item in its own tab: that tab is opened, the item is ringed and brought into view.
function showInTab(key) {
  const it = items.find((x) => x.key === key);
  if (!it?.place.areaId) return;
  tabShown = it.place.areaId;
  finder.shown = key;
  render(last);
  const el = [...document.querySelectorAll('#stRest .st-board [data-item]')].find((x) => x.dataset.item === key);
  if (!el) return;
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const strip = document.querySelector('#stRest .st-board');
  const under = (document.getElementById('hud')?.getBoundingClientRect().height || 0) + 2;
  const top = strip ? strip.getBoundingClientRect().top + scrollY - under : null;
  // With the tab's buttons at the top of the screen, is the item on it? Then show the tab from its buttons down.
  if (top !== null && el.getBoundingClientRect().bottom + scrollY - top < innerHeight - 20) scrollTo({ top: Math.max(0, top), behavior });
  else el.scrollIntoView({ block: 'center', behavior });
}

// The list of types: one dialog, a sheet from the bottom of a phone's screen, with only the types
// the player holds something of and how many.
function typesDialog() {
  let d = document.getElementById('stTypes');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'stTypes';
    d.className = 'st-types';
    document.body.append(d);
    d.addEventListener('click', (e) => {
      if (e.target === d) { d.close(); return; }
      const b = e.target.closest('button');
      if (!b) return;
      if ('close' in b.dataset) { d.close(); return; }
      if ('type' in b.dataset) { d.close(); seek({ type: b.dataset.type || null, order: 'level' }); $('stFound')?.scrollIntoView({ block: 'nearest' }); }
    });
  }
  const groups = typesOf(items);
  const total = items.reduce((sum, it) => sum + it.n, 0);
  const adrift = items.filter((it) => !it.place.areaId).reduce((sum, it) => sum + it.n, 0);
  d.innerHTML = `<div class="st-types-body"><div class="st-types-bar"><span class="st-item-name">Show one type</span><button class="ghost small" type="button" data-close>Close</button></div>
    <button type="button" class="st-typebtn all ${finder.type ? '' : 'on'}" data-type="">All types<span>${total}</span></button>
    ${adrift ? `<p class="st-fine">${adrift} of these ${adrift === 1 ? 'has' : 'have'} no known place, so the tabs count ${total - adrift}.</p>` : ''}
    ${groups.map((g) => `<section><h4>${esc(g.group)}</h4><div class="st-typelist">${g.types.map((t) => `<button type="button" class="st-typebtn ${t.type === finder.type ? 'on' : ''}" data-type="${esc(t.type)}">${esc(t.type)}<span>${t.count}</span></button>`).join('')}</div></section>`).join('')}
  </div>`;
  return d;
}

function render(state) {
  last = state;
  const s = state?.stash;
  const body = $('stashBody');
  if (!body) return;
  if (!s) { body.innerHTML = '<p class="empty">Waiting for the companion.</p>'; return; }
  // The bar is made once; only what is under it is drawn again.
  if (!$('stFinder')) body.innerHTML = `${finderBar()}<div id="stFound" aria-live="polite"></div><div id="stRest"></div>`;
  const rest = $('stRest');
  const where = placer(s);
  items = indexItems(s.entries, where).sort((a, b) => a.place.at - b.place.at || a.place.row - b.place.row || a.place.col - b.place.col);
  if (finder.type && !items.some((x) => x.type === finder.type)) finder.type = null;
  const open = [...rest.querySelectorAll('details[open]')].map((d) => d.dataset.k);
  rest.innerHTML = `${tabsPanel(s)}${status(s)}${searches(s)}${altBox(s, state)}${kept(s)}${stackables(s)}`;
  rest.querySelectorAll('details').forEach((d, i) => { d.dataset.k = String(i); if (open.includes(String(i))) d.open = true; });
  drawFound();
}

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  return res?.ok;
}

$('stashBody')?.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.copy !== undefined) {
    await navigator.clipboard.writeText($(`stq${b.dataset.copy}`).textContent).catch(() => {});
    b.textContent = 'Copied';
    setTimeout(() => { b.textContent = 'Copy'; }, 1600);
  } else if ('all' in b.dataset) { showAll = !showAll; render(last); }
  else if (b.dataset.item) openItem(b.dataset.item);
  else if (b.dataset.tab) { tabShown = b.dataset.tab; render(last); }
  else if (b.dataset.show) showInTab(b.dataset.show);
  else if (b.dataset.order) { finder.order = b.dataset.order; drawFound(); }
  else if (b.dataset.find === 'clear') { clearFinder(); $('stFind')?.focus(); }
  else if (b.dataset.find === 'types') typesDialog().showModal();
  else if (b.dataset.find === 'copy') {
    await navigator.clipboard.writeText($('stFindGame').textContent).catch(() => {});
    b.textContent = 'Copied';
    setTimeout(() => { b.textContent = 'Copy'; }, 1600);
  }
});
$('stashBody')?.addEventListener('input', (e) => { if (e.target.id === 'stFind') seek({ q: e.target.value }); });
// In the search box: the arrows walk the found items, Enter opens the one marked (the first, if none is), Escape clears.
$('stashBody')?.addEventListener('keydown', (e) => {
  if (e.target.id !== 'stFind') return;
  const n = found.found.length;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) {
    e.preventDefault();
    finder.at = (finder.at + (e.key === 'ArrowDown' ? 1 : -1) + n + (finder.at < 0 && e.key === 'ArrowUp' ? 1 : 0)) % n;
    const rows = [...document.querySelectorAll('#stFound .st-result')];
    rows.forEach((r, i) => r.classList.toggle('active', i === finder.at));
    rows[finder.at]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && n) {
    e.preventDefault();
    const row = document.querySelectorAll('#stFound .st-result')[Math.max(0, finder.at)];
    if (row) openItem(row.dataset.key);
  } else if (e.key === 'Escape' && finding()) { e.preventDefault(); clearFinder(); }
});
// "/" anywhere on the page puts the cursor in the search box, unless the player is typing somewhere or a panel is open.
addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (document.querySelector('dialog[open]')) return;
  const box = $('stFind');
  if (!box) return;
  e.preventDefault();
  box.focus({ preventScroll: true });
  // The box goes just under the top bar, so the found items have the rest of the screen.
  const under = (document.getElementById('hud')?.getBoundingClientRect().height || 0) + 6;
  scrollTo({ top: Math.max(0, box.getBoundingClientRect().top + scrollY - under), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});

addEventListener('ledger:state', (e) => render(e.detail));
// The Armoury (web/armoury.js) opens the same panel for a piece it names.
addEventListener('ledger:open-item', (e) => openItem(e.detail));
// Ages move on while nothing else changes.
if (!frozen) setInterval(() => { if (last) render(last); }, 30000);
