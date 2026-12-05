// The build guides the companion knows, and which one a character follows.
//
// Each guide is a folder guide/builds/<slug>/ holding build.json (the guide as data, made by
// tools/import-mobalytics.mjs) and, optionally, notes.json (the rules its author gave in words).
// A character follows the guide pinned for it, else the one guide written for its class, else
// none, and then gets only the general checks.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { guideFits, withDefaults } from './advisor.mjs';

export const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;

const tag = (build, name) => (build?.source?.tags || []).find((t) => t.startsWith(`${name}: `))?.slice(name.length + 2) || null;

// Reads every guide folder under each of the given folders, sorted by slug. A guide marked as a
// test fixture (source.fixture) is read only when fixtures are allowed, which is test mode alone.
export function loadGuides(dirs, { fixtures = false, log = () => {} } = {}) {
  const found = new Map();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const slug of readdirSync(dir).sort()) {
      const folder = join(dir, slug);
      const file = join(folder, 'build.json');
      if (!statSync(folder).isDirectory() || !existsSync(file)) continue;
      if (!SLUG.test(slug)) { log(`guide folder skipped, its name is not a slug: ${folder}`); continue; }
      if (found.has(slug)) { log(`guide folder skipped, ${slug} is already loaded from ${found.get(slug).dir}`); continue; }
      const build = JSON.parse(readFileSync(file, 'utf8'));
      if (build.source?.fixture && !fixtures) { log(`test fixture guide skipped outside test mode: ${folder}`); continue; }
      const notesFile = join(folder, 'notes.json');
      const hasNotes = existsSync(notesFile);
      found.set(slug, { slug, dir: folder, build, notes: withDefaults(hasNotes ? JSON.parse(readFileSync(notesFile, 'utf8')) : null), hasNotes });
    }
  }
  return [...found.values()].sort((a, b) => (a.slug < b.slug ? -1 : 1));
}

// What the page and the state say about a guide.
export function describeGuide(g) {
  if (!g) return null;
  const s = g.build.source || {};
  return {
    slug: g.slug, name: s.name, author: s.author, url: s.url, video: s.video || null, updatedAt: s.updatedAt || null,
    class: tag(g.build, 'class'), ascendancy: tag(g.build, 'ascendancy'), patch: tag(g.build, 'patch'),
    hasNotes: g.hasNotes, fixture: !!s.fixture,
  };
}

// The guide a character follows: { guide, why: 'pinned' | 'fits' | 'none', reason }.
export function chooseGuide(guides, character, pins = {}) {
  if (!character) return { guide: null, why: 'none', reason: 'No character is synced yet.' };
  const pinned = pins[character.name];
  if (pinned) {
    const g = guides.find((x) => x.slug === pinned);
    if (g) return { guide: g, why: 'pinned', reason: `You chose ${g.build.source.name} for ${character.name}.` };
  }
  const lost = pinned ? `The guide chosen for ${character.name} (${pinned}) is no longer here. ` : '';
  let fitting = guides.filter((g) => guideFits(g.build, character));
  // Two guides for the same class: the one for the character's ascendancy, if only one is.
  if (fitting.length > 1) {
    const asc = fitting.filter((g) => tag(g.build, 'ascendancy') === character.ascendancy);
    if (asc.length) fitting = asc;
  }
  if (fitting.length === 1) return { guide: fitting[0], why: 'fits', reason: `${lost}${fitting[0].build.source.name} is the guide written for the ${character.ascendancy || character.class}.` };
  if (fitting.length > 1) return { guide: null, why: 'none', reason: `${lost}${fitting.length} guides are written for the ${character.ascendancy || character.class}: choose one.` };
  return { guide: null, why: 'none', reason: `${lost}No guide here is written for the ${character.class}.` };
}
