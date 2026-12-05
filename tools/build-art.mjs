#!/usr/bin/env node
// Builds the dashboard's art folder on this computer: the passive tree's own textures and the
// item tooltip frames that ship with Path of Building, any interface pictures the player has
// saved into <art>/../art-work/site (each class's sigil is site/class-icon-<class>.webp), and,
// with --videos, the skill preview clips on poe2db.tw. None of it is kept in the repository:
// it is Grinding Gear Games' art, shown only on the player's own computer.
// Usage: node tools/build-art.mjs [--videos]   (needs zstd, python3 and ImageMagick)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = homedir();
const pob = join(home, '.var/app/community.pathofbuilding.PathOfBuilding/data/RustyPathOfBuilding2');
const treeDir = join(pob, 'TreeData/0_5');
const out = join(home, '.local/share/poe2-companion/art');
const work = join(home, '.local/share/poe2-companion/art-work');
const tmp = join(work, 'tmp');
for (const d of [out, join(out, 'tree'), join(out, 'ui'), join(out, 'site'), join(out, 'skills'), tmp]) mkdirSync(d, { recursive: true });
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
const tree = JSON.parse(readFileSync(join(treeDir, 'tree.json'), 'utf8'));
const coords = tree.ddsCoords;

// One layer of a layered texture, as a PNG.
const opened = new Map();
function layer(file, index, png, resize) {
  if (!opened.has(file)) {
    const dds = join(tmp, file.replace('.zst', ''));
    sh('zstd', ['-dqf', join(treeDir, file), '-o', dds]);
    opened.set(file, dds);
  }
  const one = join(tmp, 'one.dds');
  sh('python3', ['-I', join(root, 'tools/dds-layer.py'), opened.get(file), String(index), one]);
  sh('magick', [one, ...(resize ? ['-resize', resize] : []), png]);
}
const find = (name) => { for (const [file, map] of Object.entries(coords)) if (name in map) return [file, map[name]]; return null; };

// Frames, sockets and backgrounds by the names the tree data gives them.
const pieces = {
  'frame-small': 'PSSkillFrame', 'frame-small-active': 'PSSkillFrameActive', 'frame-small-next': 'PSSkillFrameHighlighted',
  'frame-notable': 'NotableFrameUnallocated', 'frame-notable-active': 'NotableFrameAllocated', 'frame-notable-next': 'NotableFrameCanAllocate',
  'frame-keystone': 'KeystoneFrameUnallocated', 'frame-keystone-active': 'KeystoneFrameAllocated', 'frame-keystone-next': 'KeystoneFrameCanAllocate',
  'frame-jewel': 'JewelFrameUnallocated', 'frame-jewel-active': 'JewelFrameAllocated', 'frame-jewel-next': 'JewelFrameCanAllocate',
  'start': 'PSStartNodeBackgroundInactive', 'background': 'Background2',
  'jewel-sapphire': 'Sapphire', 'jewel-ruby': 'Ruby', 'jewel-emerald': 'Emerald',
};
for (const [name, key] of Object.entries(pieces)) {
  const at = find(key);
  if (!at) { console.log(`not in the tree data: ${key}`); continue; }
  layer(at[0], at[1], join(out, 'tree', `${name}.png`));
}
// The paintings the game shows for each class and ascendancy.
for (const c of tree.classes) {
  for (const n of [c.name, ...(c.ascendancies || []).map((a) => a.name)]) {
    const at = find(`Classes${n}`);
    if (at) layer(at[0], at[1], join(out, 'tree', `class-${n.toLowerCase().replace(/[^a-z]+/g, '-')}.webp`)); // full size, 1500 square
  }
}

// Node icons as two sheets (small nodes at 64, notables and keystones at 128) with a map.
const iconMap = {};
for (const [file, size, cols, name] of [['skills_64_64_BC1.dds.zst', 64, 16, 'icons-64'], ['skills_128_128_BC1.dds.zst', 128, 20, 'icons-128']]) {
  const entries = Object.entries(coords[file]).sort((a, b) => a[1] - b[1]);
  const files = [];
  for (const [icon, index] of entries) {
    const png = join(tmp, `${name}-${index}.png`);
    layer(file, index, png);
    files.push(png);
    iconMap[icon] = [name, ((index - 1) % cols) * size, Math.floor((index - 1) / cols) * size, size];
  }
  sh('magick', ['montage', ...files, '-tile', `${cols}x`, '-geometry', `${size}x${size}+0+0`, '-background', 'none', join(out, 'tree', `${name}.webp`)]);
  for (const f of files) rmSync(f);
}
writeFileSync(join(out, 'tree', 'icons.json'), JSON.stringify(iconMap));

// The links between nodes are drawn with the game's own line art.
for (const f of readdirSync(treeDir)) if (/^Character_orbit_(normal|intermediate|intermediateactive)[09]\.png$/.test(f)) copyFileSync(join(treeDir, f), join(out, 'tree', f));

// Item and passive tooltip frames.
for (const f of readdirSync(join(pob, 'Assets'))) if (/^(itemsheader|itemsseparator|(normal|notable|keystone|jewel|ascendancy)passiveheader|gemhover|icon_)/.test(f) && f.endsWith('.png')) copyFileSync(join(pob, 'Assets', f), join(out, 'ui', f));

// Interface pictures the player saved.
const site = join(work, 'site');
if (existsSync(site)) for (const f of readdirSync(site)) if (/\.(webp|png)$/.test(f) && f !== 'video-frame.png') copyFileSync(join(site, f), join(out, 'site', f.replace(/^.*__/, '')));
// Every class's sigil: site/class-icon-<class>.webp

// The game's skill preview clips, from poe2db.tw (one request a second, once).
if (process.argv.includes('--videos')) {
  // Every skill any guide in guide/builds/ uses.
  const builds = readdirSync(join(root, 'guide/builds')).filter((d) => existsSync(join(root, 'guide/builds', d, 'build.json'))).map((d) => JSON.parse(readFileSync(join(root, 'guide/builds', d, 'build.json'), 'utf8')));
  const names = new Set(builds.flatMap((build) => build.brackets.flatMap((b) => b.skills.gems.map((g) => g.skill))));
  const ua = 'exiles-ledger/1.0';
  for (const name of names) {
    const file = join(out, 'skills', `${name.toLowerCase().replace(/[^a-z]+/g, '-')}.webm`);
    if (existsSync(file)) continue;
    try {
      const page = await (await fetch(`https://poe2db.tw/us/${name.replace(/ /g, '_')}`, { headers: { 'user-agent': ua } })).text();
      const url = /https:\/\/cdn\.poe2db\.tw\/image\/Art\/Videos\/SkillTutorials\/[A-Za-z0-9_]+\.webm/.exec(page)?.[0];
      if (!url) { console.log(`no preview clip listed for ${name}`); continue; }
      const video = await fetch(url, { headers: { 'user-agent': ua } });
      if (!video.ok) { console.log(`${name}: ${video.status}`); continue; }
      writeFileSync(file, Buffer.from(await video.arrayBuffer()));
      console.log(`clip: ${name}`);
    } catch (e) { console.log(`${name}: ${e.message}`); }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
rmSync(tmp, { recursive: true, force: true });
console.log(`art written to ${out}`);
