// Where the page gets what it shows: the companion server it is served by.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const address = { state: '/api/state', guide: '/api/guide', tree: '/api/tree' };

// The picture for an item or gem known only by its name. The companion looks it up.
export const byName = (name) => `/api/art-by-name?name=${encodeURIComponent(name)}`;

// Everything known about one stash item.
export const itemDetail = (key) => fetch(`/api/stash/item?key=${encodeURIComponent(key)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);

// A picture that may not load. It tries its second address, then gives way: hidden, or (`gone` is
// "mark") a plain square in its place. One listener does this for the whole page, so no picture
// carries a script of its own.
export function picture(src, fallback = '', cls = '', gone = 'hide') {
  const first = src || fallback;
  if (!first) return gone === 'mark' ? '<span class="st-art st-art-none"></span>' : '';
  return `<img src="${esc(first)}"${fallback && fallback !== first ? ` data-fb="${esc(fallback)}"` : ''} data-gone="${gone}" alt="" class="${esc(cls)}" decoding="async">`;
}
document.addEventListener('error', (e) => {
  const i = e.target;
  if (!(i instanceof HTMLImageElement) || !i.dataset.gone) return;
  if (i.dataset.fb) { const next = i.dataset.fb; delete i.dataset.fb; i.src = next; return; }
  if (i.dataset.gone === 'mark') i.replaceWith(Object.assign(document.createElement('span'), { className: 'st-art st-art-none' }));
  else i.style.visibility = 'hidden';
}, true);

// The advice's line that compares a piece with the worn one in the stats the guide ranks. Where the
// page already shows that comparison in full, the line is left out.
export const isComparison = (r) => /^Compared with /.test(r);
