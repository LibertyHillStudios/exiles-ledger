// Folding phones: where the fold lies, where a floating card goes, and the layout's rules.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { besideFold, foldOf, GUTTER, keepView } from '../web/fold.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const seg = (x, y, w, h) => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h });

test('the fold is the browser\'s own word where it gives one, the middle of an opened folding phone where it gives none, and nothing on a phone or a desktop', () => {
  // Chrome DevTools' Galaxy Z Fold 5, open: two segments of 345 with no gap.
  assert.deepEqual(foldOf([seg(0, 0, 345, 829), seg(345, 0, 345, 829)], 690), { left: 345, right: 345, known: true });
  // A hinge with a width.
  assert.deepEqual(foldOf([seg(0, 0, 465, 600), seg(485, 0, 466, 600)], 951), { left: 465, right: 485, known: true });
  // Safari on iPhone Duo says nothing by default: the inner screen is 669 or 951 wide (WebKit's table).
  for (const width of [669, 951]) assert.deepEqual(foldOf([seg(0, 0, width, 880)], width), { left: width / 2 - GUTTER / 2, right: width / 2 + GUTTER / 2, known: false });
  assert.deepEqual(foldOf(undefined, 690), { left: 332, right: 358, known: false });
  // The cover screens (344, 382, 385, and 594 turned), a plain phone and a desktop: no fold.
  for (const width of [344, 382, 385, 390, 594, 640, 1081, 1440]) assert.equal(foldOf([seg(0, 0, width, 800)], width), null, String(width));
  // A fold across the page (the phone turned, or standing on a table) is not a fold down it.
  assert.equal(foldOf([seg(0, 0, 829, 345), seg(0, 345, 829, 345)], 829), null);
  assert.equal(foldOf([seg(0, 0, 1200, 400), seg(0, 400, 1200, 400)], 1200), null);
});

test('a floating card stays on the screen and is never cut by the fold', () => {
  const fold = { left: 345, right: 345, known: true };
  const cut = (left, w, f) => left < f.left && left + w > f.right;
  // Every point across an opened Z Fold 5, a card 300 wide: never across the fold, never off the screen.
  for (let x = 0; x <= 690; x += 5) {
    const left = besideFold(x, 300, 18, 690, fold);
    assert.equal(cut(left, 300, fold), false, `x ${x}: ${left}`);
    assert.ok(left >= 8 && left + 300 <= 690 - 8 + 0.01, `x ${x}: ${left}`);
  }
  // A hinge with a width, and the gutter of a screen that reports nothing.
  for (const f of [{ left: 465, right: 485 }, foldOf(null, 669)]) for (let x = 0; x <= 660; x += 7) { const w = 280; const width = f.left + f.right; const left = besideFold(x, w, 18, width, f); assert.equal(cut(left, w, f), false, `${JSON.stringify(f)} x ${x}: ${left}`); }
  // No fold: the plain rule the page always had.
  assert.equal(besideFold(100, 300, 18, 1440, null), 118);
  assert.equal(besideFold(1400, 300, 18, 1440, null), 1132);
  assert.equal(besideFold(2, 300, 18, 390, null), 20);
  // A card wider than its half cannot be kept off the fold: it stays where the screen puts it.
  assert.equal(besideFold(100, 400, 18, 690, fold), 118);
});

