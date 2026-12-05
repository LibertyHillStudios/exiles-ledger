// What one picture of the game window shows, worked out from its pixels: whether the stash and the
// inventory are open, which stash tab is open, which cells of the stash and bag grids hold an item,
// which item the pointer is over (the game lights its cells green), and where the item tooltip is.
// Nothing here reads text: the tooltip is found so that only it is cut out and read
// (companion/lib/tooltip.mjs), and the grids are kept as rows of letters, never as pictures.
//
// Every place below was measured on pictures of the game at 2560 x 1440, fullscreen, and is
// scaled by the window's height for other sizes; other sizes have not been checked on a real picture.
//
// The image is { w, h, rgb } with rgb a Uint8Array of w*h*3 bytes (ImageMagick's "rgb:-" output).

const BASE_H = 1440;
// Measured at 2560 x 1440. The stash grid is anchored to the window's left edge, the bag grid and
// the worn gear to its right edge.
export const GEOMETRY = {
  stash: { left: 23, top: 169, cell: 70, cols: 12, rows: 12 },
  bag: { fromRight: 862, top: 789, cell: 70.2, cols: 12, rows: 5 },
  worn: { fromRight: 858, top: 141, width: 832, height: 627 },
  // The stash tab buttons: the first spans x 282 to 358, each next one 80 px to the right, at y 128 to 162.
  tabs: { left: 282, width: 76, step: 80, top: 128, height: 34, most: 12 },
  // With more tabs than fit the row starts at the left,
  // behind a scroll arrow, and is ordered 1, 2, 3, 4 (plain), then the named special tabs, which are
  // green and brighter than any plain one. Only the four plain buttons are compared, and not by their
  // faces (an affinity mark and the scroll arrow's glow change those) but by the band just under
  // them: the open tab joins the panel there (66 to 67) where the others show a dark line (31 to 32).
  // Bodies span x 66 to 130, each next one 80 px to the right (measured with each tab open).
  tabRow: { left: 70, width: 56, step: 80, top: 159, height: 3, plain: 4 },
  // The left panel (stash or any other window): its top frame runs along y 3 from x 2 to 885.
  leftPanel: { top: 3, right: 885 },
  rightPanel: { top: 3, fromRight: 885 },
  // The stash's Highlight Items box has the same shape as a tooltip header, at a fixed place.
  searchBox: { left: 547, right: 865, top: 1175 },
};

// One letter per cell: 'i' holds an item (blue or red background), 'h' is the item under the
// pointer (green), '.' is empty, '#' is hidden under the tooltip, '?' could not be told.
// 'o' is the item under the pointer when its requirements are not met: its red background and the
// green hover light mix to olive (measured (29, 29, 2) and (29, 36, 9)).
export const CELL = { item: 'i', hovered: 'h', hoveredUnmet: 'o', empty: '.', hidden: '#', unclear: '?' };

const luma = (rgb, i) => (rgb[i] * 3 + rgb[i + 1] * 6 + rgb[i + 2]) / 10;

export function lumaPlane(img) {
  const L = new Float32Array(img.w * img.h);
  for (let p = 0, i = 0; p < L.length; p++, i += 3) L[p] = luma(img.rgb, i);
  return L;
}

// Long straight horizontal edges: runs of at least `min` pixels where every pixel differs from the
// one two rows above by more than 18 in the same direction. Tooltip headers, panel frames and
// grid borders show up as these.
export function horizontalEdges(img, min, L = lumaPlane(img)) {
  const { w, h } = img;
  const runs = [];
  for (let y = 3; y < h; y++) {
    let start = -1;
    let sign = 0;
    for (let x = 0; x <= w; x++) {
      const d = x < w ? L[y * w + x] - L[(y - 2) * w + x] : 0;
      const s = d > 18 ? 1 : d < -18 ? -1 : 0;
      if (s !== 0 && s === sign) continue;
      if (start >= 0 && x - start >= min) runs.push({ y, x0: start, x1: x, sign });
      start = s ? x : -1;
      sign = s;
    }
  }
  return runs;
}

const scaleOf = (img) => img.h / BASE_H;

// The grids' places in this picture, scaled from the measured ones.
export function gridsOf(img) {
  const s = scaleOf(img);
  const g = GEOMETRY;
  return {
    stash: { x: g.stash.left * s, y: g.stash.top * s, cell: g.stash.cell * s, cols: g.stash.cols, rows: g.stash.rows },
    bag: { x: img.w - g.bag.fromRight * s, y: g.bag.top * s, cell: g.bag.cell * s, cols: g.bag.cols, rows: g.bag.rows },
    worn: { x: img.w - g.worn.fromRight * s, y: g.worn.top * s, w: g.worn.width * s, h: g.worn.height * s },
  };
}

