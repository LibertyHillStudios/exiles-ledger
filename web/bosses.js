// The Bosses section: the boss for where you are (or the next one) first, with a few numbered
// steps in large type, each with its source: the quoted sentence, the site and the page's date.
// The rest of the act folds below. It draws from state.bosses, which the companion works out
// from the game log's areas and guide/boss-tips.json, and redraws whenever a new state arrives.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const LEAD_STEPS = 4;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (iso) => (/^\d{4}-\d\d-\d\d$/.test(iso) ? `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}` : iso);

// The steps to lead with: the first step of each danger, then the second, and so on, so the
// first few cover every danger. The rest fold.
function leadSteps(boss) {
  const lists = boss.dangers.map((d) => d.steps);
  const out = [];
  for (let round = 0; lists.some((l) => l.length > round); round++) for (const l of lists) if (l[round]) out.push(l[round]);
  return out;
}

function sources(step, key) {
  const old = step.sources.some((s) => s.older);
  const list = step.sources.map((s) => `<li>
      <blockquote>${esc(s.quote)}</blockquote>
      <p class="bt-cite"><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.site)}</a> <span>${esc(s.page)}. Checked ${esc(day(s.readOn))}.</span></p>
      ${s.older ? `<p class="bt-older">${esc(s.older)}</p>` : ''}
    </li>`).join('');
  return `<details class="bt-src" data-k="${esc(key)}"><summary>Source${step.sources.length > 1 ? `s (${step.sources.length})` : ''}${old ? '<span class="bt-old-dot">older patch</span>' : ''}</summary><ul>${list}</ul></details>`;
}

const stepItem = (step, key) => `<li><p class="bt-step">${esc(step.text)}</p>${sources(step, key)}</li>`;

function tags(b, view) {
  const t = [];
  if (b.here) t.push(`<span class="bt-tag here">${view.gameRunning ? `You are here` : 'Last here'}</span>`);
  else if (b.next) t.push('<span class="bt-tag next">Next</span>');
  if (b.visited && !b.here) t.push('<span class="bt-tag seen">Area visited</span>');
  if (!b.required) t.push('<span class="bt-tag opt">Optional</span>');
  return t.join('');
}

const reward = (b) => (b.reward ? `<p class="bt-reward"><b>Reward:</b> ${esc(b.reward)} <span>(no source quoted)</span></p>` : '');
const note = (b) => (b.note ? `<p class="bt-fine">${esc(b.note)}</p>` : '');

function classBlock(b, key) {
  if (!b.classNotes.length) return '';
  const steps = b.classNotes.flatMap((d) => d.steps);
  if (!steps.length) return '';
  return `<details class="bt-more bt-class" data-k="${esc(key)}"><summary>For ${esc(b.classNotes[0].forClass)} (${steps.length} step${steps.length > 1 ? 's' : ''})</summary>
    <ol class="bt-steps small">${steps.map((s, i) => stepItem(s, `${key}-${i}`)).join('')}</ol></details>`;
}

function lead(view) {
  const b = view.bosses[view.lead];
  const label = b.here ? (view.gameRunning ? `You are here` : `You were last here`) : 'Next boss';
  const steps = leadSteps(b);
  const first = steps.slice(0, LEAD_STEPS);
  const rest = steps.slice(LEAD_STEPS);
  return `<article class="frame bt-lead${b.here && view.gameRunning ? ' live' : ''}">
    <span class="corner tl"></span><span class="corner tr"></span><span class="corner bl"></span><span class="corner br"></span>
    <p class="bt-eyebrow"><span class="label">${esc(label)}</span><span class="bt-area">${esc(b.area)}</span>${b.required ? '' : '<span class="bt-tag opt">Optional</span>'}</p>
    <h3 class="bt-name">${esc(b.boss)}</h3>
    <div class="bt-sep" aria-hidden="true"></div>
    <div class="bt-lead-cols"><div class="bt-lead-main">
    <ol class="bt-steps">${first.map((s, i) => stepItem(s, `lead-${b.boss}-${i}`)).join('')}</ol>
    ${rest.length ? `<details class="bt-more" data-k="lead-more-${esc(b.boss)}"><summary>${rest.length} more step${rest.length > 1 ? 's' : ''}</summary><ol class="bt-steps small" style="counter-reset: bt ${LEAD_STEPS}">${rest.map((s, i) => stepItem(s, `lead-${b.boss}-${LEAD_STEPS + i}`)).join('')}</ol></details>` : ''}
    ${classBlock(b, `lead-class-${b.boss}`)}
    ${reward(b)}${note(b)}
    </div>${way(view)}</div>
  </article>`;
}

