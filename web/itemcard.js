// The item card: point at any item on the page and its card comes up beside it, with no click.
// One card and one code path for every place an item is drawn or named (a stash tile, a slot of a
// drawn tab, a piece in the alt gear tab, a slot on the Armoury's doll, a name in a list). What it
// says and where it goes are web/itemcardmodel.js; this file shows it and puts it away.
//
// It never gets in the way: it takes no click (the click still opens the full panel), it waits a
// moment before the first one so that sweeping the pointer across a tab does not flicker, it goes
// from neighbour to neighbour without waiting once one is up, and it leaves on a scroll, a press
// or Escape. A finger gets none: there is no hover on touch, and a tap opens the panel as before.
import { byName, picture } from './source.js';
import { foldNow } from './fold.js';
import { CARD_ATTRS, cardModel, cardPlace, hangingDots, levelParts, refOf } from './itemcardmodel.js';

const SELECTOR = CARD_ATTRS.map((a) => `[data-${a}]`).join(',');
const DWELL = 160; // milliseconds the pointer rests on an item before the first card
const LINGER = 500; // within this long of the last card, the next one shows at once
const AWAY = 90; // leaving an item for no item waits this long before the card goes: the gap between two tiles is a few pixels wide
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const WORD = { 'Wear it': 'w-wear', Keep: 'w-keep', Sell: 'w-sell', 'Identify first': 'w-ident', Worn: 'w-worn', 'Use it': 'w-wear', Upgrade: 'w-wear', 'Not worth keeping': 'w-sell' };

// The card for a model (cardModel), as the page draws it: the same in every place.
export function cardHtml(m) {
  return `<div class="ic gt r-${esc(m.rarity || 'Normal')}">
    <div class="gt-head"><div class="n">${esc(m.name)}</div>${m.base ? `<div class="b">${esc(m.base)}</div>` : ''}</div>
    <div class="ic-top">${picture(byName(m.art), '', 'ic-art', 'mark')}<div class="ic-facts">
      ${m.level ? `<div class="ic-level">${levelParts(m.level).map((p, i, all) => `<span class="ic-part">${esc(p)}${i < all.length - 1 ? '<i> ·</i>' : ''}</span>`).join(' ')}</div>` : ''}${m.stack ? `<div class="ic-level">${m.stack} in the stack</div>` : ''}
      ${m.lines.map((l) => `<div class="ic-line">${esc(l)}</div>`).join('')}${m.more ? `<div class="ic-more">and ${m.more} more</div>` : ''}</div></div>
    ${m.word || m.tags.length ? `<div class="ic-say">${m.word ? `<span class="ic-word ${WORD[m.word] || 'w-keep'}">${esc(m.word)}</span>` : ''}${m.tags.map((t) => `<span class="ic-tag">${esc(t)}</span>`).join('')}</div>` : ''}
    ${m.sentence ? `<p class="ic-why">${esc(m.sentence)}</p>` : ''}
    ${m.where || m.note ? `<div class="ic-where">${esc(m.where || '')}${m.note ? `<i${m.calm ? ' class="calm"' : ''}>${esc(m.note)}</i>` : ''}</div>` : ''}</div>`;
}

// Once a card is on the page: a dot left at the end of a line, where the next part wrapped, is hidden
// (it keeps its room, so nothing moves).
export function tidyCard(root) {
  for (const line of root?.querySelectorAll('.ic-level, .dots') || []) {
    const parts = [...line.querySelectorAll('.ic-part')];
    for (const p of parts) { const d = p.querySelector('i'); if (d) d.style.visibility = ''; }
    const hang = new Set(hangingDots(parts.map((p) => p.offsetTop), parts.map((p) => p.querySelector('i')?.offsetTop ?? p.offsetTop)));
    parts.forEach((p, i) => { const dot = p.querySelector('i'); if (dot) dot.style.visibility = hang.has(i) ? 'hidden' : ''; });
  }
}

let state = null;
let el = null;
let anchor = null; // the element the card is for
let shownRef = '';
let timer = null;
let away = null; // the wait before a card goes when the pointer has left its item for no item
let last = 0; // when a card was last on screen
let point = { x: -1, y: -1 };

function ensure() {
  if (el) return el;
  el = Object.assign(document.createElement('div'), { id: 'itemCard' });
  el.setAttribute('role', 'tooltip');
  el.popover = 'manual'; // the top layer: above the item panel and the list of types as well
  document.body.appendChild(el);
  return el;
}

function place(target) {
  const hud = document.getElementById('hud')?.getBoundingClientRect().bottom || 0;
  el.style.maxHeight = '';
  const c = el.getBoundingClientRect();
  // A large thing that stands for an item (a copied item's whole entry) is pointed at by its name plate.
  const box = (target.querySelector?.('.gt-head') || target).getBoundingClientRect();
  const p = cardPlace(box, { w: c.width, h: c.height }, { w: innerWidth, h: innerHeight, top: Math.max(0, hud) }, foldNow());
  el.style.left = `${p.x}px`;
  el.style.top = `${p.y}px`;
  el.style.maxHeight = p.maxH ? `${p.maxH}px` : '';
}

function show(target) {
  clearTimeout(timer);
  clearTimeout(away);
  const ref = refOf(target.dataset);
  const m = ref && cardModel(state, ref);
  if (!m) { hide(); return; }
  ensure().innerHTML = cardHtml(m);
  try { el.hidePopover(); } catch { /* it was not open */ }
  el.showPopover();
  tidyCard(el);
  place(target);
  anchor = target;
  shownRef = JSON.stringify(ref);
  last = performance.now();
}

function hide() {
  clearTimeout(timer);
  clearTimeout(away);
  timer = null;
  if (el && anchor) { try { el.hidePopover(); } catch { /* already closed */ } last = performance.now(); }
  anchor = null;
  shownRef = '';
}

// The item under a pointer or holding the focus: the nearest element the page marked with one.
// The item panel carries its item's key too, and is not an item to point at.
const itemAt = (node) => { const t = node?.closest?.(SELECTOR); return t && t.tagName !== 'DIALOG' ? t : null; };

document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return; // touch has no hover: a tap opens the panel as before
  const t = itemAt(e.target);
  clearTimeout(away);
  if (!t) { clearTimeout(timer); if (anchor) away = setTimeout(hide, AWAY); return; }
  if (t === anchor) return;
  clearTimeout(timer);
  const wait = anchor || performance.now() - last < LINGER ? 0 : DWELL;
  timer = setTimeout(() => show(t), wait);
});
document.addEventListener('pointermove', (e) => { point = { x: e.clientX, y: e.clientY }; }, { passive: true });
document.documentElement.addEventListener('pointerleave', hide);
// The keyboard: the item that holds the focus shows its card.
document.addEventListener('focusin', (e) => { const t = itemAt(e.target); if (t && e.target.matches(':focus-visible')) show(t); });
document.addEventListener('focusout', (e) => { if (anchor && itemAt(e.target) === anchor) hide(); });
// Out of the way at once: a press, a scroll, Escape.
document.addEventListener('pointerdown', hide, true);
addEventListener('scroll', hide, { capture: true, passive: true });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
// The page draws its sections again on every new state: the card stays on the item it is for.
addEventListener('ledger:state', (e) => {
  state = e.detail;
  if (!anchor) return;
  requestAnimationFrame(() => {
    if (!anchor) return;
    const again = anchor.isConnected ? anchor : itemAt(document.elementFromPoint(point.x, point.y));
    if (again && JSON.stringify(refOf(again.dataset)) === shownRef) show(again); else hide();
  });
});