// Runs near a height that together cover most of a width: a panel frame or a grid's border (a
// small window such as the key hints can break the line in two).
// `over` are the tooltips' boxes: the part of the line a tooltip is drawn over cannot be seen, so
// it does not count against the line (a tooltip opening across a grid's border hides most of it).
// `share` is how much of the line must be seen.
function spans(runs, y, x0, x1, slack, over = [], share = 0.7) {
  const covered = new Uint8Array(Math.max(1, Math.round(x1 - x0)));
  for (const r of runs) {
    if (Math.abs(r.y - y) > slack) continue;
    for (let x = Math.max(r.x0, x0); x < Math.min(r.x1, x1); x++) covered[Math.round(x - x0)] = 1;
  }
  for (const b of over) {
    if (y < b.y0 - slack || y > b.y1 + slack) continue;
    for (let x = Math.max(Math.round(b.x0), x0); x < Math.min(b.x1, x1); x++) covered[Math.round(x - x0)] = 1;
  }
  return covered.reduce((a, b) => a + b, 0) >= covered.length * share;
}

// The colour of one cell, from the median of a ring 3 to 7 px inside its border (the item's picture
// sits in the middle and is left out).
export function cellColour(img, x0, y0, size) {
  const e = Math.round(size);
  const xs = [];
  const add = (x, y) => { const i = (Math.round(y) * img.w + Math.round(x)) * 3; xs.push([img.rgb[i], img.rgb[i + 1], img.rgb[i + 2]]); };
  const inset = Math.max(2, Math.round(3 * size / 70));
  const depth = Math.max(3, Math.round(5 * size / 70));
  for (let k = inset; k < inset + depth; k++) {
    for (let t = k; t < e - k; t += 2) { add(x0 + t, y0 + k); add(x0 + t, y0 + e - 1 - k); add(x0 + k, y0 + t); add(x0 + e - 1 - k, y0 + t); }
  }
  const med = (c) => { const v = xs.map((p) => p[c]).sort((a, b) => a - b); return v[v.length >> 1]; };
  return [med(0), med(1), med(2)];
}

// What one cell's colour means. Measured: an item's cell is about (3, 3, 28) (blue) or red when its
// requirements are not met; the hovered item's cells about (3, 29, 2); an empty cell about (3, 3, 3).
export function classify([r, g, b]) {
  if (r >= 18 && g >= 18 && Math.abs(r - g) <= 12 && b < Math.min(r, g) - 12) return CELL.hoveredUnmet;
  if (b >= 18 && b > r + 12 && b > g + 8) return CELL.item;
  if (r >= 18 && r > b + 12 && r > g + 8) return CELL.item;
  if (g >= 18 && g > r + 12 && g > b + 12) return CELL.hovered;
  if (Math.max(r, g, b) <= 9) return CELL.empty;
  return CELL.unclear;
}

const overlaps = (ax, ay, aw, ah, box) => box && ax < box.x1 && ax + aw > box.x0 && ay < box.y1 && ay + ah > box.y0;

// An empty cell in plain view is never darker than this (measured: 3 or 4 in every one of 2,300
// empty cells of the stash and the bag). A darker cell lies under something drawn over the grid.
const DARKEST_EMPTY = 3;

