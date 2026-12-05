// Exile's Ledger: the live character beside the build guide, drawn with the game's own art.
// The page holds no data of its own. Everything comes from the companion server and is redrawn
// whenever the server sends a change. It works for any character on the account: the painting,
// sigil, tree and tooltips all follow whichever class and items the character has.
import { address, byName, picture } from './source.js';
import { besideFold, foldNow, keepView } from './fold.js';
import { cardHtml, tidyCard } from './itemcard.js';
import { cardModel, entryAtSquare, lookedAt, turnedToRead } from './itemcardmodel.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Times are shown in the browser's own time zone.
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const zoneName = () => new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName').value;
const time = (iso) => clock.format(new Date(iso));
const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
const dayTime = (iso) => `${time(iso)} ${zoneName()} on ${dayName.format(new Date(iso))}`;
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const frozen = new URLSearchParams(location.search).has('frozen');
// ?frozen shows the page as it is at one moment, with no live updates (for a screenshot).
const nb = (s) => esc(s).replace(/ (I{1,3}|IV|V)(?![A-Za-z])/g, '&nbsp;$1');

const plainSpaces = (text) => (text ? String(text).replace(/[\u00a0\u2000-\u200b\u202f\u3000]/g, ' ') : text);

function ago(iso) {
  // A time the page was not given is never worded as a number.
  if (!iso || Number.isNaN(Date.parse(iso))) return 'some time ago';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 50) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

let state = null;
let guide = null;
let tree = null;
let icons = null;
let shownBracket = null;
const AREAS = { gems: 'Gems', gear: 'Gear', passives: 'Passives', ascendancy: 'Ascendancy', flasks: 'Flasks', milestone: 'Ahead' };
let lastLevelSeen = null;
const art = (item) => item.art || item.icon || '';
// A picture that cannot be found leaves its frame empty rather than showing the browser's
// broken-image mark (source.js).
const img = (src, fallback, cls = '') => picture(src, fallback, cls);

// Our own small vector marks, drawn in the page's gold, for things the game has no picture for.
const ICONS = {
  gear: '<path d="M12 3c-3.6 0-6.5 1.4-7.6 2.3l1 9.2c.2 2 3.2 4.6 6.6 6.5 3.4-1.9 6.4-4.5 6.6-6.5l1-9.2C18.5 4.4 15.6 3 12 3z"/><path d="M12 6.5v11M8 8.5l1 7M16 8.5l-1 7" opacity=".55"/>',
  gems: '<path d="M7 4h10l4 5-9 11L3 9z"/><path d="M3 9h18M9.5 4 8 9l4 11 4-11-1.5-5" opacity=".55"/>',
  passives: '<circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="8.6" opacity=".55"/><path d="M12 3.4v4.4M12 16.2v4.4M3.4 12h4.4M16.2 12h4.4" opacity=".8"/>',
  flasks: '<path d="M9.5 3h5M10.2 3v5.2L5.6 16.6A2.6 2.6 0 0 0 7.9 20.5h8.2a2.6 2.6 0 0 0 2.3-3.9L13.8 8.2V3"/><path d="M7.4 14h9.2" opacity=".55"/>',
  milestone: '<path d="M6 21V3.5M6 4.5h11.5l-2.6 4 2.6 4H6"/>',
  area: '<path d="M12 2.8 20.5 12 12 21.2 3.5 12z"/><path d="M12 7.5 16.4 12 12 16.5 7.6 12z" opacity=".6"/>',
  town: '<path d="M4 20.5V10l8-6.5 8 6.5v10.5z"/><path d="M9.5 20.5v-5.5h5v5.5" opacity=".6"/>',
  level: '<path d="M12 3.5 19 11h-4.2v9.5H9.2V11H5z"/>',
  death: '<path d="M12 3.2c-4.6 0-7.6 3-7.6 7.1 0 2.6 1.3 4.2 2.8 5.2v3.6h9.6v-3.6c1.5-1 2.8-2.6 2.8-5.2 0-4.1-3-7.1-7.6-7.1z"/><circle cx="9.2" cy="11" r="1.7"/><circle cx="14.8" cy="11" r="1.7"/><path d="M10.5 19v-2.4M13.5 19v-2.4" opacity=".7"/>',
  reward: '<path d="M12 3.2 14.6 8.6l5.9.8-4.3 4.1 1 5.9L12 16.6l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>',
  link: '<path d="M14 4h6v6M20 4l-8.5 8.5M18 13.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5.5"/>',
  check: '<path d="M5 12.5 10 17.5 19 6.5"/>',
};
const icon = (k, cls = '') => `<svg class="ico-svg ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ICONS.area}</svg>`;

// ---- embers: our own slow drift of sparks behind everything --------------------------------
function embers() {
  const c = $('embers');
  const g = c.getContext('2d');
  let w = 0; let h = 0;
  const size = () => { const r = Math.min(2, devicePixelRatio || 1); w = c.width = innerWidth * r; h = c.height = innerHeight * r; };
  const spawn = (anywhere) => ({ x: Math.random() * w, y: anywhere ? Math.random() * h : h + 10, r: (0.6 + Math.random() * 1.8) * (devicePixelRatio || 1), vy: 0.12 + Math.random() * 0.5, vx: (Math.random() - 0.5) * 0.25, life: 0.3 + Math.random() * 0.7, hue: 28 + Math.random() * 18, phase: Math.random() * 6.28 });
  size();
  addEventListener('resize', size);
  const sparks = Array.from({ length: 70 }, () => spawn(true));
  let last = 0;
  const tick = (t) => {
    requestAnimationFrame(tick);
    if (document.hidden || t - last < 33) return;
    last = t;
    paint(t);
  };
  const paint = (t) => {
    g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    for (const s of sparks) {
      s.y -= s.vy * 2; s.x += s.vx * 2 + Math.sin(t / 1400 + s.phase) * 0.3;
      if (s.y < -10) Object.assign(s, spawn(false));
      const a = s.life * (0.35 + 0.3 * Math.sin(t / 700 + s.phase)) * Math.min(1, s.y / (h * 0.5));
      const glow = g.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 5);
      glow.addColorStop(0, `hsla(${s.hue}, 95%, 70%, ${a})`);
      glow.addColorStop(1, 'hsla(20, 90%, 50%, 0)');
      g.fillStyle = glow;
      g.beginPath(); g.arc(s.x, s.y, s.r * 5, 0, 6.283); g.fill();
    }
  };
  if (!calm && !frozen) requestAnimationFrame(tick);
  else paint(0);
}

// ---- the game's tooltip ----------------------------------------------------------------------
function tooltip({ rarity, name, base, sections }) {
  const body = sections.filter((s) => s && s.length).map((s) => s.join('')).join('<div class="sep"></div>');
  return `<div class="gt r-${esc(rarity)}"><div class="gt-head"><div class="n">${esc(name)}</div>${base ? `<div class="b">${esc(base)}</div>` : ''}</div><div class="gt-body">${body}</div></div>`;
}

// ---- top bar ----------------------------------------------------------------------------------
function drawHud() {
  const c = state.character;
  const l = state.live;
  $('hudName').textContent = c ? c.name : "Exile's Ledger";
  $('hudSub').textContent = c ? `Level ${c.level} ${c.ascendancy || c.class} · ${c.league}` : '';
  const sigil = $('hudSigil');
  if (c) { sigil.src = `/art/site/class-icon-${slug(c.class)}.webp`; sigil.hidden = false; sigil.onerror = () => { sigil.hidden = true; }; }
  document.title = c ? `${c.name} · level ${c.level}` : "Exile's Ledger";
  let where = 'The game is closed';
  if (l.gameRunning) {
    where = l.inWorld === false ? 'At the sign-in or character screen' : l.area ? `In <b>${esc(l.area)}</b>${l.act ? ` · Act ${l.act}` : ''}${l.areaLevel && !l.town ? ` · area level ${l.areaLevel}` : ''}` : 'In game';
    if (l.afk && l.inWorld !== false) where += ' · away';
  }
  // A test copy of the companion says so, quietly in the bar and once in full above the page.
  const test = state.testMode?.on;
  $('testPill').hidden = !test;
  $('testBanner').hidden = !test;
  $('hudLive').hidden = !where;
  if (test) { $('testPill').title = state.testMode.note; $('testBanner').textContent = state.testMode.note; }
  $('hudLive').innerHTML = `<span class="gem-dot ${l.gameRunning ? 'on' : ''}"></span><span>${where}</span>`;
  const s = state.sync.character;
  const note = $('syncNote');
  // The time of day stays in one piece: where the note folds to two lines it folds before it, not inside it.
  const clockOf = (at) => `(${time(at)} ${zoneName()})`.replaceAll(' ', '\u00a0');
  note.classList.toggle('bad', s.status === 'error');
  // Signed out is a state, not a crash: one short line, with the whole message on hover.
  const signedOut = s.status === 'error' && (s.signedOut || /signing in again/i.test(s.error || ''));
  // The character syncs by itself during play; the bar only says how fresh it is.
  note.title = s.status === 'error' ? s.error : '';
  note.textContent = s.status === 'syncing' ? 'Syncing…' : signedOut ? `Last synced ${s.at ? `${ago(s.at)} ${clockOf(s.at)}` : 'never'}. Path of Building is signed out` : s.status === 'error' ? `Sync failed: ${s.error}` : s.at ? `Synced ${ago(s.at)} ${clockOf(s.at)}` : 'Not synced yet';
  const list = state.characters || [];
  $('switcher').hidden = list.length < 2;
  $('switchList').innerHTML = list.map((ch) => `<li><button type="button" role="option" aria-selected="${ch.name === c?.name}" data-char="${esc(ch.name)}">${img(`/art/site/class-icon-${slug(String(ch.class).replace(/\d+$/, ''))}.webp`)}<span>${esc(ch.name)}<small>Level ${ch.level} · ${esc(ch.league)}</small></span></button></li>`).join('');
}

