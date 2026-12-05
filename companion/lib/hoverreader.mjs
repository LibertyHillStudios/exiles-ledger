// Reads one Ctrl-press picture (tools/stash-snap.sh --hover): where the stash and bag grids are and
// which cells hold items (companion/lib/screen.mjs), which item the pointer was over, and the
// item's tooltip, read into the same item a Ctrl+C copy gives (companion/lib/tooltip.mjs).
//
// The cheapest reader goes first: tesseract on the tooltip alone, on this computer, at the lowest
// priority (about a third of a second). Only when a line it read fails the check against the game's
// wording does a model look at the same cut-out tooltip, through the claude command, as
// snapreader.mjs does. Lines still not matching the game's wording stay "not sure".
//
// Only the tooltip of an item over the player's stash, bag or worn gear is read: a vendor's stock, an item on
// the ground and an item another player linked in chat are not the player's. What is kept: the read item's
// lines (a line not near the game's own wording is kept only as "a line that could not be read", so
// nothing else that shows through a tooltip, such as chat, is ever written down) and the grids as
// rows of letters. No picture or cut-out is kept; the caller deletes the picture once read.
//
// In test mode nothing is run: a picture is read only from a saved answer beside it
// (hover-<time>.answer.json, the result of a real read).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { analyse, gridCounts } from './screen.mjs';
import { colourName, confirmNumbers, indexWording, itemFromRead, linesFromTsv, rarityOf, sectionsOf } from './tooltip.mjs';
import { run, start, testMode } from './outside.mjs';

