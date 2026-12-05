#!/usr/bin/env node
// Reads pictures the way the companion does, and prints what was read: for trying the reader on
// real pictures. A Ctrl-press picture (hover-*.jpg) is read for its grids and its tooltip; an
// arrow-key picture (snap-*.png) for its grids only. The pictures are only read, never changed or
// removed. The model runs (one claude command) only when the text reader is not sure, or always
// with --model; never with --text-only.
//
//   node tools/read-hover.mjs [--text-only | --model] [--save] <picture> [...]
//
// --save writes each result beside its picture (hover-<time>.answer.json, snap-<time>.grid.json),
// the saved answers a test copy of the server reads instead of running anything. It refuses the
// live data folder.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig, repoRoot } from '../companion/lib/config.mjs';
import { readGridOnly, readHover } from '../companion/lib/hoverreader.mjs';

const args = process.argv.slice(2);
const textOnly = args.includes('--text-only');
const modelFirst = args.includes('--model');
const save = args.includes('--save');
const files = args.filter((a) => !a.startsWith('--')).map((f) => resolve(f));
if (!files.length) { console.error('Name one or more pictures.'); process.exit(2); }
const live = join(homedir(), '.local/share/poe2-companion/data');
if (save && files.some((f) => f.startsWith(live))) { console.error('--save never writes into the live data folder: copy the pictures elsewhere first.'); process.exit(2); }
const config = loadConfig();
const work = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-read-hover-'));
try {
  for (const f of files) {
    try {
      if (f.endsWith('.png')) {
        const grid = await readGridOnly(f);
        if (save) writeFileSync(f.replace(/\.png$/, '.grid.json'), JSON.stringify(grid));
        console.log(JSON.stringify({ file: f.split('/').pop(), ...grid }));
        continue;
      }
      const r = await readHover(config, f, { work, wordingFile: join(repoRoot, 'companion/data/wording.json'), useModel: !textOnly, forceModel: modelFirst });
      if (save) writeFileSync(f.replace(/\.jpg$/, '.answer.json'), JSON.stringify(r));
      console.log(JSON.stringify({ file: f.split('/').pop(), ms: r.ms, left: r.left, tab: r.tab, hovered: r.hovered, tooltip: r.tooltip, counts: r.counts, read: r.read }, null, 1));
    } catch (e) { console.log(f, 'FAILED:', e.message); }
  }
} finally { rmSync(work, { recursive: true, force: true }); }