// One grid's cells as rows of letters. Cells under the tooltip are hidden.
//
// A tooltip the game is still opening darkens the grid under all of its final size before its
// frame and text are drawn, so it is larger than the tooltip that was found, or no tooltip was
// found at all. Item cells under it read as black. They are not empty: every cell that reads empty
// inside the block of too-dark cells (and one cell around it) is hidden, not empty.
export function readGrid(img, grid, boxes = []) {
  const cells = [];
  const dark = [];
  for (let r = 0; r < grid.rows; r++) {
    cells.push([]);
    for (let c = 0; c < grid.cols; c++) {
      const x = grid.x + c * grid.cell;
      const y = grid.y + r * grid.cell;
      if (boxes.some((b) => overlaps(x, y, grid.cell, grid.cell, b))) { cells[r].push(CELL.hidden); continue; }
      const colour = cellColour(img, x, y, grid.cell);
      if (Math.max(...colour) < DARKEST_EMPTY) dark.push([r, c]);
      cells[r].push(classify(colour));
    }
  }
  if (dark.length >= 2) {
    const [r0, r1] = [Math.min(...dark.map((d) => d[0])) - 1, Math.max(...dark.map((d) => d[0])) + 1];
    const [c0, c1] = [Math.min(...dark.map((d) => d[1])) - 1, Math.max(...dark.map((d) => d[1])) + 1];
    for (let r = Math.max(0, r0); r <= Math.min(grid.rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(grid.cols - 1, c1); c++) if (cells[r][c] === CELL.empty) cells[r][c] = CELL.hidden;
  }
  return cells.map((line) => line.join(''));
}

// The open stash tab: the button drawn brighter than the others. Returns its place, counted from 1
// (the game numbers tabs 1, 2, 3 ... unless they were renamed), or null when none stands out.
export function openTab(img) {
  const s = scaleOf(img);
  // The long row first: one of the four plain buttons clearly joined to the panel under it.
  const r = GEOMETRY.tabRow;
  const rowMeans = [];
  for (let i = 0; i < r.plain; i++) {
    const x0 = Math.round((r.left + i * r.step) * s);
    const x1 = Math.round((r.left + i * r.step + r.width) * s);
    let sum = 0;
    let n = 0;
    for (let y = Math.round(r.top * s); y < Math.round((r.top + r.height) * s); y++) for (let x = x0; x < x1; x++) { sum += luma(img.rgb, (y * img.w + x) * 3); n++; }
    rowMeans.push(sum / n);
  }
  if (rowMeans.every((m) => m >= 20)) {
    const sortedRow = [...rowMeans].sort((a, b) => a - b);
    if (sortedRow[3] - sortedRow[2] >= 20) return rowMeans.indexOf(sortedRow[3]) + 1;
    // The long row with none of the four plain tabs joined to the panel: another tab is open, or the
    // row is scrolled. Never the short row's reading, which counted a scrolled row's buttons as tab 6.
    return null;
  }
  const t = GEOMETRY.tabs;
  const means = [];
  for (let i = 0; i < t.most; i++) {
    const x0 = Math.round((t.left + i * t.step) * s);
    const x1 = Math.round((t.left + i * t.step + t.width) * s);
    if (x1 >= img.w) break;
    let sum = 0;
    let n = 0;
    for (let y = Math.round(t.top * s); y < Math.round((t.top + t.height) * s); y++) for (let x = x0; x < x1; x++) { sum += luma(img.rgb, (y * img.w + x) * 3); n++; }
    means.push(sum / n);
  }
  // Buttons are mid-grey (about 42); the open one about 55; past the last button the panel is dark.
  const buttons = [];
  for (const m of means) { if (m < 30) break; buttons.push(m); }
  if (buttons.length < 2) return null;
  const sorted = [...buttons].sort((a, b) => a - b);
  const top = sorted[sorted.length - 1];
  const next = sorted[sorted.length - 2];
  if (top - next < 7) return null;
  return buttons.indexOf(top) + 1;
}

// The item tooltips: a header (two long, matching horizontal lines 30 to 110 px apart at 1440)
// with a dimmed body under it. The body's bottom is the row where the dimmed picture behind it
// gives way to the undimmed one.
export function findTooltips(img, runs, L) {
  const s = scaleOf(img);
  const sb = GEOMETRY.searchBox;
  const near = (a, b, d) => Math.abs(a - b) <= d;
  const found = [];
  const candidates = runs.filter((r) => r.x1 - r.x0 >= 200 * s);
  for (const top of candidates) {
    for (const bot of candidates) {
      const gap = bot.y - top.y;
      if (gap < 30 * s || gap > 110 * s) continue;
      if (!near(top.x0, bot.x0, 8 * s) || !near(top.x1, bot.x1, 8 * s)) continue;
      const box = { x0: Math.min(top.x0, bot.x0), x1: Math.max(top.x1, bot.x1), y0: top.y, headerBottom: bot.y };
      if (near(box.x0, sb.left * s, 10 * s) && near(box.x1, sb.right * s, 10 * s) && near(box.y0, sb.top * s, 12 * s)) continue;
      // The same header seen again (its inner frame lines, or neighbouring rows) widens the one found.
      const same = found.find((f) => near(f.x0, box.x0, 24 * s) && near(f.x1, box.x1, 24 * s) && Math.abs(f.y0 - box.y0) < 30 * s);
      if (same) {
        Object.assign(same, { x0: Math.min(same.x0, box.x0), x1: Math.max(same.x1, box.x1), y0: Math.min(same.y0, box.y0), headerBottom: Math.max(same.headerBottom, box.headerBottom) });
        continue;
      }
      found.push(box);
    }
  }
  const tips = [];
  for (const t of found) {
    // The header's inside is mostly dark, with the title in it.
    const mid = Math.round((t.y0 + t.headerBottom) / 2);
    let dark = 0;
    let n = 0;
    for (let x = Math.round(t.x0); x < t.x1; x += 2) { n++; if (L[mid * img.w + x] < 60) dark++; }
    if (dark < n * 0.5) continue;
    const bottom = bodyBottom(img, L, t);
    if (!bottom) continue;
    tips.push({ x0: t.x0, x1: t.x1, y0: t.y0, headerBottom: t.headerBottom, y1: bottom.y, bottomBy: bottom.by });
  }
  // Panel frames can pair up too: a tooltip's header is never one of the fixed frames, which
  // reach the window's edges or sit on the grids' borders.
  // A header inside another tooltip's body is a line of that tooltip, not a tooltip of its own.
  const inside = (t, o) => t !== o && t.x0 >= o.x0 && t.x1 <= o.x1 && t.y0 > o.headerBottom && t.y0 < o.y1;
  return tips.filter((t) => !(t.x0 < 30 * s && t.x1 > 840 * s) && !(t.x1 > img.w - 30 * s && t.x0 < img.w - 840 * s))
    .filter((t, _, all) => !all.some((o) => inside(t, o)));
}

// Where the tooltip's body ends. Inside it the scene shows dimmed to about a third; below it the
// scene shows at full strength. The test is made on the body's side margins (26 px at 1440), where
// the tooltip never draws text, so a line of text cannot pass for the edge. Where the scene below
// is too dark to show the change (an empty grid), the body ends after its last line of text: no
// bright pixel for 50 px. Returns null when the rows under the header are not a dark body.
function bodyBottom(img, L, t) {
  const { w, h } = img;
  const s = scaleOf(img);
  const x0 = Math.round(t.x0 + 4 * s);
  const x1 = Math.round(t.x1 - 4 * s);
  const m = Math.round(26 * s);
  const margins = [];
  for (let x = Math.round(t.x0 + 3 * s); x < t.x0 + m; x++) margins.push(x);
  for (let x = Math.round(t.x1 - m); x < t.x1 - 3 * s; x++) margins.push(x);
  const start = Math.round(t.headerBottom + 12 * s);
  const darkRow = (y) => { let d = 0; let n = 0; for (let x = x0; x < x1; x += 3) { n++; if (L[y * w + x] < 40) d++; } return d / n; };
  for (let y = start; y < Math.min(h, start + 10 * s); y++) if (darkRow(y) < 0.6) return null;
  const rises = (y) => {
    let eligible = 0;
    let rise = 0;
    for (const x of margins) {
      const above = L[(y - 2) * w + x];
      const below = L[(y + 2) * w + x];
      if (below >= 14) { eligible++; if (below > 1.8 * above + 4) rise++; }
    }
    return eligible >= margins.length * 0.3 && rise >= eligible * 0.7;
  };
  let lastText = start;
  for (let y = start + 4; y < h - 3; y++) {
    let bright = 0;
    for (let x = x0; x < x1; x += 2) if (L[y * w + x] > 120) bright++;
    if (bright >= 2) lastText = y;
    if (rises(y) && rises(y + 1)) return { y: y + 1, by: 'edge' };
    if (y - lastText > 50 * s) return { y: Math.min(h - 1, Math.round(lastText + 16 * s)), by: 'text' };
  }
  return { y: h - 1, by: 'window' };
}

// Which grid and cell a point falls in, or the worn gear, or nothing.
export function placeAt(grids, x, y) {
  for (const name of ['stash', 'bag']) {
    const g = grids[name];
    const c = Math.floor((x - g.x) / g.cell);
    const r = Math.floor((y - g.y) / g.cell);
    if (c >= 0 && c < g.cols && r >= 0 && r < g.rows) return { area: name, col: c, row: r };
  }
  const wn = grids.worn;
  if (x >= wn.x && x < wn.x + wn.w && y >= wn.y && y < wn.y + wn.h) return { area: 'worn' };
  return null;
}

// The hovered item's cells: every green cell, joined to its neighbours.
function hoveredCells(rows) {
  const cells = [];
  rows.forEach((line, r) => { for (let c = 0; c < line.length; c++) if (line[c] === CELL.hovered || line[c] === CELL.hoveredUnmet) cells.push({ row: r, col: c }); });
  return cells;
}

// Over an item in a grid's bottom row the game draws its key hints ("Ctrl: Quick Move") across the
// grid's bottom border, cutting the line there: half of that border is enough, beside the grid's
// top border and, for the stash, its tab strip.
const GRID_BOTTOM_SHARE = 0.5;

// Everything the picture shows, as plain data. `pointer` is where the picture's name says the
// pointer was (read just after the picture, so it can be off when the mouse was moving). `tabOf` says
// which plain tab is open (counted from 1, or null): by default the row's buttons (openTab), which only
// holds while tabs 1 to 4 keep their narrow numbered buttons; a caller can pass another reading.
export function analyse(img, pointer = null, { tabOf = openTab } = {}) {
  const L = lumaPlane(img);
  const s = scaleOf(img);
  const runs = horizontalEdges(img, Math.round(200 * s), L);
  const grids = gridsOf(img);
  const lp = GEOMETRY.leftPanel;
  const tooltips = findTooltips(img, runs, L);
  const boxes = tooltips.map((t) => ({ x0: t.x0, x1: t.x1, y0: t.y0, y1: t.y1 }));
  const leftPanel = spans(runs, lp.top * s, 2 * s, lp.right * s, 4 * s, boxes);
  const rightPanel = spans(runs, GEOMETRY.rightPanel.top * s, img.w - GEOMETRY.rightPanel.fromRight * s, img.w - 2 * s, 4 * s, boxes);
  const st = grids.stash;
  const stashGrid = leftPanel && spans(runs, st.y - 2 * s, st.x, st.x + st.cols * st.cell, 6 * s, boxes) && spans(runs, st.y + st.rows * st.cell + 3 * s, st.x, st.x + st.cols * st.cell, 6 * s, boxes, GRID_BOTTOM_SHARE);
  const bg = grids.bag;
  const bagGrid = rightPanel && spans(runs, bg.y + bg.rows * bg.cell, bg.x, bg.x + bg.cols * bg.cell, 6 * s, boxes, GRID_BOTTOM_SHARE);
  const tab = stashGrid ? tabOf(img) : null;
  const stashOpen = Boolean(stashGrid && tab);
  const stash = stashOpen ? readGrid(img, st, boxes) : null;
  const bag = bagGrid ? readGrid(img, bg, boxes) : null;
  // The item under the pointer: the green cells, else the pointer's place from the picture's name.
  let hovered = null;
  for (const [area, rows] of [['stash', stash], ['bag', bag]]) {
    const cells = rows ? hoveredCells(rows) : [];
    if (cells.length) hovered = { area, cells, by: 'highlight', tab: area === 'stash' ? tab : null };
  }
  if (!hovered && pointer) {
    const p = placeAt(grids, pointer.x, pointer.y);
    if (p?.area === 'worn' && rightPanel) hovered = { area: 'worn', by: 'pointer' };
    else if (p && ((p.area === 'stash' && stash) || (p.area === 'bag' && bag))) hovered = { area: p.area, cells: [{ row: p.row, col: p.col }], by: 'pointer', tab: p.area === 'stash' ? tab : null };
  }
  const left = stashOpen ? 'stash' : leftPanel ? 'other' : 'none';
  return {
    size: { w: img.w, h: img.h },
    left, // which window is open on the left: the stash, another window (a vendor, say), or none
    stashGrid: Boolean(stashGrid), // a 12 by 12 stash grid is on screen, whichever tab it is
    inventoryOpen: Boolean(bagGrid),
    tab,
    stash,
    bag,
    tooltips,
    hovered,
    // Nothing of use: no stash, no bag and no tooltip.
    useful: Boolean(stashOpen || bagGrid || tooltips.length),
  };
}

// Counts of what a grid shows: cells holding items, empty, and not seen.
export function gridCounts(rows) {
  if (!rows) return null;
  const all = rows.join('');
  const count = (ch) => [...all].filter((c) => c === ch).length;
  return { filled: count(CELL.item) + count(CELL.hovered) + count(CELL.hoveredUnmet), empty: count(CELL.empty), unseen: count(CELL.hidden) + count(CELL.unclear) };
}