// ---- the stage ------------------------------------------------------------------------------------
function drawStage() {
  const c = state.character;
  const a = state.advice;
  if (!c) {
    const s = state.sync.character;
    $('nextBody').innerHTML = `<p class="empty">${s.status === 'error' ? esc(s.error) : `Loading your character. This takes about a minute after the game starts.`}</p>`;
    return;
  }
  $('stageName').textContent = c.name;
  $('stageEyebrow').textContent = `${c.ascendancy ? `${c.ascendancy} · ` : ''}${c.class} · ${c.league} league`;
  // Five numbers to take in at a glance, each with a two-word label.
  const t = a.totals;
  const chip = (v, label) => `<div class="chip-stat"><b>${v}</b><span>${label}</span></div>`;
  $('stageStats').innerHTML = [chip(c.level, 'level'), chip(c.passives.allocated.length, 'passives taken'), chip(`+${t.life}`, 'life from gear and quests'), chip(`${t.movementSpeed}%`, 'movement speed'), c.gameVersion ? chip(esc(c.gameVersion), 'game version') : ''].join('');
  const portrait = $('portrait');
  const want = `url(/art/tree/class-${slug(c.ascendancy || c.class)}.webp)`;
  if (portrait.dataset.art !== want) { portrait.dataset.art = want; portrait.style.backgroundImage = `${want}, url(/art/tree/class-${slug(c.class)}.webp)`; }
  const [first, ...rest] = a.steps;
  $('nextCard').classList.toggle('pulse', !!first);
  const next = 'Do this next';
  $('nextLabel').textContent = a.bracket ? `${next} · guide: ${a.bracket.title}` : next;
  if (!first) {
    $('nextBody').innerHTML = `<h2>${a.bracket ? `Your character matches the guide for this level` : 'Nothing needs fixing right now'}</h2>${a.bracket ? '' : `<p class="detail">No guide is set for a ${esc(c.class)} yet, so only general checks run.</p>`}`;
  } else {
    $('nextBody').innerHTML = `<h2>${nb(first.title)}</h2><p class="detail"><span class="src ${first.source === 'Guide' ? 'guide' : ''}">${first.source === 'Guide' ? 'From the guide' : `Your character`}</span>${esc(first.detail)}</p>`;
  }
  // Each step is a small framed plate with the picture of what it is about; it opens to say why.
  $('steps').innerHTML = rest.map((s, i) => `<li class="step a-${esc(s.area)}"><details><summary>${medal(stepArt(s))}<span class="step-n">${i + 2}</span><span class="step-copy"><span class="step-t">${nb(s.title)}</span><span class="tags"><span class="tag">${esc(AREAS[s.area] || s.area)}</span><span class="tag ${s.source === 'Guide' ? 'guide' : 'check'}">${s.source === 'Guide' ? 'From the guide' : `Your character`}</span>${s.tag ? `<span class="tag">${esc(s.tag)}</span>` : ''}</span></span></summary><p>${esc(s.detail)}</p></details></li>`).join('');
}

// ---- pictures for steps, milestones, events and patch lines -------------------------------------
// Every name the page has a picture for: the character's skills, supports and gear, the guide's
// gems and items in every bracket, and the passive tree's notables and keystones.
let artIndex = null;
function knownArt() {
  if (artIndex) return artIndex;
  const idx = new Map();
  const put = (name, v) => { if (name && name.length > 3 && !idx.has(name)) idx.set(name, v); };
  const c = state.character;
  for (const s of c?.skills || []) { put(s.name, { src: art(s), fb: s.icon }); for (const x of s.supports) put(x.name, { src: art(x), fb: x.icon }); }
  for (const i of c?.equipment || []) if (i.name) put(i.name, { src: art(i), fb: i.icon, item: true });
  for (const b of guide?.build?.brackets || []) {
    for (const g of b.skills.gems) { put(g.skill, { src: byName(g.skill) }); for (const s of g.supports) put(s, { src: byName(s) }); }
    for (const i of Object.values(b.equipment.slots || {})) put(i.name, { src: byName(i.name), item: true });
  }
  // The main tree before the ascendancies, so a name both use shows the main tree's icon.
  if (tree) for (const asc of [false, true]) for (const [id, n] of Object.entries(tree.nodes)) if ((n[2] === 'notable' || n[2] === 'keystone') && !!n[5] === asc) put(n[3], { node: Number(id) });
  return (artIndex = idx);
}

// The picture of the first name a line of text mentions, or the last one when `last` is set (a
// milestone such as "Swap Frost Bomb for Oil Grenade" is about what it leads to).
function artIn(text, last = false) {
  let best = null;
  for (const [name, v] of knownArt()) {
    let at = last ? text.lastIndexOf(name) : text.indexOf(name);
    while (at >= 0 && (/[A-Za-z]/.test(text[at - 1] || '') || /[A-Za-z]/.test(text[at + name.length] || ''))) at = last ? text.lastIndexOf(name, at - 1) : text.indexOf(name, at + 1);
    if (at < 0) continue;
    if (!best || (last ? at + name.length > best.end : at < best.at) || (at === best.at && name.length > best.len)) best = { at, end: at + name.length, len: name.length, v };
  }
  return best?.v || null;
}

function stepArt(s) {
  const c = state.character;
  const worn = s.slot && c?.equipment.find((e) => e.slot === s.slot);
  if (worn) return { src: art(worn), fb: worn.icon, item: true };
  if (s.area === 'milestone') {
    const m = guide?.notes?.milestones?.find((x) => s.title.endsWith(x.title));
    if (m?.art) return knownArt().get(m.art) || { src: byName(m.art), item: true };
  }
  const named = artIn(s.title, s.area === 'milestone');
  if (named) return named;
  if (/jewel socket/i.test(s.title)) return { src: '/art/tree/frame-jewel.png', item: true, plain: true };
  if (s.area === 'ascendancy' && c) return { src: `/art/site/class-icon-${slug(c.class)}.webp`, item: true };
  return { icon: s.area };
}

// A round medallion in the tree's own notable frame, holding a picture, a node icon or our mark.
function medal(v, cls = '') {
  let pic = '';
  if (v?.node != null && tree?.nodes[v.node]) pic = `<span class="pic sprite" style="${spriteStyle(tree.nodes[v.node][6], 46)}"></span>`;
  // Our mark waits under the picture and shows only if the picture cannot be loaded.
  else if (v?.src) pic = `<span class="pic ${v.item ? 'item' : ''} ${v.plain ? 'plain' : ''}"><span class="under">${icon(v.item ? 'gear' : 'gems')}</span>${img(v.src, v.fb)}</span>`;
  else pic = `<span class="pic mark">${icon(v?.icon)}</span>`;
  return `<span class="medal-s ${cls}">${pic}<span class="ring"></span></span>`;
}

// ---- skills -------------------------------------------------------------------------------------------
const family = (n) => n.replace(/ (I|II|III|IV|V)$/, '');
const gemRow = (cls, s, text, ghost) => `<li class="${cls}"><span class="gem">${s?.art || s?.icon ? img(art(s), s.icon) : ghost ? img(byName(ghost), '', 'ghosted') : ''}</span>${nb(text)}</li>`;

function drawSkills() {
  const c = state.character;
  if (!c) { $('skills').innerHTML = '<p class="empty">No skills to show yet.</p>'; return; }
  const bracket = guide && state.advice.bracket ? guide.build.brackets.find((b) => b.id === state.advice.bracket.id) : null;
  $('beltNote').textContent = bracket ? `Beside the guide's ${bracket.title} setup` : '';
  const mine = new Map(c.skills.map((s) => [s.name, s]));
  const cards = [];
  for (const g of bracket ? bracket.skills.gems : []) {
    const have = mine.get(g.skill);
    const rule = guide.notes.skills[g.skill] || {};
    if (!have) {
      const early = rule.fromLevel && c.level < rule.fromLevel;
      const when = early ? `from level ${rule.fromLevel}` : rule.optional ? (rule.label || 'Optional').toLowerCase() : 'not added yet';
      // What the guide says the skill is: a tag for an optional one, with what it is for.
      const mark = !early && rule.optional ? `<span class="tag">${esc(rule.label || 'Optional')}</span>` : when;
      const clip = (state.clips || []).includes(g.skill) ? `/art/skills/${slug(g.skill)}.webm` : '';
      const tip = [`Not on your character yet: ${when}`, `The guide's ${bracket.title} setup has it${g.supports.length ? ` with ${g.supports.join(', ')}` : ''}`];
      cards.push(`<div class="skill missing ${clip ? 'has-clip' : ''}" tabindex="0" data-clip="${esc(clip)}" data-tip-title="${esc(g.skill)}" data-tip="${esc(tip.join('\n'))}"><div class="medal"><div class="pic">${img(byName(g.skill), '', 'ghosted')}</div><div class="ring"></div></div><div><div class="skill-name">${esc(g.skill)}</div><div class="skill-meta">${mark}</div></div><ul class="supports">${g.supports.map((s) => gemRow('want', null, s, s)).join('')}</ul></div>`);
      continue;
    }
    const names = have.supports.map((s) => s.name);
    const rows = have.supports.map((s) => {
      const wanted = g.supports.includes(s.name);
      const lower = !wanted && g.supports.some((w) => family(w) === family(s.name));
      return gemRow(wanted ? '' : lower ? 'want' : 'extra', s, `${s.name}${lower ? ' (upgrade)' : ''}`);
    });
    const missing = g.supports.filter((w) => !names.some((h) => family(h) === family(w)));
    for (const w of missing) rows.push(rule.doNotInvest ? gemRow('open', null, `${w}: optional, the guide says not to invest here`, w) : gemRow('want', null, w, w));
    for (let i = 0; i < have.sockets - have.supports.length - missing.length; i++) rows.push(gemRow('open', null, 'empty socket'));
    cards.push(skillCard(have, rows, ''));
  }
  const wanted = new Set(bracket ? bracket.skills.gems.map((g) => g.skill) : []);
  for (const s of c.skills) {
    if (wanted.has(s.name)) continue;
    const granted = s.group === 'AscendancySkills';
    const rows = s.supports.map((x) => gemRow(bracket ? 'extra' : '', x, x.name));
    for (let i = 0; i < s.sockets - s.supports.length; i++) rows.push(gemRow('open', null, 'empty socket'));
    cards.push(skillCard(s, rows, granted || !bracket ? '' : 'extra', granted ? `from your ascendancy` : bracket ? 'not in the guide' : ''));
  }
  $('skills').innerHTML = cards.join('');
}

function skillCard(s, rows, cls, note) {
  const clip = (state.clips || []).includes(s.name) ? `/art/skills/${slug(s.name)}.webm` : '';
  const tip = [s.cost ? `Cost ${s.cost}` : '', s.cooldown ? `Cooldown ${s.cooldown}` : '', s.reservation ? `Reserves ${s.reservation}` : '', ...s.stats].filter(Boolean);
  const pic = img(art(s), s.icon);
  return `<div class="skill ${cls} ${clip ? 'has-clip' : ''}" tabindex="0" data-clip="${esc(clip)}" data-tip-title="${esc(s.name)}" data-tip="${esc(tip.join('\n'))}">
    <div class="medal"><div class="pic">${pic}</div><div class="ring"></div><div class="lvl">level ${s.level ?? '?'}</div></div>
    <div><div class="skill-name">${esc(s.name)}</div><div class="skill-meta">${s.sockets} socket${s.sockets === 1 ? '' : 's'}${note ? ` · ${note}` : ''}</div></div>
    <ul class="supports">${rows.join('')}</ul></div>`;
}

