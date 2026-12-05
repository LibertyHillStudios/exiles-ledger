#!/usr/bin/env node
// Photographs the dashboard through a browser's DevTools port, at a given width.
// Usage: node tools/shoot.mjs <port> <url> <out.png> [width] [height] [--full]
// Start a browser for it with: chromium --headless=new --remote-debugging-port=9477
import { writeFileSync } from 'node:fs';

const [port, url, out, width = '1440', height = '900', full] = process.argv.slice(2);
const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${url}`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0;
const waiting = new Map();
const errors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.result || m.error); waiting.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
const mobile = Number(width) < 700;
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: Number(width), height: Number(height), deviceScaleFactor: mobile ? 3 : 1, mobile });
await send('Page.enable');
await send('Page.navigate', { url });
await new Promise((r) => setTimeout(r, 3500));
// SHOOT_EVAL runs in the page first, to photograph a state the live data is not in right now.
if (process.env.SHOOT_EVAL) { await send('Runtime.evaluate', { expression: process.env.SHOOT_EVAL, awaitPromise: true }); await new Promise((r) => setTimeout(r, 400)); }
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full === '--full' });
writeFileSync(out, Buffer.from(shot.data, 'base64'));
const overflow = await send('Runtime.evaluate', { expression: 'document.documentElement.scrollWidth - window.innerWidth', returnByValue: true });
console.log(JSON.stringify({ out, errors, horizontalOverflowPx: overflow.result?.value }));
await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`);
process.exit(0);
