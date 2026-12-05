// Sees an item the moment the player copies it in game (Ctrl+C over the item).
// wl-paste --watch runs once for each new clipboard value, so one key press is one read.
// Only text that is a Path of Exile item is kept; anything else on the clipboard is
// dropped unread past its first line, and nothing else is ever logged or stored.
import { looksLikeItem } from './itemtext.mjs';
import { start, testMode } from './outside.mjs';

export class ClipboardWatch {
  constructor(onItem, log = () => {}) {
    this.onItem = onItem;
    this.log = log;
    this.last = '';
  }

  start() {
    if (testMode) { this.status = 'off: test mode never watches the clipboard'; return false; }
    if (!process.env.WAYLAND_DISPLAY) { this.status = 'off: no Wayland session in this service'; return false; }
    // wl-paste --watch pipes each new clipboard value to the command's stdin. A marker line
    // after each value lets the values be told apart on one stream.
    const marker = `\u001e\u001fpoe2-companion-end-${process.pid}-${Math.random().toString(36).slice(2)}\u001f\u001e`;
    this.child = start('wl-paste', ['--type', 'text/plain', '--watch', 'sh', '-c', `cat; printf '%s' "$0"`, marker], { stdio: ['ignore', 'pipe', 'ignore'] });
    let buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf(marker)) !== -1) {
        const text = buffer.slice(0, at);
        buffer = buffer.slice(at + marker.length);
        if (looksLikeItem(text) && text !== this.last) {
          this.last = text;
          this.onItem(text.trim());
        }
      }
      if (buffer.length > 200_000) buffer = '';
    });
    this.child.on('error', (e) => { this.status = `off: ${e.message}`; });
    this.child.on('exit', (code) => { this.status = `stopped (${code})`; this.log(`clipboard watch ended (${code})`); });
    this.status = 'on';
    return true;
  }

  stop() {
    this.child?.kill();
  }
}