// ---- passive tree, with the game's own frames, icons and lines ---------------------------------------
const pics = {};
const load = (name, src) => new Promise((done) => { const i = new Image(); i.onload = () => { pics[name] = i; done(); }; i.onerror = () => done(); i.src = src; });
// Icon and frame widths in tree units.
const SIZES = { small: [26, 40], attribute: [26, 40], notable: [46, 70], keystone: [66, 104], jewel: [0, 62], start: [0, 0], ascStart: [0, 0] };
// The least a node's frame may measure on screen, in CSS pixels, however far out the view is.
const LEAST = { small: 15, attribute: 15, notable: 34, keystone: 46, jewel: 26 };
const grow = (kind) => Math.max(1, (LEAST[kind] || 15) / ((SIZES[kind] || SIZES.small)[1] * view.scale));
const view = { scale: 0.1, x: 0, y: 0, ready: false };
let treeInfo = null;
let treeNear = false;
const ratio = () => Math.min(3, devicePixelRatio || 1);

function fitTree() {
  if (!treeInfo) return;
  const wrap = $('treeWrap').getBoundingClientRect();
  const { box } = treeInfo;
  view.scale = Math.min(wrap.width / (box.x1 - box.x0), wrap.height / (box.y1 - box.y0));
  view.x = wrap.width / 2 - ((box.x0 + box.x1) / 2) * view.scale;
  view.y = wrap.height / 2 - ((box.y0 + box.y1) / 2) * view.scale;
  view.ready = true;
  Object.assign(view, { width: wrap.width, height: wrap.height, moved: false });
}

// The tree's box has changed size (a window resized, a folding phone opened or closed). A tree
// nobody has moved is fitted to its new box; one that was dragged or zoomed keeps the same spot
// in the middle at the same zoom for its box.
function refitTree() {
  const wrap = $('treeWrap').getBoundingClientRect();
  if (!view.ready || !view.moved || !wrap.width) return fitTree();
  Object.assign(view, keepView(view, view, wrap), { width: wrap.width, height: wrap.height });
}

// A link is a straight line, or an arc on one of the tree's orbits when the game draws it curved.
function linkPath(g, a, b, orbit, px) {
  const [ax, ay] = px(a); const [bx, by] = px(b);
  const r = orbit ? (tree.orbitRadii?.[Math.abs(orbit)] || 0) * view.scale * ratio() : 0;
  const d = Math.hypot(bx - ax, by - ay);
  g.beginPath();
  if (!r || d / 2 >= r) { g.moveTo(ax, ay); g.lineTo(bx, by); return; }
  const h = Math.sqrt(r * r - (d / 2) * (d / 2)) * (orbit > 0 ? 1 : -1);
  const cx = (ax + bx) / 2 + (-(by - ay) / d) * h;
  const cy = (ay + by) / 2 + ((bx - ax) / d) * h;
  const a0 = Math.atan2(ay - cy, ax - cx); const a1 = Math.atan2(by - cy, bx - cx);
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  g.arc(cx, cy, r, a0, a0 + sweep, sweep < 0);
}

function drawTree() {
  const c = state.character;
  if (!c || !tree) return;
  const plan = state.advice?.passives;
  const bracket = state.advice?.bracket && guide ? guide.build.brackets.find((b) => b.id === state.advice.bracket.id) : null;
  const allocated = new Set(c.passives.allocated);
  const wanted = new Set(bracket ? bracket.passives.main : []);
  const next = new Set((plan?.order[0]?.path || []).map((p) => p.id));
  const main = (id) => tree.nodes[id] && !tree.nodes[id][5];
  const focus = [...allocated, ...wanted].filter(main);
  if (!focus.length) return;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const id of focus) { const [x, y] = tree.nodes[id]; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const key = `${c.name}|${Math.round(x0)}|${Math.round(y0)}|${Math.round(x1)}|${Math.round(y1)}`;
  const box = { x0: x0 - 500, y0: y0 - 500, x1: x1 + 500, y1: y1 + 500 };
  const moved = !treeInfo || treeInfo.key !== key;
  treeInfo = { key, box, allocated, wanted, next, attr: new Set((plan?.attributeDiffs || []).map((d) => d.id)) };
  if (moved || !view.ready) fitTree();
  // The subtitle and the cards beside the tree count the same points: passive points (the cards
  // with a number) and ascendancy points (earned at the trials) are named apart.
  const spendable = (id) => tree.nodes[id] && !['start', 'ascStart'].includes(tree.nodes[id][2]);
  const mainLeft = plan ? bracket.passives.main.filter((id) => !allocated.has(id) && spendable(id)).length : 0;
  const ascLeft = plan ? plan.missing - mainLeft : 0;
  const pts = (n, what) => `${n} ${what} point${n === 1 ? '' : 's'}`;
  $('passNote').textContent = plan ? `${plan.allocated} spent · ${pts(mainLeft, 'passive')}${ascLeft ? ` and ${pts(ascLeft, 'ascendancy')}` : ''} to go` : `${allocated.size} points spent`;
  $('treeKey').innerHTML = `<span class="k k-have"></span>taken <span class="k k-next"></span>take next <span class="k k-guide"></span>later in the guide${treeInfo.attr.size ? ' <span class="k k-attr"></span>attribute node to check' : ''}`;
  paintTree();
  drawPath(plan, bracket, allocated);
}

