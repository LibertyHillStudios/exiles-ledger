// The page's art. It is Grinding Gear Games' art, shown on the player's own computer, and none
// of it is kept in the repository: tools/build-art.mjs builds the folder from the player's own
// Path of Building install. Two kinds of picture can be added to it the first time something
// needs them, when the settings allow it (art.fetch, off unless turned on):
//   - an item's or gem's full-size art (the game's own icon address is a quarter of the size)
//   - a skill's preview clip, the one the game shows on the gem
// Both come from poe2db.tw, one request at a time, and each is asked for once.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { request, testMode } from './outside.mjs';

// In test mode the art already on disk is served and nothing is fetched or written: a picture
// that is not there yet answers "not found".
export const artDir = process.env.POE2_COMPANION_ART || join(homedir(), '.local/share/poe2-companion/art');
const UA = 'exiles-ledger/1.0';
// Whether pictures that are not on disk yet may be fetched (the settings' art.fetch).
let fetching = false;
export const allowFetch = (on) => { fetching = Boolean(on); };
const missFile = join(artDir, 'misses.json');
const misses = new Set(existsSync(missFile) ? JSON.parse(readFileSync(missFile, 'utf8')) : []);
const miss = (key) => { if (testMode) return; misses.add(key); mkdirSync(artDir, { recursive: true }); writeFileSync(missFile, JSON.stringify([...misses])); };

let line = Promise.resolve();
const inTurn = (job) => { const p = line.then(job, job); line = p.then(() => new Promise((r) => setTimeout(r, 400)), () => {}); return p; };

// GGG's icon address carries the art's own path: .../gen/image/<base64 of [25,14,{"f":"2DItems/..."}]>/...
export function artPath(iconUrl) {
  try {
    const seg = String(iconUrl).split('/gen/image/')[1].split('/')[0];
    const info = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8'))[2];
    const path = info.f || info.k;
    return path && /^[A-Za-z0-9_/-]+$/.test(path) ? { path, w: info.w || 1, h: info.h || 1 } : null;
  } catch { return null; }
}

// Full-size art for one path under the game's Art folder, fetched once and kept.
export function gameArt(path) {
  if (!/^[A-Za-z0-9_/-]+$/.test(path)) return Promise.resolve(null);
  const file = join(artDir, 'game', `${path}.webp`);
  if (existsSync(file)) return Promise.resolve(file);
  if (testMode || !fetching || misses.has(`game:${path}`)) return Promise.resolve(null);
  return inTurn(async () => {
    if (existsSync(file)) return file;
    try {
      const res = await request(`https://cdn.poe2db.tw/image/Art/${path}.webp`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) { if (res.status === 404) miss(`game:${path}`); return null; }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return file;
    } catch { return null; }
  });
}

export const clipSlug = (skill) => skill.toLowerCase().replace(/[^a-z]+/g, '-');
export const hasClip = (skill) => existsSync(join(artDir, 'skills', `${clipSlug(skill)}.webm`));

// A skill's preview clip, looked up once on its poe2db page.
export function fetchClip(skill) {
  const file = join(artDir, 'skills', `${clipSlug(skill)}.webm`);
  if (testMode || !fetching || existsSync(file) || misses.has(`clip:${skill}`)) return Promise.resolve(existsSync(file));
  return inTurn(async () => {
    try {
      const page = await request(`https://poe2db.tw/us/${skill.replace(/ /g, '_')}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!page.ok) { if (page.status === 404) miss(`clip:${skill}`); return false; }
      const url = /https:\/\/cdn\.poe2db\.tw\/image\/Art\/Videos\/SkillTutorials\/[A-Za-z0-9_]+\.webm/.exec(await page.text())?.[0];
      if (!url) { miss(`clip:${skill}`); return false; }
      const video = await request(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(60000) });
      if (!video.ok) return false;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(await video.arrayBuffer()));
      return true;
    } catch { return false; }
  });
}

// An item copied in game says its name but not which picture it uses. Its poe2db page does.
const nameFile = join(artDir, 'names.json');
const names = existsSync(nameFile) ? JSON.parse(readFileSync(nameFile, 'utf8')) : {};
export function artByName(name) {
  const key = String(name || '').replace(/\s*\([^)]*\)$/, '').trim(); // without a note in brackets after it: "(Level 9)", "(life)"
  if (!key) return Promise.resolve(null);
  if (key in names) return Promise.resolve(names[key]);
  if (testMode || !fetching) return Promise.resolve(null);
  return inTurn(async () => {
    if (key in names) return names[key];
    try {
      const page = await request(`https://poe2db.tw/us/${encodeURIComponent(key.replace(/ /g, '_'))}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!page.ok && page.status !== 404) return null; // try again another time
      const path = page.ok ? /https:\/\/cdn\.poe2db\.tw\/image\/Art\/(2DItems\/[A-Za-z0-9_/]+)\.webp/.exec(await page.text())?.[1] : null;
      names[key] = path ? `/art/game/${path}.webp` : null;
      mkdirSync(artDir, { recursive: true });
      writeFileSync(nameFile, JSON.stringify(names));
      return names[key];
    } catch { return null; }
  });
}