// The act at a glance beside the steps: every boss in order, which area, and where the player stands.
// On a narrow screen it is left out: the folded list under the card says the same.
function way(view) {
  const rows = view.bosses.map((b, i) => `<li class="${i === view.lead ? 'lead' : ''}${b.visited && i !== view.lead ? ' seen' : ''}">
      <span class="bt-way-n">${i + 1}</span><span class="bt-way-name">${esc(b.boss)}<small>${esc(b.area)}</small></span><span class="bt-tags">${tags(b, view)}</span></li>`).join('');
  return `<aside class="bt-way" aria-label="${esc(view.act)} in order"><p class="label">${esc(view.act)} in order</p><ol>${rows}</ol></aside>`;
}

function actList(view) {
  const rows = view.bosses.map((b, i) => {
    const isLead = i === view.lead;
    const body = b.dangers.map((d, j) => `<div class="bt-danger"><p class="bt-what">${esc(d.what)}</p><ol class="bt-steps small">${d.steps.map((s, k) => stepItem(s, `act-${b.boss}-${j}-${k}`)).join('')}</ol></div>`).join('');
    return `<li class="bt-row${isLead ? ' lead' : ''}${b.visited || b.here ? ' seen' : ''}">
      <details data-k="row-${esc(b.boss)}"><summary><span class="bt-n">${i + 1}</span><span class="bt-row-name">${esc(b.boss)}<small>${esc(b.area)}</small></span><span class="bt-tags">${tags(b, view)}</span></summary>
        <div class="bt-row-body">${body}${classBlock(b, `act-class-${b.boss}`)}${reward(b)}${note(b)}</div></details></li>`;
  }).join('');
  return `<details class="bt-act" data-k="act"${view.lead === null ? ' open' : ''}><summary>All of ${esc(view.act)}${view.title ? `: ${esc(view.title)}` : ''}, in order (${view.bosses.length} bosses)</summary><ol class="bt-list">${rows}</ol></details>`;
}

function render(state) {
  const body = $('bossBody');
  if (!body) return;
  const b = state?.bosses;
  if (!b) { body.innerHTML = '<p class="empty">No boss tips are loaded.</p>'; $('bossNote').textContent = ''; return; }
  const open = new Set([...body.querySelectorAll('details[open]')].map((d) => d.dataset.k));
  const closed = new Set([...body.querySelectorAll('details:not([open])')].map((d) => d.dataset.k));
  if (!b.view) {
    $('bossNote').textContent = '';
    body.innerHTML = `<p class="empty">${esc(b.why)}</p>`;
    return;
  }
  const v = b.view;
  const w = b.where;
  $('bossNote').textContent = `${v.act}${v.title ? `: ${v.title}` : ''} · ${w.from === 'live' ? `you are in` : 'last in'} ${w.area}`;
  const top = v.lead !== null ? lead(v) : `<p class="bt-done">${v.allVisited ? `You have entered every boss area in ${esc(v.act)}.` : 'No boss is marked next.'}</p>`;
  body.innerHTML = `${top}${actList(v)}
    <p class="bt-fine">Every step has a quoted source. Checked ${esc(b.readOn.map(day).join(', '))}.</p>`;
  body.querySelectorAll('details').forEach((d) => {
    if (open.has(d.dataset.k)) d.open = true;
    else if (closed.has(d.dataset.k)) d.open = false;
  });
}

addEventListener('ledger:state', (e) => render(e.detail));
