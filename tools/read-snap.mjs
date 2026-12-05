#!/usr/bin/env node
// Reads one stash picture the way the companion does, and prints what was read. For trying the
// reader on a real picture: it runs the claude command once per picture named.
//
//   node tools/read-snap.mjs <picture.png> [...]
import { resolve } from 'node:path';
import { loadConfig } from '../companion/lib/config.mjs';
import { readPicture } from '../companion/lib/snapreader.mjs';

const files = process.argv.slice(2);
if (!files.length) { console.error('Name one or more pictures.'); process.exit(2); }
const config = loadConfig();
for (const f of files) {
  const began = Date.now();
  try { console.log(f, JSON.stringify(await readPicture(config, resolve(f))), `${((Date.now() - began) / 1000).toFixed(1)} s`); } catch (e) { console.log(f, 'FAILED:', e.message); }
}