function paintTree() {
  if (!treeInfo) return;
  const { allocated, wanted, next } = treeInfo;
  const wrap = $('treeWrap').getBoundingClientRect();
  if (!wrap.width) return;
  const r = ratio();
  for (const id of ['treeBase', 'treeFx']) { const cv = $(id); cv.width = Math.round(wrap.width * r); cv.height = Math.round(wrap.height * r); }
  const g = $('treeBase').getContext('2d');
  const W = g.canvas.width; const H = g.canvas.height;
  const px = (id) => [(tree.nodes[id][0] * view.scale + view.x) * r, (tree.nodes[id][1] * view.scale + view.y) * r];
  const u = view.scale * r;
  if (pics.background) { g.fillStyle = g.createPattern(pics.background, 'repeat'); g.globalAlpha = 0.5; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
  const vignette = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.75);
  vignette.addColorStop(0, 'rgba(4,5,7,0.25)'); vignette.addColorStop(1, 'rgba(4,5,7,0.92)');
  g.fillStyle = vignette; g.fillRect(0, 0, W, H);
  const seen = (id) => { const n = tree.nodes[id]; if (!n || n[5]) return false; const [x, y] = px(id); return x > -120 && x < W + 120 && y > -120 && y < H + 120; };
  const lit = [];
  const nextLinks = [];
  g.lineCap = 'round';
  for (const [a, b, orbit] of tree.links) {
    if (!tree.nodes[a] || !tree.nodes[b] || tree.nodes[a][5] || tree.nodes[b][5] || (!seen(a) && !seen(b))) continue;
    const both = allocated.has(a) && allocated.has(b);
    const onNext = (next.has(a) && (next.has(b) || allocated.has(b))) || (next.has(b) && allocated.has(a));
    const onGuide = (wanted.has(a) || allocated.has(a)) && (wanted.has(b) || allocated.has(b));
    if (onNext) { nextLinks.push([a, b, orbit]); continue; }
    linkPath(g, a, b, orbit, px);
    if (both) {
      g.strokeStyle = 'rgba(243,227,179,0.22)'; g.lineWidth = Math.max(5, 9 * u); g.stroke();
      g.strokeStyle = '#f3e3b3'; g.lineWidth = Math.max(1.6, 3.2 * u); g.stroke();
    } else { g.strokeStyle = onGuide ? 'rgba(200,169,106,0.6)' : 'rgba(120,108,84,0.3)'; g.lineWidth = Math.max(onGuide ? 1.2 : 0.7, (onGuide ? 2.4 : 1.6) * u); g.stroke(); }
    if (both || onGuide) { const [ax, ay] = px(a); const [bx, by] = px(b); lit.push([ax, ay, bx, by]); }
  }
  const dots = [];
  const labels = [];
  for (const id of Object.keys(tree.nodes)) {
    const nid = Number(id);
    if (!seen(nid)) continue;
    const n = tree.nodes[nid];
    const kind = n[2];
    const isAlloc = allocated.has(nid); const isNext = next.has(nid); const isWant = wanted.has(nid);
    const isLit = isAlloc || isNext || isWant;
    // Nodes on your path keep a readable size; the rest of the tree stays small and quiet behind them.
    const k = isLit ? grow(kind) : Math.max(1, grow(kind) * 0.5);
    const [iconD, frameD] = (SIZES[kind] || SIZES.small).map((v) => v * k);
    const [x, y] = px(nid);
    if (kind === 'start') { if (pics.start) { const d = 300 * u; g.globalAlpha = 0.85; g.drawImage(pics.start, x - d / 2, y - d / 2, d, d); g.globalAlpha = 1; } continue; }
    if (kind === 'ascStart') continue;
    const spot = icons?.[n[6]];
    if (iconD && spot && pics[spot[0]]) {
      const d = iconD * u;
      g.save();
      g.beginPath(); g.arc(x, y, d / 2, 0, 6.2832); g.clip();
      g.globalAlpha = isAlloc || isNext ? 1 : isWant ? 0.78 : 0.2;
      g.drawImage(pics[spot[0]], spot[1], spot[2], spot[3], spot[3], x - d / 2, y - d / 2, d, d);
      g.restore();
    }
    const base = kind === 'notable' ? 'frame-notable' : kind === 'keystone' ? 'frame-keystone' : kind === 'jewel' ? 'frame-jewel' : 'frame-small';
    const frame = pics[`${base}${isAlloc ? '-active' : isNext || isWant ? '-next' : ''}`] || pics[base];
    if (frame) { const d = frameD * u; g.globalAlpha = isAlloc || isNext ? 1 : isWant ? 0.85 : 0.26; g.drawImage(frame, x - d / 2, y - (d * (frame.height / frame.width)) / 2, d, d * (frame.height / frame.width)); g.globalAlpha = 1; }
    dots.push({ id: nid, x: x / r, y: y / r, r: Math.max(9, (frameD * view.scale) / 2) });
    if ((kind === 'notable' || kind === 'keystone') && isLit) labels.push({ x, y, r: (frameD * u) / 2, text: n[3], isNext, isAlloc });
  }
  // Names go on the outer side of the trunk, clear of each other and of the lit lines.
  const mid = labels.length ? labels.map((l) => l.x).sort((p, q) => p - q)[Math.floor(labels.length / 2)] : 0;
  const placed = [];
  for (const id of next) { if (!tree.nodes[id] || tree.nodes[id][5]) continue; const [x, y] = px(id); const d = (SIZES[tree.nodes[id][2]] || SIZES.small)[1] * grow(tree.nodes[id][2]) * u * 0.75; placed.push({ x0: x - d, x1: x + d, y0: y - d, y1: y + d }); }
  const hits = (a) => placed.some((b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0)
    || lit.some(([p1, q1, p2, q2]) => { for (let t = 0; t <= 1; t += 0.05) { const x = p1 + (p2 - p1) * t; const y = q1 + (q2 - q1) * t; if (x > a.x0 - 3 && x < a.x1 + 3 && y > a.y0 - 3 && y < a.y1 + 3) return true; } return false; });
  const fontPx = Math.max(11, Math.min(15, 150 * view.scale)) * r;
  g.lineJoin = 'round';
  for (const l of labels.sort((p, q) => p.y - q.y)) {
    g.font = `${l.isNext ? 600 : 500} ${fontPx}px 'Spectral SC', serif`;
    const w = g.measureText(l.text).width; const h = fontPx * 1.25; const outer = l.x < mid;
    let spot = null;
    for (const [left, dy] of [[outer, 0], [!outer, 0], [outer, h], [!outer, h], [outer, -h], [!outer, -h], [outer, 2 * h], [!outer, 2 * h]]) {
      const tx = left ? l.x - l.r - 4 * r : l.x + l.r + 4 * r;
      const b = { x0: left ? tx - w : tx, x1: left ? tx : tx + w, y0: l.y + dy - h / 2, y1: l.y + dy + h / 2, tx, ty: l.y + dy + fontPx * 0.34, left };
      if (!hits(b)) { spot = b; break; }
      spot = spot || b;
    }
    placed.push(spot);
    g.textAlign = spot.left ? 'right' : 'left';
    g.strokeStyle = 'rgba(4,5,7,0.92)'; g.lineWidth = 4 * r; g.strokeText(l.text, spot.tx, spot.ty);
    g.fillStyle = l.isNext ? '#9fd2ff' : l.isAlloc ? '#f3e3b3' : '#b89a5e';
    g.fillText(l.text, spot.tx, spot.ty);
  }
  g.textAlign = 'left';
  Object.assign(treeInfo, { dots, nextLinks, px, u });
  paintFx(performance.now());
}

// The next path is alive: light runs along it toward the node to take.
function paintFx(t) {
  if (!treeInfo?.px) return;
  const g = $('treeFx').getContext('2d');
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  const { nextLinks, px, u, next } = treeInfo;
  const r = ratio();
  g.lineCap = 'round';
  for (const [a, b, orbit] of nextLinks) {
    linkPath(g, a, b, orbit, px);
    g.strokeStyle = 'rgba(93,178,255,0.28)'; g.lineWidth = Math.max(6, 10 * u); g.stroke();
    g.setLineDash([10 * r, 12 * r]); g.lineDashOffset = -(t / 40) * r;
    g.strokeStyle = '#bfe3ff'; g.lineWidth = Math.max(1.8, 3 * u); g.stroke();
    g.setLineDash([]);
  }
  // An attribute node where the guide picks another attribute wears a dashed ember ring.
  for (const id of treeInfo.attr || []) {
    if (!tree.nodes[id]) continue;
    const [x, y] = px(id);
    const d = (SIZES[tree.nodes[id][2]] || SIZES.small)[1] * grow(tree.nodes[id][2]) * u;
    g.beginPath(); g.arc(x, y, d * 0.78, 0, 6.2832);
    g.setLineDash([5 * r, 4 * r]); g.lineDashOffset = -(t / 90) * r;
    g.strokeStyle = '#ff9a6a'; g.lineWidth = 2.2 * r; g.stroke(); g.setLineDash([]);
  }
  const pulse = 0.5 + 0.5 * Math.sin(t / 420);
  for (const id of next) {
    if (!tree.nodes[id]) continue;
    const [x, y] = px(id);
    const d = (SIZES[tree.nodes[id][2]] || SIZES.small)[1] * grow(tree.nodes[id][2]) * u;
    const glow = g.createRadialGradient(x, y, d * 0.3, x, y, d * (0.9 + 0.35 * pulse));
    glow.addColorStop(0, `rgba(93,178,255,${0.35 + 0.25 * pulse})`); glow.addColorStop(1, 'rgba(93,178,255,0)');
    g.fillStyle = glow; g.beginPath(); g.arc(x, y, d * 1.3, 0, 6.2832); g.fill();
  }
}

// One icon out of the tree's icon sheets, as a CSS background.
function spriteStyle(icon, size) {
  const spot = icons?.[icon];
  if (!spot) return '';
  const cols = spot[0] === 'icons-128' ? 20 : 16;
  const k = size / spot[3];
  return `background-image:url(/art/tree/${spot[0]}.webp);background-size:${cols * spot[3] * k}px auto;background-position:-${spot[1] * k}px -${spot[2] * k}px`;
}

// ---- which attribute to pick (state.advice.attributes, companion/lib/attributes.mjs) -----------------
const attrPlan = () => (state.advice?.attributes?.known ? state.advice.attributes : null);
const ATTR_ICON = 'Art/2DArt/SkillIcons/passives/plusattribute.dds';

// What the character has of each attribute, the most anything needs, and what is to spare.
function attrLedger(a) {
  return `<div class="at-ledger"><span class="h"></span><span class="h">have</span><span class="h">needed</span><span class="h">to spare</span>${a.ledger.map((r) => `<span class="w">${esc(r.word)}</span><span>${r.have}</span><span>${r.need || 'none'}</span><span class="${r.spare < 0 ? 'short' : ''}">${r.spare < 0 ? `${-r.spare} short` : r.spare}</span><span class="for">${r.most ? `for ${esc(r.most.what)}${r.most.when === 'ahead' && r.most.at > state.character.level ? `, from character level ${r.most.at}` : ''}` : `nothing you use needs it`}</span>`).join('')}</div>`;
}

// The lines under the ledger: what is coming, what is not counted, and where the numbers come from.
function attrFoot(a) {
  return [a.later ? `<div class="at-note">${esc(a.later.text)}</div>` : '', ...a.notCounted.map((n) => `<div class="at-note">${esc(n.text)}</div>`), ...a.notes.map((n) => `<div class="at-note">${esc(n)}</div>`)].join('');
}

// The tooltip's sections for one attribute node: the pick first, then why, then the ledger.
function attrSections(id, taken) {
  const a = attrPlan();
  if (!a) return [];
  const n = a.nodes[id];
  const head = [];
  if (taken) {
    head.push(`<div class="at-pick is-taken">${n?.taken ? `You picked ${esc(n.taken)} here` : 'Taken'}</div>`);
    if (!n?.taken) head.push(`<div class="at-why">The game does not tell this page which attribute you chose here.</div>`);
    for (const l of n?.lines || []) head.push(`<div class="at-why${n.change ? ' advice' : ''}">${esc(l)}</div>`);
  } else {
    const pick = a.picks[n ? n.pick : a.general];
    head.push(`<div class="at-pick">${esc(pick.headline)}</div>`, ...pick.why.map((l) => `<div class="at-why">${esc(l)}</div>`));
    if (!n && a.guided) head.push('<div class="at-why">This node is not on the guide\'s tree.</div>');
  }
  if (n?.guide?.text) head.push(`<div class="at-why hint">${esc(n.guide.text)}</div>`);
  // A hover stays short: what is coming is said on a node still to take, and the rest (what is
  // not counted, where the numbers come from) is on the card beside the tree.
  const later = !taken && a.later ? [`<div class="at-note">${esc(a.later.text)}</div>`] : null;
  return [head, [attrLedger(a)], later];
}

// The same advice as a card, because a phone has no hover: the pick for the next attribute node
// on the way and one line of why. The numbers behind it open on request.
let attrOpen = false;
function attrCard(a) {
  const pick = a.picks[a.next ? a.next.pick : a.general];
  const g = a.next ? a.nodes[a.next.id]?.guide?.text : null;
  return `<li class="pick"><span class="ico" style="${spriteStyle(ATTR_ICON, 46)}"></span><div><span class="t">${a.next ? 'Next attribute node' : 'Attribute nodes'}: ${esc(pick.headline.replace(/^Pick /, 'pick '))}</span><span class="n">${a.next ? `on the way to ${esc(a.next.toward)}` : '+5 to any Attribute'}</span>
    ${pick.why[0] ? `<div class="via">${esc(pick.why[0])}</div>` : ''}
    <details class="st-more at-more"${attrOpen ? ' open' : ''}><summary>The numbers</summary>${pick.why.slice(1).map((l) => `<div class="via">${esc(l)}</div>`).join('')}${g ? `<div class="via hint">${esc(g)}</div>` : ''}${attrLedger(a)}${attrFoot(a)}<div class="via fine">${esc(pick.source)} ${esc(a.sources)}</div></details></div></li>`;
}

function drawPath(plan, bracket, allocated) {
  const attrs = attrPlan();
  if (!plan) { $('pathList').innerHTML = `${attrs ? attrCard(attrs) : ''}<li><span></span><div><span class="t">No guide is set for this class</span></div></li>`; return; }
  const iconOf = (id) => tree.nodes[id]?.[6];
  const pts = (n) => `${n} point${n === 1 ? '' : 's'}`;
  const rows = plan.order.map((o, i) => { const end = o.path[o.path.length - 1]; return `<li class="${i === 0 ? 'now' : ''}"><span class="ico" style="${spriteStyle(iconOf(end.id), 46)}"></span><div><span class="t">${esc(o.target)}</span><span class="n">${pts(o.points)}${i === 0 ? ' · take next' : ''}</span>
    <div class="via">${o.path.map((p) => esc(p.name)).join(' → ')}</div><div class="via">${esc(end.stats.join('; '))}</div></div></li>`; });
  if (plan.rest.length) rows.push(`<li><span class="ico" style="${spriteStyle(iconOf(plan.rest[0].id), 46)}"></span><div><span class="t">Then the small nodes in between</span><span class="n">${pts(plan.rest.length)}</span><div class="via">${esc([...new Set(plan.rest.map((x) => x.name))].join(', '))}</div></div></li>`);
  // Ascendancy points come from the trials, two at a time. Every one the guide still wants is listed.
  const ascPlanned = new Set(plan.ascendancyOrder.flatMap((a) => a.path.map((p) => p.id)));
  for (const a of plan.ascendancyOrder) { const end = a.path[a.path.length - 1]; rows.push(`<li class="asc"><span class="ico" style="${spriteStyle(iconOf(end.id), 46)}"></span><div><span class="t">Ascendancy: ${esc(a.target)}</span><span class="n">${pts(a.points)} · at your next trial</span><div class="via">${esc(end.stats.join('; '))}</div></div></li>`); }
  const ascRest = (bracket.passives.ascendancy || []).filter((id) => !allocated.has(id) && !ascPlanned.has(id) && tree.nodes[id] && !['start', 'ascStart'].includes(tree.nodes[id][2]));
  if (ascRest.length) rows.push(`<li class="asc"><span class="ico" style="${spriteStyle(iconOf(ascRest[0]), 46)}"></span><div><span class="t">Ascendancy: then ${esc([...new Set(ascRest.map((id) => tree.nodes[id][3]))].join(', '))}</span><span class="n">${pts(ascRest.length)} · at a later trial</span><div class="via">${esc([...new Set(ascRest.flatMap((id) => tree.nodes[id][4]))].join('; '))}</div></div></li>`);
  // Which attribute to pick comes second, under the node to take next.
  if (attrs) rows.splice(Math.min(1, rows.length), 0, attrCard(attrs));
  for (const d of plan.attributeDiffs) {
    const near = nearestNamed(d.id, allocated);
    rows.push(`<li class="attr"><span class="ico" style="${spriteStyle(iconOf(d.id), 46)}"></span><div><span class="t">Attribute node${near ? ` beside ${esc(near)}` : ''}</span><span class="n">yours: ${esc(d.have)} · ${d.short} ${esc(d.guide)} short</span><div class="via">${esc(d.text)}</div></div></li>`);
  }
  $('pathList').innerHTML = rows.join('') || '<li><span></span><div>Every node in the guide for this level is taken.</div></li>';
}

// The notable or keystone you have taken that sits nearest a node, to say where an unnamed node is.
function nearestNamed(id, allocated) {
  const n = tree.nodes[id];
  if (!n) return '';
  let best = null;
  for (const a of allocated) {
    const m = tree.nodes[a];
    if (!m || m[5] || (m[2] !== 'notable' && m[2] !== 'keystone')) continue;
    const d = Math.hypot(m[0] - n[0], m[1] - n[1]);
    if (!best || d < best.d) best = { d, name: m[3] };
  }
  return best?.name || '';
}

// The node under a point of the page, read in the game's tooltip. An attribute node also says which
// attribute to pick and why (attrSections).
function readNode(cx, cy) {
  const rect = $('treeWrap').getBoundingClientRect();
  const [mx, my] = [cx - rect.left, cy - rect.top];
  let best = null;
  for (const d of treeInfo?.dots || []) { const dist = Math.hypot(d.x - mx, d.y - my); if (dist <= d.r && (!best || dist < best.dist)) best = { ...d, dist }; }
  if (!best) { $('tip').hidden = true; return; }
  const n = tree.nodes[best.id];
  const taken = treeInfo.allocated.has(best.id);
  const status = taken ? (treeInfo.wanted.size && !treeInfo.wanted.has(best.id) ? 'Taken. Not in the guide for this level' : 'Taken') : treeInfo.next.has(best.id) ? 'Take this next' : treeInfo.wanted.has(best.id) ? 'Later in the guide' : 'Not taken';
  const advice = n[2] === 'attribute' ? attrSections(best.id, taken) : [];
  showTip(tooltip({ rarity: 'Passive', name: n[3], sections: [n[4].map((s) => `<div class="mod imp">${esc(s)}</div>`), ...advice, [`<div class="small">${status}</div>`]] }), cx, cy);
}

function treePointer() {
  const wrap = $('treeWrap');
  let drag = null;
  // Whether the press now ending moved the tree: a drag is not a tap.
  let dragged = false;
  wrap.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; dragged = false; drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; wrap.setPointerCapture(e.pointerId); });
  wrap.addEventListener('pointermove', (e) => {
    if (drag) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) dragged = true;
      view.x = drag.vx + e.clientX - drag.x; view.y = drag.vy + e.clientY - drag.y; view.moved = true; paintTree(); $('tip').hidden = true; return;
    }
    readNode(e.clientX, e.clientY);
  });
  // A tap reads a node too: a phone has no hover.
  wrap.addEventListener('click', (e) => { if (!e.target.closest('button') && !dragged) readNode(e.clientX, e.clientY); });
  const end = () => { drag = null; };
  wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
  wrap.addEventListener('pointerleave', () => { $('tip').hidden = true; });
  wrap.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.shiftKey) return; // plain scrolling moves the page, as it should
    e.preventDefault();
    zoomTree(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
  }, { passive: false });
  $('treeHome').addEventListener('click', () => { fitTree(); paintTree(); });
  $('treeIn').addEventListener('click', () => { const b = wrap.getBoundingClientRect(); zoomTree(1.3, b.left + b.width / 2, b.top + b.height / 2); });
  $('treeOut').addEventListener('click', () => { const b = wrap.getBoundingClientRect(); zoomTree(1 / 1.3, b.left + b.width / 2, b.top + b.height / 2); });
  new IntersectionObserver(([en]) => { treeNear = en.isIntersecting; }).observe(wrap);
  let last = 0;
  const loop = (t) => { requestAnimationFrame(loop); if (!treeNear || document.hidden || calm || frozen || t - last < 33) return; last = t; paintFx(t); };
  requestAnimationFrame(loop);
}