// tools/stash-snap.sh names each Ctrl-press picture by its moment in UTC and the pointer's place.
export function hoverInfo(file) {
  const m = /hover-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-(\d{3})Z-x(-?\d+)-y(-?\d+)\.(?:jpg|png)$/.exec(file);
  if (!m) return null;
  return { at: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`, pointer: { x: Number(m[8]), y: Number(m[9]) } };
}

// Decodes any picture into { w, h, rgb } with ImageMagick (one run, at the lowest priority).
export async function decode(file) {
  const { stdout } = await run('nice', ['-n', '19', 'magick', file, '-depth', '8', 'ppm:-'], { encoding: 'buffer', maxBuffer: 80 * 1024 * 1024 });
  return fromPpm(stdout);
}

export function fromPpm(buf) {
  // P6, then width, height and the largest value, each after white space; then the bytes.
  let i = 0;
  const fields = [];
  while (fields.length < 4) {
    while (/\s/.test(String.fromCharCode(buf[i]))) i++;
    if (buf[i] === 35) { while (buf[i] !== 10) i++; continue; } // a comment line
    let s = '';
    while (!/\s/.test(String.fromCharCode(buf[i]))) s += String.fromCharCode(buf[i++]);
    fields.push(s);
  }
  if (fields[0] !== 'P6' || fields[3] !== '255') throw new Error('The picture did not decode to 8-bit colour.');
  const [w, h] = [Number(fields[1]), Number(fields[2])];
  return { w, h, rgb: buf.subarray(i + 1, i + 1 + w * h * 3) };
}

const luma = (rgb, i) => (rgb[i] * 3 + rgb[i + 1] * 6 + rgb[i + 2]) / 10;
const strongest = (rgb, i) => Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
// The tooltip's own text is bright in at least one colour (white, blue modifiers, red fire damage);
// the picture showing through its body, other players' chat included, is dimmed to about a third
// and stays under this in every colour.
const TEXT = 100;

// The tooltip cut out, with everything dimmer than its text set to black: { w, h, rgb }.
export function cutTooltip(img, t) {
  const x0 = Math.max(0, Math.round(t.x0));
  const y0 = Math.max(0, Math.round(t.y0));
  const w = Math.min(img.w, Math.round(t.x1)) - x0;
  const h = Math.min(img.h, Math.round(t.y1)) - y0;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * img.w + (x0 + x)) * 3;
      if (strongest(img.rgb, i) < TEXT) continue;
      const o = (y * w + x) * 3;
      rgb[o] = img.rgb[i]; rgb[o + 1] = img.rgb[i + 1]; rgb[o + 2] = img.rgb[i + 2];
    }
  }
  return { w, h, rgb, headerBottom: t.headerBottom - y0 };
}

// For tesseract: dark text on white, twice the size and smoothed (it reads the game's small type
// better so), each pixel as bright as its strongest colour so red and blue text read as well as
// white. The header's ornate ends are left out: they read as stray letters.
export function forReader(cut) {
  const w = cut.w * 2;
  const h = cut.h * 2;
  const v = (x, y) => {
    if (y < cut.headerBottom && (x < cut.w * 0.1 || x > cut.w * 0.9)) return 0;
    return strongest(cut.rgb, (y * cut.w + x) * 3);
  };
  const out = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, (y + 0.5) / 2 - 0.5);
    const y0 = Math.floor(fy);
    const y1 = Math.min(cut.h - 1, y0 + 1);
    const dy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, (x + 0.5) / 2 - 0.5);
      const x0 = Math.floor(fx);
      const x1 = Math.min(cut.w - 1, x0 + 1);
      const dx = fx - x0;
      const m = v(x0, y0) * (1 - dx) * (1 - dy) + v(x1, y0) * dx * (1 - dy) + v(x0, y1) * (1 - dx) * dy + v(x1, y1) * dx * dy;
      out[y * w + x] = 255 - Math.min(255, Math.max(0, Math.round((m - 40) * 1.4)));
    }
  }
  return Buffer.concat([Buffer.from(`P5\n${w} ${h}\n255\n`), out]);
}

export const toPpm = (cut) => Buffer.concat([Buffer.from(`P6\n${cut.w} ${cut.h}\n255\n`), Buffer.from(cut.rgb.buffer, cut.rgb.byteOffset, cut.rgb.byteLength)]);

// A short fingerprint of the tooltip's text pixels: the same tooltip seen twice gives the same one.
export function fingerprint(cut) {
  const gw = 48;
  const gh = Math.max(8, Math.round(48 * cut.h / cut.w));
  const bits = [];
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    let lit = 0;
    let n = 0;
    for (let y = Math.floor(gy * cut.h / gh); y < Math.floor((gy + 1) * cut.h / gh); y += 2) for (let x = Math.floor(gx * cut.w / gw); x < Math.floor((gx + 1) * cut.w / gw); x += 2) { n++; if (cut.rgb[(y * cut.w + x) * 3] || cut.rgb[(y * cut.w + x) * 3 + 2]) lit++; }
    bits.push(n && lit / n > 0.08 ? 1 : 0);
  }
  return `${cut.w}x${cut.h}:${createHash('sha256').update(bits.join('')).digest('hex').slice(0, 16)}`;
}

// The colour each read line is drawn in, from the cut-out's bright pixels under the line's box
// (tesseract's boxes are on the twice-sized picture).
function colourOfBox(cut, l) {
  let r = 0; let g = 0; let b = 0; let n = 0;
  for (let y = Math.floor(l.y0 / 2); y < Math.ceil(l.y1 / 2); y++) for (let x = Math.floor(l.x0 / 2); x < Math.ceil(l.x1 / 2); x++) {
    const i = (y * cut.w + x) * 3;
    if (strongest(cut.rgb, i) < 120) continue;
    r += cut.rgb[i]; g += cut.rgb[i + 1]; b += cut.rgb[i + 2]; n++;
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}

// The game centres every line of a tooltip. A line read off the centre is something under the
// tooltip's edge (item pictures in a grid below it), and so is everything after it.
export function centred(lines, width) {
  const out = [];
  for (const l of lines) {
    const middle = (l.x0 + l.x1) / 4;
    if (Math.abs(middle - width / 2) > Math.max(12, width * 0.06)) break;
    out.push(l);
  }
  return out;
}

// What tesseract read, as the reader's sections. The title's colour is the colour of the header's
// lines of text.
export function readFromTsv(tsv, cut) {
  const lines = centred(linesFromTsv(tsv).filter((l) => /[a-z0-9]/i.test(l.text)), cut.w).map((l) => ({ ...l, rgb: colourOfBox(cut, l) })).map((l) => ({ ...l, colour: colourName(l.rgb) }));
  const { header, sections } = sectionsOf(lines, cut.headerBottom * 2);
  // Ornaments of a rare or unique header can read as stray letters: a header line keeps only words
  // of two or more letters.
  const names = header.map((l) => l.text.split(/\s+/).filter((w) => /^[a-z'-]{2,}$/i.test(w)).join(' ')).filter(Boolean);
  const title = header.length ? header.map((l) => l.rgb).reduce((a, b) => a.map((v, i) => v + b[i] / header.length), [0, 0, 0]) : [0, 0, 0];
  // The header as read, with its numbers (an uncut gem's level is in its title).
  const numbers = header.map((l) => l.numberConf).filter((c) => c !== null);
  return { rarity: rarityOf(title), header: names, title: header.map((l) => l.text).join(' '), titleNumberConf: numbers.length ? Math.min(...numbers) : null, sections: sections.map((sec) => sec.map((l) => ({ text: l.text, colour: l.colour, numberConf: l.numberConf }))) };
}

const MODEL_RULES = `You read one picture: the tooltip of one item from the game Path of Exile 2, cut out of a screenshot, with everything that is not the tooltip's own text blacked out. Report exactly what it says, as one JSON object and nothing else.

Keys:
- "header": the lines in the header at the top (the item's name; a rare or unique item has two lines, its name then its base), as a list of strings.
- "titleColour": the colour of the header text: "white", "blue", "yellow", "orange" or "other".
- "sections": the lines under the header, as a list of sections in order; a section is a list of {"text": the line exactly as written, "colour": "blue", "white", "grey", "red", "gold" or "other"}. Start a new section where the tooltip leaves a wider gap or draws a separator line.

Copy each line's words and numbers exactly as they appear; write words in normal case (the game draws them in small capitals). Never add a line that is not in the picture, never complete a line that is cut off, and never guess a number you cannot see: put "?" in its place. Output the JSON object only, with no code fence.`;

const RARITY_BY_COLOUR = { white: 'Normal', blue: 'Magic', yellow: 'Rare', orange: 'Unique' };

// The model's answer (its text, or the object already read from it), checked into the reader's
// sections. Every line is marked as the model's: it comes with no confidence of its own.
export function readFromModel(text) {
  let a = text;
  if (!a || typeof a !== 'object') {
    const s = String(text || '');
    const from = s.indexOf('{');
    const to = s.lastIndexOf('}');
    if (from < 0 || to < from) throw new Error('The answer held no JSON object.');
    a = JSON.parse(s.slice(from, to + 1));
  }
  const str = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  return {
    rarity: RARITY_BY_COLOUR[a.titleColour] || null,
    header: Array.isArray(a.header) ? a.header.map(str).filter(Boolean).slice(0, 3) : [],
    sections: Array.isArray(a.sections) ? a.sections.filter(Array.isArray).slice(0, 20).map((sec) => sec.slice(0, 30).map((l) => ({ text: str(l?.text), colour: str(l?.colour) || 'other', by: 'model' })).filter((l) => l.text && !l.text.includes('?'))) : [],
  };
}

// Runs the claude command on the cut-out tooltip. Resolves { read, usage }.
function askModel(config, pngFile) {
  const p = config.hover;
  return new Promise((resolve, reject) => {
    mkdirSync(config.ask.cwd, { recursive: true });
    // The model is given the picture's folder and a tool to read files, nothing else.
    const args = ['-n', '19', config.ask.command, '-p', '--model', p.model, '--tools', 'Read', '--allowedTools', 'Read', '--add-dir', dirname(pngFile), '--no-session-persistence', '--disable-slash-commands', '--strict-mcp-config', '--system-prompt', MODEL_RULES, '--output-format', 'json'];
    const child = start('nice', args, { cwd: config.ask.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`No answer within ${p.timeoutSeconds} seconds.`)); }, p.timeoutSeconds * 1000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error((err || out || `claude exited with ${code}`).trim().slice(0, 400))); return; }
      try {
        const j = JSON.parse(out);
        const u = j.usage || {};
        resolve({ read: readFromModel(j.result), usage: { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens || 0, costUsd: j.total_cost_usd ?? null } });
      } catch (e) { reject(e); }
    });
    child.stdin.end(`Read the tooltip picture at ${pngFile} and report what it says.`);
  });
}

