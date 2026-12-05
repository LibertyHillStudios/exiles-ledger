// The Ask box: a question about the build, answered by the companion with the live
// character and the guide.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CHIPS = ['What should I do first right now?', 'What gear should I look for at the vendor?', 'How do I get ready for the next milestone?', 'Why do I keep dying?'];
let state = null;
let askItem = null;

function md(text) {
  const out = [];
  let list = null;
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    let m;
    if ((m = /^\s*(\d+)[.)]\s+(.*)$/.exec(line))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[2])}</li>`); }
    else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = /^#{1,4}\s+(.*)$/.exec(line))) { close(); out.push(`<h4>${inline(m[1])}</h4>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('');
}

async function sendQuestion(question) {
  const box = document.createElement('div');
  box.className = 'qa';
  box.innerHTML = `<div class="q">${esc(question)}${askItem ? ' (about the copied item)' : ''}</div><div class="a"><p class="wait">Thinking it through with your character and the guide…</p></div>`;
  $('answers').prepend(box);
  const target = box.querySelector('.a');
  $('askBtn').disabled = true;
  try {
    const res = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, itemAt: askItem }) });
    if (!res.ok) { target.innerHTML = `<p>${esc((await res.json()).error || 'The question could not be sent.')}</p>`; return; }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      target.innerHTML = md(text);
    }
    if (!text.trim()) target.innerHTML = '<p>No answer came back. Try again in a moment.</p>';
  } catch (e) {
    target.innerHTML = `<p>The companion did not answer (${esc(e.message)}). Check that it is running.</p>`;
  } finally {
    $('askBtn').disabled = false;
    askItem = null;
    $('askAbout').hidden = true;
  }
}

addEventListener('ledger:state', (e) => { state = e.detail; });
// "Ask about this item" on a copied item fills the box with a question about it.
$('itemList').addEventListener('click', (e) => {
  const about = e.target.closest('[data-ask]');
  if (!about) return;
  askItem = about.dataset.ask;
  const item = state?.items.find((i) => i.at === askItem);
  $('askAbout').textContent = `Asking about: ${item?.parsed.name || item?.parsed.base}`;
  $('askAbout').hidden = false;
  $('askBox').value = 'Is this worth using, and where does it go?';
  $('askBox').focus();
  $('ask').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('askForm').addEventListener('submit', (e) => { e.preventDefault(); const q = $('askBox').value.trim(); if (!q) { $('askBox').focus(); return; } $('askBox').value = ''; sendQuestion(q); });
$('askBox').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('askForm').requestSubmit(); } });
$('chips').innerHTML = CHIPS.map((c) => `<button class="chip" type="button">${esc(c)}</button>`).join('');
$('chips').addEventListener('click', (e) => { if (e.target.classList.contains('chip')) sendQuestion(e.target.textContent); });