function zoomTree(k, cx, cy) {
  const rect = $('treeWrap').getBoundingClientRect();
  const [mx, my] = [cx - rect.left, cy - rect.top];
  view.x = mx - (mx - view.x) * k; view.y = my - (my - view.y) * k; view.scale *= k; view.moved = true;
  paintTree();
}

function showTip(html, x, y) {
  const tip = $('tip');
  tip.innerHTML = html;
  tip.hidden = false;
  const w = tip.offsetWidth; const h = tip.offsetHeight;
  tip.style.left = `${besideFold(x, w, 18, innerWidth, foldNow())}px`; // on a folding phone, wholly on the pointer's side of the fold
  tip.style.top = `${Math.max(8, Math.min(y + 18, innerHeight - h - 8))}px`;
}

// The Armoury (what is worn, and what could take each slot) is drawn by web/armoury.js from the
// same state.

// ---- items copied in game ---------------------------------------------------------------------------------
const VERDICTS = { upgrade: 'Upgrade', use: 'Use it', keep: 'Keep', skip: 'Skip', sidegrade: 'About the same', info: 'Note' };
const openItems = new Set();
let newestItem = null;

// A copied item says what it is but not which picture it uses. One worn with the same base does.
function itemArt(p, found) {
  if (found) return img(found);
  const same = state.character?.equipment.find((e) => e.base === p.base);
  return same ? img(art(same), same.icon) : `<span class="art-word">${esc((p.itemClass || 'Item').replace(/s$/, ''))}</span>`;
}

// A copied item is shown the way the game shows it: its name on the rarity's own header plate,
// then the verdict under the plate's separator.
const RARITY = { Normal: 'Normal', Magic: 'Magic', Rare: 'Rare', Unique: 'Unique', Currency: 'Currency', Gem: 'Gem' };
function verdictCard(i, foot, full) {
  const v = i.verdict || { verdict: 'info', headline: i.parsed.name || i.parsed.base, reasons: [] };
  const name = i.parsed.name || i.parsed.base;
  const rarity = RARITY[i.parsed.rarity] || (/Gem/.test(i.parsed.itemClass || '') ? 'Gem' : 'Normal');
  // The headline repeats the name the plate already shows ("Sapphire: identify it, ..."); the plate
  // keeps the name and the line under it keeps the rest.
  const said = v.headline.startsWith(`${name}: `) ? v.headline.slice(name.length + 2) : v.headline;
  const reasons = full ? v.reasons : v.reasons.slice(0, 1);
  return `<div class="gt r-${rarity} vcard"><div class="gt-head"><div class="n">${esc(name)}</div>${i.parsed.name ? `<div class="b">${esc(i.parsed.base)}</div>` : ''}</div>
    <div class="vbody"><div class="art">${itemArt(i.parsed, i.art)}</div>
      <div><div class="verdict">${esc(v.plain ? 'Plain item' : VERDICTS[v.verdict] || 'Note')}</div>${said.toLowerCase() === (VERDICTS[v.verdict] || '').toLowerCase() ? '' : `<h3>${esc(said.charAt(0).toUpperCase() + said.slice(1))}</h3>`}
      ${reasons.map((r) => `<p>${esc(r)}</p>`).join('')}</div></div>${foot}</div>`;
}

function drawItems() {
  const list = state.items || [];
  if (!list.length) { $('itemList').innerHTML = `<p class="empty">Nothing copied yet. In game, hover any item and press Ctrl+C.</p>`; return; }
  const fresh = newestItem !== null && list[0].at !== newestItem;
  newestItem = list[0].at;
  // Only for an item copied just now: a page that wakes after a while does not announce old news.
  // The item being looked at in game has its own fixed place (drawLook).
  if (!$('lookDock') && fresh && !frozen && Date.now() - new Date(list[0].at) < 120000) herald(list[0]);
  $('itemList').innerHTML = list.slice(0, 10).map((i, n) => `<article class="item v-${esc((i.verdict || { verdict: 'info' }).verdict)} ${fresh && n === 0 ? 'fresh' : ''}" data-copied="${esc(i.at)}">
      ${verdictCard(i, `<div class="item-foot"><span>${esc(i.via)} at ${time(i.at)}</span>
        <button class="link" data-show="${esc(i.at)}" type="button">${openItems.has(i.at) ? 'Hide item text' : 'Show item text'}</button>
        <button class="link" data-ask="${esc(i.at)}" type="button">Ask about this item</button></div>${openItems.has(i.at) ? `<pre>${esc(i.text)}</pre>` : ''}`, true)}
    </article>`).join('');
}