let wording = null;
export function wordingIndex(file) {
  if (!wording) {
    // The names of the items told by name alone sit beside the wording.
    const names = join(dirname(file), 'stackables.json');
    wording = indexWording(JSON.parse(readFileSync(file, 'utf8')), existsSync(names) ? JSON.parse(readFileSync(names, 'utf8')).items : {});
  }
  return wording;
}

// Reads one Ctrl-press picture. `work` is a folder for the reader's own short-lived files. Resolves the record the stash inventory keeps:
// { at, pointer, left, inventoryOpen, tab, stash, bag, hovered, tooltip, fingerprint, read }.
// `known(fingerprint, hovered)` returns an earlier read of the same tooltip at the same cell.
// The places whose items are the player's own.
const OWN = ['stash', 'bag', 'worn'];

export async function readHover(config, file, { work, wordingFile, known = () => null, useModel = true, forceModel = false, early = null }) {
  const info = hoverInfo(file);
  if (testMode) {
    const saved = file.replace(/\.(?:jpg|png)$/, '.answer.json');
    // A test copy answers from a saved read, and says the square first as the real reader does.
    if (existsSync(saved)) { const answer = JSON.parse(readFileSync(saved, 'utf8')); if (answer.hovered?.cells?.length) early?.({ at: answer.at || info?.at || null, hovered: answer.hovered, tab: answer.tab ?? null, ms: 0 }); return answer; }
    throw new Error('Test mode reads no picture: no program is ever run.');
  }
  const began = Date.now();
  const img = await decode(file);
  const seen = analyse(img, info?.pointer);
  const record = {
    at: info?.at || null, pointer: info?.pointer || null, size: seen.size, left: seen.left, inventoryOpen: seen.inventoryOpen, tab: seen.tab,
    stash: seen.stash, bag: seen.bag, hovered: seen.hovered, counts: { stash: gridCounts(seen.stash), bag: gridCounts(seen.bag) },
    tooltip: seen.tooltips.length === 1 ? 'one' : seen.tooltips.length ? 'several' : 'none', useful: seen.useful, read: null,
  };
  // Two tooltips (an item and the one it is compared with) cannot be told apart: none is read.
  if (seen.tooltips.length !== 1) { record.read = seen.tooltips.length ? { status: 'not read', why: 'Two tooltips were on screen, so which item was under the pointer is not known.' } : null; record.ms = Date.now() - began; return record; }
  if (!OWN.includes(seen.hovered?.area)) {
    record.read = { status: 'not read', why: 'The pointer was not over your stash, bag or worn gear (a vendor, an item on the ground or one linked in chat), so the item is not yours to keep.' };
    record.ms = Date.now() - began;
    return record;
  }
  // The square under the pointer is known from the grids alone: it is handed over now, before the
  // tooltip's text is read, so the page can show the item it already knows there without waiting.
  early?.({ at: record.at, hovered: record.hovered, tab: record.tab, ms: Date.now() - began });
  const cut = cutTooltip(img, seen.tooltips[0]);
  record.fingerprint = fingerprint(cut);
  const earlier = known(record.fingerprint, record.hovered);
  if (earlier) { record.read = { ...earlier, reused: true }; record.ms = Date.now() - began; return record; }
  mkdirSync(work, { recursive: true });
  const stem = join(work, `t-${process.pid}-${Date.now()}`);
  try {
    writeFileSync(`${stem}.pgm`, forReader(cut));
    const t0 = Date.now();
    // One core at the lowest priority: tesseract would otherwise spread over every core.
    let stdout;
    try {
      ({ stdout } = await run('nice', ['-n', '19', 'tesseract', `${stem}.pgm`, 'stdout', '--psm', '6', 'tsv'], { maxBuffer: 4 * 1024 * 1024, env: { ...process.env, OMP_THREAD_LIMIT: '1' } }));
    } catch (e) {
      // The grids are still worth keeping when the text reader cannot run.
      record.read = { status: 'not read', why: `The text reader did not run: ${String(e.message).slice(0, 160)}` };
      record.ms = Date.now() - began;
      return record;
    }
    const first = readFromTsv(stdout, cut);
    const index = wordingIndex(wordingFile);
    let item = itemFromRead(first, index);
    const read = { status: 'read', method: 'text reader', textReaderMs: Date.now() - t0, model: null };
    // A tooltip caught while opening holds nothing more for the model to read.
    if (useModel && !item.cutShort && (forceModel || !item.base || item.notSure)) {
      // The model looks at the same cut-out, in colour, as a PNG.
      writeFileSync(`${stem}.ppm`, toPpm(cut));
      await run('nice', ['-n', '19', 'magick', `${stem}.ppm`, `${stem}.png`]);
      const t1 = Date.now();
      try {
        const { read: second, usage } = await askModel(config, `${stem}.png`);
        // Three readings of the one tooltip: the text reader's, the text reader's with the numbers
        // the model read the same, and the model's own. The one with the fewest lines left not sure
        // is kept, the text reader's first where they tie.
        const both = itemFromRead(confirmNumbers(first, second), index);
        const other = itemFromRead(second, index);
        read.model = { ms: Date.now() - t1, ...usage, notSure: other.base ? other.notSure : null, text: other.text || null };
        if (both.base && (!item.base || both.notSure < item.notSure)) { item = both; read.method = 'text reader, numbers confirmed by the model'; }
        if (other.base && (!item.base || other.notSure < item.notSure)) { item = other; read.method = 'model (the text reader was not sure)'; }
      } catch (e) { read.model = { error: e.message.slice(0, 200) }; }
    }
    if (!item.base) { record.read = { ...read, status: 'not read', why: item.why || 'The tooltip could not be read.', ...(item.cutShort ? { cutShort: true, name: item.name } : {}) }; }
    else {
      // The description under the modifiers is the game's help text: not kept.
      record.read = { ...read, text: item.text, base: item.base, lines: item.lines.filter((l) => l.kind !== 'description'), notSure: item.notSure, ...(item.simple ? { kind: item.kind || 'uncut gem' } : {}) };
    }
  } finally {
    for (const ext of ['pgm', 'ppm', 'png']) rmSync(`${stem}.${ext}`, { force: true });
  }
  record.ms = Date.now() - began;
  return record;
}

// The grids of an arrow-key picture (tools/stash-snap.sh --turned): which tab is open and which
// cells of it and of the bag hold an item. In test mode it is read from a saved answer beside the
// picture (snap-<time>Z.grid.json).
export async function readGridOnly(file) {
  if (testMode) {
    const saved = file.replace(/\.png$/, '.grid.json');
    if (existsSync(saved)) return JSON.parse(readFileSync(saved, 'utf8'));
    throw new Error('Test mode reads no picture: no program is ever run.');
  }
  const seen = analyse(await decode(file));
  return { left: seen.left, tab: seen.tab, stash: seen.stash, bag: seen.bag, inventoryOpen: seen.inventoryOpen };
}