test('the page is laid out by its room, not by a device\'s name, and the desktop page is not touched', () => {
  const css = readFileSync(join(root, 'web/fold.css'), 'utf8');
  const html = readFileSync(join(root, 'web/index.html'), 'utf8');
  // The stylesheet is the last one loaded, so its rules are the ones that hold.
  const sheets = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<link rel="stylesheet" href="\/([a-z/]+\.css)">/g)].map((m) => m[1]);
  assert.equal(sheets.at(-1), 'fold.css');
  // No rule of it reaches a screen wider than 1080 (the desktop layout) unless the browser itself reports a fold.
  const blocks = [...css.matchAll(/^@media ([^{]+)\{/gm)].map((m) => m[1].trim());
  assert.ok(blocks.length >= 6);
  for (const b of blocks) assert.ok(/max-width: 1080px|viewport-segments: 2/.test(b), `a rule set that reaches the desktop page: ${b}`);
  // Outside a media rule there is only the pair of variables.
  const outside = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').trim();
  assert.equal(outside, ':root { --fold-w: 0px; --gutter: 26px; }');
  // The opened inner screen (641 to 1080) is two even halves with the gutter between them.
  const open = /@media \(min-width: 641px\) and \(max-width: 1080px\) \{([\s\S]*?)\n\}/.exec(css)[1];
  for (const part of ['.hud', '.stage', '.steps', '.cols', '.armoury, #gear .armoury', '.st-finder', '.st-areas, .st-areas.one', '.st-areas.one .st-area', '.st-alt', '.st-item-body', '.guide-body', '.item-list', '.road', '.path']) {
    const rule = new RegExp(`\\n  ${part.replace(/[.#,]/g, '\\$&')} \\{([^}]*)\\}`).exec(open)?.[1] || '';
    assert.match(rule, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)( !important)?;[^}]*column-gap: var\(--gutter\)/, `${part} is not two even halves`);
  }
  // Where the browser says where the fold is, the gutter is the fold and room either side of it.
  assert.match(css, /@media \(horizontal-viewport-segments: 2\) \{\s*:root \{ --fold-w: calc\(env\(viewport-segment-left 1 0, 0px\) - env\(viewport-segment-right 0 0, 0px\)\); --gutter: max\(26px, calc\(var\(--fold-w\) \+ 24px\)\); \}/);
  // Half folded: a panel that opens takes one half; standing on a table, the lower one.
  assert.match(css, /@media \(horizontal-viewport-segments: 2\) and \(device-posture: folded\) \{[\s\S]*?\.st-item, \.st-types \{ margin-left: calc\(50vw \+ var\(--gutter\) \/ 2\)/);
  assert.match(css, /@media \(vertical-viewport-segments: 2\) and \(device-posture: folded\) \{[\s\S]*?\.st-item, \.st-types \{ position: fixed;[^}]*top: calc\(env\(viewport-segment-top 0 1, 50vh\) \+ 8px\)/);
  // A short screen (the cover screen turned sideways) has a one-row top bar.
  assert.match(css, /@media \(max-height: 480px\) and \(max-width: 1080px\) \{\s*\.hud \{ flex-wrap: nowrap;/);
  // No device is asked for by name anywhere in the page's code.
  for (const f of ['app.js', 'stash.js', 'armoury.js', 'bosses.js', 'source.js', 'fold.js']) assert.doesNotMatch(readFileSync(join(root, 'web', f), 'utf8'), /navigator\.(userAgent|userAgentData|platform|vendor)|\.test\(navigator/, f);
  // The page's own dark behind everything: Safari paints that colour beside the cover screen's side controls.
  assert.match(readFileSync(join(root, 'web/app.css'), 'utf8'), /\nhtml \{ background: var\(--void\);/);
  // Both floating cards ask where the fold is.
  const app = readFileSync(join(root, 'web/app.js'), 'utf8');
  assert.equal((app.match(/besideFold\(/g) || []).length, 2);
});

test('a tree that was moved keeps its spot and its zoom when the phone is opened or closed', () => {
  // On the cover screen the tree's box is 296 by 326; the player has zoomed in on a node at (4000, -2500) of the tree.
  const cover = { width: 296, height: 326 };
  const view = { scale: 0.05, x: 296 / 2 - 4000 * 0.05, y: 326 / 2 - -2500 * 0.05 };
  const at = (v, box) => [(box.width / 2 - v.x) / v.scale, (box.height / 2 - v.y) / v.scale];
  assert.deepEqual(at(view, cover).map(Math.round), [4000, -2500]);
  // Opened: the box is 606 by 655. The same node is in the middle, and the tree is as much bigger as the box.
  const open = { width: 606, height: 655 };
  const opened = keepView(view, cover, open);
  assert.deepEqual(at(opened, open).map(Math.round), [4000, -2500]);
  assert.ok(Math.abs(opened.scale / view.scale - Math.sqrt((606 * 655) / (296 * 326))) < 1e-9);
  // Closed again: exactly where it was.
  const back = keepView(opened, open, cover);
  for (const k of ['scale', 'x', 'y']) assert.ok(Math.abs(back[k] - view[k]) < 1e-9, k);
  // A box with no size (the section is hidden) changes nothing.
  assert.deepEqual(keepView(view, cover, { width: 0, height: 0 }), view);
  // The page asks this only of a tree that was moved; one nobody touched is fitted afresh.
  const app = readFileSync(join(root, 'web/app.js'), 'utf8');
  assert.match(app, /if \(!view\.ready \|\| !view\.moved \|\| !wrap\.width\) return fitTree\(\);/);
  assert.match(app, /setTimeout\(\(\) => \{ refitTree\(\); paintTree\(\); balanceTabs\(\); \}, 150\)/);
  assert.equal((app.match(/view\.moved = true/g) || []).length, 2, 'a drag and a zoom both count as moving it');
});