// A verdict arrives while the player is in the game, so it shows at the top of the page wherever
// the page is scrolled, below any section heading it would cover, and stays until it has had time
// to be read or the pointer rests on it. It opens and closes as a solid plate, never see-through.
let heraldTimer = null;
function herald(i) {
  const v = i.verdict || { verdict: 'info' };
  const h = $('herald');
  h.className = `herald v-${v.verdict}`;
  h.innerHTML = verdictCard(i, `<div class="item-foot"><button class="link" data-herald="list" type="button">${(i.verdict?.reasons.length || 0) > 1 ? 'Read the full advice' : 'See it in the list'}</button><button class="link" data-herald="close" type="button">Dismiss</button></div>`, false);
  h.hidden = false;
  h.style.top = `${$('hud').offsetHeight + 12}px`;
  clearOfPlates(h);
  h.getAnimations().forEach((a) => a.cancel());
  h.animate([{ clipPath: 'inset(0 0 100% 0)', transform: 'translateY(-10px)' }, { clipPath: 'inset(0 0 0 0)', transform: 'none' }], { duration: 480, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' });
  const leave = () => { clearTimeout(heraldTimer); heraldTimer = setTimeout(leaveHerald, 16000); };
  h.onmouseenter = () => clearTimeout(heraldTimer);
  h.onmouseleave = leave;
  h.onclick = (e) => {
    const b = e.target.closest('[data-herald]');
    if (!b) return;
    clearTimeout(heraldTimer);
    leaveHerald();
    if (b.dataset.herald === 'list') $('items').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  };
  leave();
}
function leaveHerald() {
  const h = $('herald');
  if (h.hidden) return Promise.resolve();
  const a = h.animate([{ clipPath: 'inset(0 0 0 0)', transform: 'none' }, { clipPath: 'inset(0 0 100% 0)', transform: 'translateY(-10px)' }], { duration: 380, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' });
  return a.finished.then(() => { h.hidden = true; a.cancel(); }, () => {});
}

// A floating card (the verdict, a skill's tooltip) moves below any section heading plate it would
// otherwise cover, or above it when there is no room below.
function clearOfPlates(el) {
  const top = parseFloat(el.style.top) || 0;
  const h = el.offsetHeight;
  const left = el.getBoundingClientRect().left; const right = left + el.offsetWidth;
  let y = top;
  for (let pass = 0; pass < 3; pass++) {
    for (const p of document.querySelectorAll('.plate')) {
      const r = p.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || r.right < left || r.left > right) continue;
      if (y < r.bottom + 6 && y + h > r.top - 6) y = r.bottom + 10;
    }
  }
  if (y + h > innerHeight - 8) y = Math.max(8, top);
  el.style.top = `${y}px`;
}

// ---- road, session, patch notes, guide ------------------------------------------------------------------------
// The road: a drawn path through a medallion for each milestone, holding the picture of what the
// milestone is about. Behind you the path is solid gold and the markers are filled; ahead it is a
// dashed line. Each stop is as wide as its words need.
function drawRoad() {
  const c = state.character;
  const track = $('roadTrack');
  if (!c) { track.innerHTML = ''; return; }
  const here = { level: c.level, title: `You are here`, detail: state.advice.steps[0] ? `${state.advice.steps[0].title}.` : 'Nothing needs doing right now.', here: true };
  const say = (text) => { $('roadNote').textContent = ''; track.style.gridTemplateColumns = ''; track.innerHTML = roadStop(here) + `<div class="stop note"><p>${esc(text)}</p></div>`; track.classList.add('short'); };
  if (!state.guide?.inUse || !guide) return say('No build guide is in use for this character, so there are no milestones to show.');
  const milestones = guide.notes?.milestones || [];
  if (!milestones.length) return say(`${guide.build.source.name} has no written milestones, so the road shows only where you are. Its level ranges are in the guide below.`);
  track.classList.remove('short');
  const stops = [here, ...milestones.map((m) => ({ ...m, done: m.level <= c.level }))].sort((a, b) => a.level - b.level || (a.here ? 1 : -1));
  const last = milestones[milestones.length - 1];
  $('roadNote').textContent = last.level > c.level ? `${last.level - c.level} levels to ${last.title.replace(/^The /, 'the ')}` : `Every milestone in the guide is behind you`;
    // Wider stops for longer words, within limits, so no stop needs a "read more".
  track.style.gridTemplateColumns = stops.map((s) => `minmax(0, ${Math.min(2.1, Math.max(1, (s.detail || '').length / 190)).toFixed(2)}fr)`).join(' ');
  track.innerHTML = stops.map((s) => roadStop(s)).join('');
}

function roadStop(s) {
  const c = state.character;
  let pic;
  if (s.here) pic = { src: `/art/tree/class-${slug(c.ascendancy || c.class)}.webp`, painting: true };
  else if (s.art) pic = knownArt().get(s.art) || { src: byName(s.art), item: true };
  else pic = artIn(s.title, true) || artIn(s.detail || '') || { icon: 'milestone' };
  const where = s.here ? 'here' : s.done ? 'done' : 'ahead';
  return `<div class="stop ${where}">
    <div class="waypoint">${s.done ? `<span class="tick">${icon('check')}</span>` : ''}${medal(pic, pic.painting ? 'painting' : '')}</div>
    <div class="lv"><span>Level ${s.level}</span></div>
    <h3>${nb(s.title)}</h3>
    <p>${nb(s.detail || '')}</p></div>`;
}

function flourish(level) {
  const f = $('flourish');
  f.innerHTML = `<span>Level</span><b>${esc(level)}</b>`;
  f.hidden = false;
  f.style.animation = 'none'; void f.offsetWidth; f.style.animation = '';
  setTimeout(() => { f.hidden = true; }, 3700);
}

function drawEvents() {
  const l = state.live;
  $('logNote').textContent = l.session?.since ? `Since ${time(l.session.since)} ${zoneName()}: ${l.session.levels} level${l.session.levels === 1 ? '' : 's'} gained, ${l.session.deaths} death${l.session.deaths === 1 ? '' : 's'}` : '';
  let day = ''; let earlier = false;
  const rows = [];
  for (const e of state.events.slice(0, 30)) {
    const d = dayName.format(new Date(e.at));
    if (!earlier && l.session?.since && e.at < l.session.since) { earlier = true; day = ''; rows.push('<li class="day before">Before this session</li>'); }
    if (d !== day) { day = d; rows.push(`<li class="day">${esc(d)}</li>`); }
    rows.push(`<li class="e-${esc(e.type)}">${eventMark(e)}<time>${time(e.at)}</time><span>${esc(e.type === 'area' ? `Entered ${e.text}` : e.text)}</span></li>`);
  }
  $('events').innerHTML = rows.join('') || '<li class="empty">Nothing yet.</li>';
  // A level gained while the page is open gets its moment.
  const level = state.events.find((e) => e.type === 'level');
  if (level && lastLevelSeen !== null && level.at > lastLevelSeen && !frozen && !calm) flourish(level.level);
  lastLevelSeen = level ? level.at : '';
}

// Each kind of event has its mark: the gem's own art for a gem, our drawn marks for the rest.
function eventMark(e) {
  if (e.type === 'gem' || e.type === 'gear' || e.type === 'passive') {
    const v = artIn(e.text);
    if (v) return `<span class="ev">${v.node != null ? `<span class="pic sprite" style="${spriteStyle(tree.nodes[v.node][6], 26)}"></span>` : img(v.src, v.fb)}</span>`;
  }
  const kind = e.type === 'area' ? (e.town ? 'town' : 'area') : e.type === 'gem' ? 'gems' : e.type === 'passive' ? 'passives' : e.type;
  return `<span class="ev mark">${icon(kind)}</span>`;
}

function drawPatches() {
  const p = state.patches;
  const c = state.character;
  if (!p?.checkedAt) {
    $('patchList').innerHTML = `<p class="empty">${p?.off ? 'The patch notes watch is off. Turn it on in the settings (patchNotes.enabled).' : p?.error ? esc(p.error) : 'Checking the official patch notes…'}</p>`;
    return;
  }
  const held = p.holdUntil && Date.now() < Date.parse(p.holdUntil);
  $('patchNote').textContent = c?.gameVersion ? `Your character was last saved on game version ${c.gameVersion}` : `Lines that name your skills, supports, class or guide items`;
  const short = (t) => esc(t.posted.replace(/, \d+:\d+:\d+ [AP]M$/, ''));
  const notes = p.threads.filter((t) => /Patch Notes|Hotfix/i.test(t.title));
  const hits = notes.filter((t) => t.relevant?.length);
  const quiet = notes.filter((t) => !t.relevant?.length && t.lineCount);
  const unread = notes.filter((t) => !t.lineCount);
  const shown = hits.slice(0, 5).map((t) => {
    const lines = t.relevant.slice(0, 8).map((r) => {
      let html = esc(r.line.replace(/^-\s*/, ''));
      for (const h of r.hits) html = html.replace(new RegExp(`(${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*)`, 'i'), '<mark>$1</mark>');
      // The pictures of what the line names, up to three.
      // A weapon type ("Crossbow") shows the weapon of that type the character wears.
      const worn = (h) => c?.equipment.find((e) => new RegExp(`\\b${h.replace(/s$/, '')}`, 'i').test(e.base || ''));
      const pics = [...new Set(r.hits)].map((h) => knownArt().get(h) || (c && (h === c.class || h === c.ascendancy) ? { src: `/art/site/class-icon-${slug(c.class)}.webp`, item: true } : null) || (worn(h) ? { src: art(worn(h)), fb: worn(h).icon, item: true } : null)).filter(Boolean).slice(0, 3);
      return `<li><span class="named">${pics.map((v) => (v.node != null ? `<span class="pic sprite" style="${spriteStyle(tree.nodes[v.node][6], 26)}"></span>` : `<span class="pic ${v.item ? 'item' : ''}">${img(v.src, v.fb)}</span>`)).join('') || `<span class="pic mark">${icon('area')}</span>`}</span><span>${html}</span></li>`;
    });
    return `<div class="patch"><h3><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a><span>${short(t)}</span></h3><ul>${lines.join('')}</ul></div>`;
  });
  const newest = notes[0];
  const rest = quiet.length ? `<p class="none">${quiet.length} other set${quiet.length === 1 ? '' : 's'} of notes${newest ? `, the newest <a href="${esc(newest.url)}" target="_blank" rel="noopener">${esc(newest.title)}</a> (${short(newest)}),` : ''} ${quiet.length === 1 ? 'names' : 'name'} none of your skills, supports or class.</p>` : '';
  const failed = unread.length ? `<p class="none">${unread.length} could not be loaded.</p>` : '';
  // How fresh this is: a quiet status line at the foot, never a headline.
  const status = held ? `Checked ${dayTime(p.checkedAt)}. Next check after ${dayTime(p.holdUntil)}: the official site asked this page to wait.` : p.error ? `Last check ${dayTime(p.checkedAt)} failed: ${p.error}` : `Checked ${ago(p.checkedAt)} (${time(p.checkedAt)} ${zoneName()})`;
  $('patchList').innerHTML = (shown.join('') || `<p class="empty">No recent patch notes name your skills, supports or class.</p>`) + rest + failed + `<p class="status">${esc(status)}</p>`;
}

const SLOT_LABEL = { weapon: 'Weapon', weaponSet2: 'Weapon set 2', offHand: 'Off hand', helmet: 'Helmet', body: 'Body armour', gloves: 'Gloves', boots: 'Boots', belt: 'Belt', amulet: 'Amulet', ringLeft: 'Ring', ringRight: 'Ring', flask1: 'Life flask', flask2: 'Mana flask', charm1: 'Charm', charm2: 'Charm', charm3: 'Charm' };
// A web address in the guide's words shows as a labelled link, not as the raw address.
function linkLabel(u) {
  try {
    const x = new URL(u.replace(/&amp;/g, '&'));
    const host = x.hostname.replace(/^www\./, '');
    if (/item-filter/.test(x.pathname)) return `Item filter on ${host}`;
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) return 'Video on YouTube';
    return `Page on ${host}`;
  } catch { return 'Link'; }
}
const linkify = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a class="ext" href="${u}" target="_blank" rel="noopener" title="${u}">${icon('link')}${esc(linkLabel(u))}</a>`);

// Which guide the character follows, why, and the others it could follow.
function drawChooser() {
  const g = state.guide;
  const c = state.character;
  const list = g?.available || [];
  // The page follows the guide written for the class by itself. A choice shows only when there is one to make.
  if (list.length < 2 && !g?.pinned) { $('guideChooser').innerHTML = list.length ? '' : '<p class="why">No build guide has been added yet.</p>'; return; }
  const sigil = (cls) => (cls ? { src: `/art/site/class-icon-${slug(String(cls).split(' ')[0])}.webp`, item: true } : { icon: 'gems' });
  $('guideChooser').innerHTML = `<div class="picks">${list.map((x) => `<button type="button" class="pick ${x.slug === g.inUse ? 'on' : ''}" data-guide="${esc(x.slug)}" ${x.slug === g.inUse ? 'aria-pressed="true"' : 'aria-pressed="false"'}>
      ${medal(sigil(x.class))}
      <span class="pick-copy"><b>${esc(x.name)}</b><span>by ${esc(x.author || 'unknown')}${x.class ? ` · ${esc(x.class)}` : ''}${x.ascendancy ? ` · ${esc(x.ascendancy)}` : ''}${x.patch ? ` · patch ${esc(x.patch)}` : ''}</span>
      <span class="tags">${x.slug === g.inUse ? '<span class="tag guide">In use</span>' : '<span class="tag">Use this guide</span>'}${x.slug === g.pinned ? `<span class="tag pin">Chosen for ${esc(c?.name || 'this character')}</span>` : ''}</span></span></button>`).join('')}</div>
    <p class="why">${esc(g.reason || '')}${g.pinned ? ' <button class="link" type="button" data-guide="">Use the guide written for this class instead</button>' : ''}</p>
    <p class="form-error" id="guideError" hidden></p>`;
}

function drawGuide() {
  drawChooser();
  if (!guide) {
    $('guideNote').textContent = state.character ? `No build guide is in use for ${state.character.name}` : 'No build guide is in use';
    $('guideTabs').innerHTML = '';
    $('guideBody').innerHTML = `<div class="wide guide-col"><p>${esc(state.guide?.reason || 'No build guide is in use.')}</p></div>`;
    return;
  }
  const b = guide.build;
  const fits = state.guide?.fits !== false;
  const current = state.advice?.bracket?.id;
  // The guide's own pages stay folded until a tab is chosen: the steps above already carry what to do.
  if (shownBracket !== null && shownBracket !== 'faq' && !b.brackets.some((x) => x.id === shownBracket)) shownBracket = null;
  $('guideNote').innerHTML = `<a href="${esc(b.source.url)}" target="_blank" rel="noopener">${esc(b.source.name)}</a> by ${esc(b.source.author)}, last updated ${new Date(b.source.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}${fits ? '' : '. Written for another class than this character'}`;
  const tabs = [...b.brackets.map((x) => ({ id: x.id, title: x.title })), { id: 'faq', title: 'Overview and FAQ' }];
  $('guideTabs').innerHTML = tabs.map((t) => `<button class="tab ${t.id === current ? 'current' : ''}" role="tab" aria-selected="${t.id === shownBracket}" data-tab="${esc(t.id)}" type="button"><span>${esc(t.title)}</span>${t.id === current ? `<small>you are here</small>` : ''}</button>`).join('');
  balanceTabs();
  if (shownBracket === null) { $('guideBody').innerHTML = ''; return; }
  const author = esc(b.source.author);
  const words = (t, label = `In ${author}'s words`) => (t ? `<figure class="words"><figcaption>${label}</figcaption><blockquote><p>${linkify(t.replace(/->/g, '\u2192'))}</p></blockquote></figure>` : '');
  if (shownBracket === 'faq') {
    $('guideBody').innerHTML = `<div class="wide guide-col">${words(b.overview, `Overview, in ${author}'s words`)}${words(b.howItWorks, `How it works, in ${author}'s words`)}${b.source.video ? `<p><a class="ext" href="${esc(b.source.video)}" target="_blank" rel="noopener">${icon('link')}Watch ${author}'s video guide</a></p>` : ''}</div>`;
    return;
  }
  const x = b.brackets.find((k) => k.id === shownBracket);
  const gear = Object.entries(x.equipment.slots).map(([slot, i]) => `<li><span class="thumb">${img(byName(i.name))}</span><span><b>${esc(SLOT_LABEL[slot] || slot)}:</b> ${esc(i.name)}${i.mods.length ? `<small>${esc(i.mods.join('; '))}</small>` : ''}</span></li>`).join('');
  // A skill the guide calls optional is marked so, with what the guide's notes say it is for.
  const skills = x.skills.gems.map((g) => { const rule = guide.notes.skills[g.skill] || {}; return `<li class="round"><span class="thumb">${img(byName(g.skill))}</span><span><b>${esc(g.skill)}</b>${rule.optional ? ` <span class="tag">${esc(rule.label || 'Optional')}</span>` : ''}<small>${nb(g.supports.join(', ') || 'no supports')}</small></span></li>`; }).join('');
  // The guide's page writes its search string with no-break spaces, and the game matches nothing with one in it.
  const regex = plainSpaces(/Vendor Regex:\s*\n?(.+)/.exec(x.summary)?.[1]);
  const summary = x.summary.replace(/Vendor Regex:[\s\S]*?(?=\n\n|$)/, '').replace(/\n{3,}/g, '\n\n').trim();
  $('guideBody').innerHTML = `
    ${summary || regex ? `<div class="wide guide-col intro">${words(summary)}${regex ? `<div class="copybox"><div class="copy-head"><span class="label">Vendor search</span><span>Paste it into a vendor's search box and the useful items light up</span><button class="ghost small" type="button" id="copyRegex">Copy</button></div><code id="vendorRegex">${esc(regex)}</code></div>` : ''}</div>` : ''}
    <div class="guide-col"><h3>Gear to aim for</h3><ul class="pieces">${gear}</ul>${words(x.equipment.notes)}</div>
    <div class="guide-col"><h3>Skills and supports</h3><ul class="pieces">${skills}</ul>${x.skills.requirements ? `<p>Supports need ${x.skills.requirements.str} Strength, ${x.skills.requirements.dex} Dexterity, ${x.skills.requirements.int} Intelligence.</p>` : ''}${words(x.skills.notes)}</div>
    <div class="guide-col"><h3>Passive tree</h3><ul class="pieces">${x.passives.mainOrder.map((p, n) => `<li class="round"><span class="thumb" style="${spriteStyle(tree?.nodes[p.id]?.[6], 46)}"></span><span><b>${n + 1}. ${esc(p.name)}</b><small>${esc((tree?.nodes[p.id]?.[4] || []).join('; '))}</small></span></li>`).join('')}</ul>${words(x.passives.notes)}</div>`;
}

// The tabs sit in even rows: as many to a row as fit, the rows as equal as can be, and never one
// tab alone on the last row.
function balanceTabs() {
  const box = $('guideTabs');
  const n = box.children.length;
  if (!n) return;
  const most = Math.max(1, Math.floor((box.clientWidth + 8) / 158));
  let rows = Math.ceil(n / most);
  let cols = Math.ceil(n / rows);
  while (cols > 1 && n % cols === 1) { rows++; cols = Math.ceil(n / rows); }
  box.style.setProperty('--cols', cols);
}

function drawSources() {
  const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;
  const parts = [guide ? link(guide.build.source.url, `${esc(guide.build.source.name)} (Mobalytics)`) : 'no build guide is in use',
    link('https://www.pathofexile.com/forum/view-forum/2212', 'official patch notes'),
    `tree art and data from ${link('https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2', 'Path of Building')}`,
    `skill clips and full-size item art from ${link('https://poe2db.tw', 'poe2db')}`];
  $('sources').innerHTML = `Sources: ${parts.join(' · ')}`;
}

// ---- wiring ------------------------------------------------------------------------------------------------------
function draw() {
  if (!state) return;
  artIndex = null;
  for (const f of [drawHud, drawStage, drawSkills, drawTree, drawItems, drawLook, drawRoad, drawEvents, drawPatches, drawGuide, drawSources]) {
    try { f(); } catch (e) { console.error(f.name, e); }
  }
  dispatchEvent(new CustomEvent('ledger:state', { detail: state })); // web/stash.js draws the Stash section from it
}

// The guide is read again whenever the one in use changes (a pin, an unpin, another character).
let guideFor;
async function followGuide() {
  const want = state.guide?.inUse ?? null;
  if (want === guideFor) return;
  guideFor = want;
  const g = await fetch(address.guide, { cache: 'no-cache' }).then((r) => r.json()).catch(() => null);
  guide = g?.build ? g : null;
  shownBracket = null;
}

// The top bar's height, kept for the page's styles: a jump to a section stops under it.
const hudBar = $('hud');
const hudHeight = () => document.documentElement.style.setProperty('--hud-h', `${Math.round(hudBar.getBoundingClientRect().height)}px`);
new ResizeObserver(hudHeight).observe(hudBar);
hudHeight();

// The newest state, asked for once (a frozen page has no stream).
async function readState() {
  const next = await fetch(address.state, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!next) return false;
  state = next;
  await followGuide();
  draw();
  return true;
}

// ---- the item being looked at in the game ---------------------------------------------------
// The moment Ctrl is pressed over an item in town, or one is copied, its card
// comes up in one fixed place and stays until the next. A press is first answered by its square:
// the reader says which square was under the pointer before it reads any text (the 'look'
// event), and the item this page already knows there is shown at once; the read that follows
// confirms it or puts the item it found in its place. Nothing here is a control: clicking the
// card opens the item's full panel, like any item.
let looking = null; // { key, at, byPlace }
let turned = null; // { key, at }: when the card of that item turned from "as last known" to "read"
const TURNED = 1500; // as long as the line stays lit (the style's own length)
const LOOK_FRESH = 15 * 60000; // a page opened later does not bring up an old look
function dock(key, at, byPlace) {
  const el = $('lookDock');
  const m = el && cardModel(state, { key });
  if (!m) return false;
  // By its square the card says so; once the item itself has been read, it says that, in the same place.
  if (byPlace) m.note = 'As last known in this square.';
  else if (!m.note) { m.note = 'Read from the game.'; m.calm = true; }
  // The moment it turns from one to the other is marked on that line, and stays marked through a redraw.
  if (turnedToRead(looking, { key, byPlace })) turned = { key, at: performance.now() };
  looking = { key, at, byPlace };
  el.innerHTML = `<span class="look-label">In game</span>${cardHtml(m)}`;
  el.dataset.look = key;
  el.hidden = false;
  tidyCard(el);
  const since = turned && turned.key === key && !byPlace ? performance.now() - turned.at : null;
  const line = el.querySelector('.ic-where i');
  if (line && since !== null && since < TURNED) { line.classList.add('turned'); line.style.animationDelay = `${-Math.round(since)}ms`; }
  return true;
}
function drawLook() {
  if (!$('lookDock') || frozen) return;
  const newest = lookedAt(state.stash?.entries);
  if (newest && (!looking || newest.at >= looking.at) && Date.now() - Date.parse(newest.at) < LOOK_FRESH) dock(newest.key, newest.at, false);
  else if (looking && !dock(looking.key, looking.at, looking.byPlace)) { $('lookDock').hidden = true; looking = null; } // drawn again with the page's newest words; gone when the item is
}
function onLook(l) {
  const e = entryAtSquare(state.stash?.entries, l);
  if (e && (!looking || l.at >= looking.at)) dock(e.key, l.at, true);
}
$('lookDock')?.addEventListener('click', () => { if (looking) dispatchEvent(new CustomEvent('ledger:open-item', { detail: looking.key })); });

function connect() {
  const es = new EventSource('/api/stream');
  es.onmessage = async (m) => { state = JSON.parse(m.data); await followGuide(); draw(); };
  es.addEventListener('look', (m) => onLook(JSON.parse(m.data)));
  es.onerror = () => { $('syncNote').textContent = 'Lost contact with the companion. Reconnecting…'; $('syncNote').classList.add('bad'); };
}

$('switchBtn').addEventListener('click', () => { const l = $('switchList'); l.hidden = !l.hidden; $('switchBtn').setAttribute('aria-expanded', String(!l.hidden)); });
$('switchList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-char]');
  if (!b) return;
  $('switchList').hidden = true;
  $('syncNote').textContent = `Loading ${b.dataset.char}…`;
  view.ready = false; shownBracket = null;
  await fetch('/api/character', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: b.dataset.char }) }).catch(() => {});
});
document.addEventListener('click', (e) => { if (!e.target.closest('#switcher')) $('switchList').hidden = true; });

$('pathList').addEventListener('toggle', (e) => { if (e.target.classList?.contains('at-more')) attrOpen = e.target.open; }, true);
$('itemList').addEventListener('click', (e) => {
  const show = e.target.closest('[data-show]');
  if (show) { const k = show.dataset.show; if (openItems.has(k)) openItems.delete(k); else openItems.add(k); drawItems(); }
});
$('guideTabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) { shownBracket = shownBracket === t.dataset.tab ? null : t.dataset.tab; drawGuide(); } });
$('guideChooser').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-guide]');
  if (!b || !state.character) return;
  const slug = b.dataset.guide || null;
  if (slug && slug === state.guide?.inUse && slug === state.guide?.pinned) return;
  const res = await fetch('/api/guide-choice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ character: state.character.name, slug }) }).catch(() => null);
  const err = $('guideError');
  if (!res?.ok) { err.textContent = res ? (await res.json()).error : 'The companion did not answer.'; err.hidden = false; return; }
  if (frozen) await readState();
});
$('guideBody').addEventListener('click', async (e) => { if (e.target.id !== 'copyRegex') return; await navigator.clipboard.writeText($('vendorRegex').textContent).catch(() => {}); e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy'; }, 1600); });

// Hovering (or tabbing to) a skill shows what it does, with the game's own preview clip above it.
// It opens downward from its top edge and closes back up into it, as a solid plate: it is never
// see-through, and it never covers a section's heading.
let tipOwner = null;
function tipIn() {
  const t = $('tip');
  t.getAnimations().forEach((a) => a.cancel());
  t.animate([{ clipPath: 'inset(0 0 100% 0)', transform: 'translateY(-8px)' }, { clipPath: 'inset(0 0 0 0)', transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' });
}
function tipOut() {
  const t = $('tip');
  if (t.hidden) return;
  t.getAnimations().forEach((a) => a.cancel());
  const a = t.animate([{ clipPath: 'inset(0 0 0 0)', transform: 'none' }, { clipPath: 'inset(0 0 100% 0)', transform: 'translateY(-8px)' }], { duration: 240, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' });
  a.finished.then(() => { if (!tipOwner) t.hidden = true; a.cancel(); }, () => {});
}
function skillTip(el, x, y) {
  const tip = $('tip');
  if (tipOwner !== el) {
    tipOwner = el;
    const clip = el.dataset.clip ? `<div class="clip"><video autoplay muted loop playsinline src="${esc(el.dataset.clip)}"></video></div>` : '';
    tip.innerHTML = clip + tooltip({ rarity: 'Gem', name: el.dataset.tipTitle, sections: [el.dataset.tip.split('\n').filter(Boolean).map((l) => `<div class="props">${esc(l)}</div>`)] });
    tip.hidden = false;
    tipIn();
  }
  const w = tip.offsetWidth; const h = tip.offsetHeight;
  tip.style.left = `${besideFold(x, w, 20, innerWidth, foldNow())}px`;
  tip.style.top = `${Math.max(8, Math.min(y + 20, innerHeight - h - 8))}px`;
  clearOfPlates(tip);
}
document.addEventListener('mousemove', (e) => {
  if (e.target.closest?.('#treeWrap')) { tipOwner = null; return; }
  const el = e.target.closest?.('[data-tip]');
  if (!el) { if (tipOwner) { tipOwner = null; tipOut(); } return; }
  skillTip(el, e.clientX, e.clientY);
});
$('skills').addEventListener('focusin', (e) => { const el = e.target.closest('[data-tip]'); if (el) { const r = el.getBoundingClientRect(); skillTip(el, r.right - 30, r.top + 40); } });
$('skills').addEventListener('focusout', () => { tipOwner = null; tipOut(); });

// The painting leans a little toward the pointer.
if (!calm && !frozen) {
  $('stage').addEventListener('pointermove', (e) => {
    const r = $('stageArt').getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / innerWidth; const dy = (e.clientY - (r.top + r.height / 2)) / innerHeight;
    $('portrait').style.transform = `translate(${dx * -14}px, ${dy * -14}px) scale(1.02)`;
  });
}

// Tick marks round the painting: our own ring.
$('runeTicks').innerHTML = Array.from({ length: 72 }, (_, i) => {
  const a = (i / 72) * Math.PI * 2;
  const at = (r, da = 0) => `${(200 + Math.cos(a + da) * r).toFixed(1)},${(200 + Math.sin(a + da) * r).toFixed(1)}`;
  return i % 6 === 0 ? `<path d="M${at(184)} L${at(176, 0.03)} L${at(168)} L${at(176, -0.03)} Z"/>` : `<line x1="${at(180).split(',')[0]}" y1="${at(180).split(',')[1]}" x2="${at(174).split(',')[0]}" y2="${at(174).split(',')[1]}"/>`;
}).join('');

const reveal = new IntersectionObserver((entries) => { for (const en of entries) if (en.isIntersecting) { en.target.classList.add('in'); reveal.unobserve(en.target); } }, { rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll('.reveal').forEach((el) => { if (frozen || calm) el.classList.add('in'); else reveal.observe(el); });
addEventListener('resize', () => { clearTimeout(window.__rz); window.__rz = setTimeout(() => { refitTree(); paintTree(); balanceTabs(); }, 150); });
if (!frozen) setInterval(() => { if (state) drawHud(); }, 30000);

embers();
treePointer();
const [g, t, ic] = await Promise.all([
  fetch(address.guide, { cache: 'no-cache' }).then((r) => r.json()).catch(() => null), fetch(address.tree).then((r) => r.json()), fetch('/art/tree/icons.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ...['frame-small', 'frame-small-active', 'frame-small-next', 'frame-notable', 'frame-notable-active', 'frame-notable-next', 'frame-keystone', 'frame-keystone-active', 'frame-keystone-next', 'frame-jewel', 'frame-jewel-active', 'frame-jewel-next', 'start', 'background'].map((n) => load(n, `/art/tree/${n}.png`)),
  load('icons-64', '/art/tree/icons-64.webp'), load('icons-128', '/art/tree/icons-128.webp'), document.fonts.ready,
  // The tree's labels are drawn on a canvas, which does not wait for a face nothing else has asked for.
  document.fonts.load("500 16px 'Spectral SC'"), document.fonts.load("600 16px 'Spectral SC'"),
]);
guide = g?.build ? g : null; tree = t; icons = ic;
guideFor = g?.build && g.inUse ? g.slug : null;
if (frozen) { await readState(); document.body.dataset.ready = '1'; } else connect();
