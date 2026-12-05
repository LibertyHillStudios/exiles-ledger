#!/usr/bin/env node
// Turns a Mobalytics build guide into one of this project's guides, guide/builds/<slug>/build.json.
//
//   node tools/import-mobalytics.mjs <document.json> [slug]
//   node tools/import-mobalytics.mjs <mobalytics build address> [slug]
//   node tools/import-mobalytics.mjs --console     prints the line that copies a guide's document
//
// Given an address, it opens the page in a browser window of its own with an empty profile (the
// program named by BROWSER, else the first of chromium, chromium-browser, google-chrome), reads
// the guide document the page embeds, and closes the window. The site may ask the window to show
// it is a person's; answer it there. Given a saved document, it reads that file: open the guide
// in any browser, run the line --console prints in the browser's console, and paste what it
// copied into a file.
// The slug defaults to the guide's own (the last part of its address). A notes.json already beside
// the build file is kept: it holds the guide's rules in words, and a guide works without one.
//
// The parsing is the pure function buildFromDocument, which the tests check against the shape of
// the guides already here.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SLUG } from '../companion/lib/guides.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The guide document, as the Mobalytics page holds it.
export const DOCUMENT_JS = "JSON.stringify(window.__PRELOADED_STATE__.poe2State.apollo.graphqlV2.queries.find((q) => q.queryKey[0] === 'ngf-ug-featured-document-page').state.data[0].game.documents.userGeneratedDocumentBySlug.data)";

const BUILD_URL = /^https:\/\/mobalytics\.gg\/poe-2\/builds\/([a-z0-9-]+)\/?(?:[?#].*)?$/;
export const slugFromUrl = (url) => BUILD_URL.exec(String(url))?.[1] || null;

// Rich text (Lexical) to plain paragraphs. Game terms the guide links are kept as their label.
function text(node) {
  if (!node) return '';
  if (Array.isArray(node)) return node.map(text).join('');
  switch (node.type) {
    case 'text': return node.text;
    case 'linebreak': return '\n';
    case 'static-data-widget': return node.label || node.id || '';
    case 'paragraph':
    case 'heading': return text(node.children) + '\n\n';
    case 'listitem': return '- ' + text(node.children) + '\n';
    case 'list': return text(node.children) + '\n';
    case 'builds': return '';
    default: return text(node.children);
  }
}
const rich = (value) => text(value?.value?.root ?? value?.root ?? null)
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

const slugId = (slug) => Number(String(slug).replace(/^node-/, ''));

function item(slot) {
  const it = slot?.commonItem;
  if (!it) return null;
  return {
    name: it.name,
    slug: it.slug,
    unique: !!it.isUnique,
    itemClass: it.itemClassSlug,
    mods: (it.explicitDescriptions || []).map((m) => m.description),
    stats: Object.fromEntries((it.stats || []).map((s) => [s.name, s.value])),
    runes: (slot.runes || []).map((r) => r?.name || r?.slug).filter(Boolean),
    tradeQuery: it.poe2TradeRequest?.query || null,
  };
}

function equipment(eq) {
  if (!eq) return { slots: {}, priority: [], weaponSet2Note: null };
  const slots = {
    weapon: item(eq.mainHand?.set1),
    weaponSet2: item(eq.mainHand?.set2),
    offHand: item(eq.offHand?.set1),
    offHandSet2: item(eq.offHand?.set2),
    helmet: item(eq.helmet),
    body: item(eq.body),
    gloves: item(eq.gloves),
    boots: item(eq.boots),
    belt: item(eq.belt),
    amulet: item(eq.amulet),
    ringLeft: item(eq.leftRing),
    ringRight: item(eq.rightRing),
    flask1: item(eq.flask1),
    flask2: item(eq.flask2),
    charm1: item(eq.charm1),
    charm2: item(eq.charm2),
    charm3: item(eq.charm3),
  };
  for (const k of Object.keys(slots)) if (!slots[k]) delete slots[k];
  const set2Skill = eq.mainHand?.set2?.providedSkill;
  return {
    slots,
    priority: (eq.priorityList || []).filter((p) => !p.isExcluded).map((p) => ({ slot: p.type, name: p.name, notes: p.notes || null })),
    weaponSet2Note: set2Skill ? 'Weapon set 2 is left empty of a weapon so a talisman skill can be used there.' : null,
  };
}

const gemName = (slug) => String(slug).split('-').map((p) => (/^(i|ii|iii|iv|v)$/.test(p) ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join(' ');

function skills(sg) {
  if (!sg) return { gems: [], priority: [], requirements: null };
  return {
    requirements: sg.gemRequirements || null,
    gems: (sg.gems || []).map((g) => ({
      skill: g.activeSkill?.name || gemName(g.activeSkill?.gemSlug),
      slug: g.activeSkill?.gemSlug,
      level: g.activeSkill?.level ?? null,
      weaponSet: g.weaponSet ?? g.grantedByWeaponSet ?? null,
      supports: (g.subSkills || []).map((s) => gemName(s.gemSlug)),
    })),
    priority: (sg.priorityGems || []).map((p) => ({ gem: p.name || gemName(p.gemSlug), on: p.parentActiveSkillGemSlug ? gemName(p.parentActiveSkillGemSlug) : null, type: p.gemType })),
  };
}

function passives(pt) {
  if (!pt) return { main: [], mainOrder: [], weaponSet1: [], weaponSet2: [], ascendancy: [], ascendancyOrder: [], attributes: {}, jewels: [] };
  const ids = (t) => (t?.selectedSlugs || []).map(slugId);
  const prio = (t) => (t?.priorityList || []).map((p) => ({ id: slugId(p.slug), name: p.name, type: p.type }));
  return {
    main: ids(pt.mainTree),
    mainOrder: prio(pt.mainTree),
    weaponSet1: ids(pt.set1Tree),
    weaponSet2: ids(pt.set2Tree),
    ascendancy: ids(pt.ascendancyTree),
    ascendancyOrder: prio(pt.ascendancyTree),
    attributes: Object.fromEntries((pt.attributeNodes || []).map((a) => [slugId(a.nodeSlug), a.attribute])),
    jewels: (pt.jewels || []).map((j) => ({ socket: slugId(j.nodeSlug), jewel: j.jewelSlug, unique: !!j.isUnique, mods: [...(j.prefixSlugs || []), ...(j.suffixSlugs || [])].filter(Boolean) })),
  };
}

// The whole guide document to this project's build file. Pure: no files, no network.
export function buildFromDocument(doc, importedAt = new Date().toISOString()) {
  const widgets = new Map(doc.content.map((w) => [w.id, w]));
  const variantsWidget = doc.content.find((w) => w.__typename === 'NgfDocumentCmWidgetContentVariantsV1');
  const variantData = new Map(doc.data.buildVariants.values.map((v) => [v.id, v]));

  // A bracket's title gives the levels it covers: "lvl 15-32", "lvl 52 Swap", "lvl 85", "Endgame".
  function levels(title, next) {
    const range = title.match(/(\d+)\s*-\s*(\d+)/);
    if (range) return { from: Number(range[1]), to: Number(range[2]) };
    const one = title.match(/(\d+)/);
    if (one) return { from: Number(one[1]), to: next ? next - 1 : Number(one[1]) };
    return null;
  }

  const titles = variantsWidget.data.childrenVariants.map((v) => v.title);
  const firstLevels = titles.map((t) => { const m = t.match(/(\d+)/); return m ? Number(m[1]) : null; });

  const brackets = variantsWidget.data.childrenVariants.map((v, i) => {
    const data = variantData.get(v.id);
    const kids = (v.childrenIds || []).map((id) => widgets.get(id)).filter(Boolean);
    const note = (type, key) => rich(kids.find((k) => k.__typename === type)?.data?.[key]);
    return {
      id: v.id === 'default-variant' ? '0' : v.id,
      title: v.title,
      levels: levels(v.title, firstLevels[i + 1]),
      summary: rich(v.description),
      equipment: { ...equipment(data?.equipment), notes: note('Poe2DocumentUgWidgetEquipmentV1', 'descriptionPoeEquipment') },
      skills: { ...skills(data?.skillGems), notes: note('Poe2DocumentUgWidgetSkillGemsV1', 'descriptionPoeSkillGems') },
      passives: { ...passives(data?.passiveTree), notes: note('Poe2DocumentUgWidgetPassiveTreeV1', 'descriptionPoe2PassiveTree') },
    };
  });

  const section = (title) => rich(doc.content.find((w) => w.__typename === 'NgfDocumentCmWidgetRichTextSimplifiedV2' && w.data.title === title)?.data?.simplifiedContent);
  const video = doc.content.find((w) => w.__typename === 'NgfDocumentCmWidgetVideoV2')?.data?.videoUrl || null;

  return {
    source: {
      name: doc.data.name,
      author: doc.author?.name,
      url: `https://mobalytics.gg/poe-2/builds/${doc.slugifiedName}`,
      video,
      documentVersion: doc.version,
      updatedAt: doc.updatedAt,
      importedAt,
      tags: (doc.tags?.data || []).map((t) => `${t.groupSlug}: ${t.name}`),
    },
    overview: section('Build Overview'),
    howItWorks: section('How it Works'),
    brackets,
    questRewards: (doc.data.questRewards?.quests || []).map((q) => ({ act: q.quest.act, area: q.quest.area, quest: q.quest.name, reward: q.reward?.bakedDescription || q.reward?.name })),
    pobCode: doc.data.pobCode || null,
  };
}

// The slug a guide is kept under: its own, from its address on Mobalytics.
export function slugFor(doc) {
  const slug = String(doc.slugifiedName || '').toLowerCase();
  return SLUG.test(slug) ? slug : null;
}

// Reads the document from the live page in a browser window of its own, then closes it.
async function documentFromPage(url) {
  const port = 9491;
  const profile = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-import-'));
  const browser = process.env.BROWSER || ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'].find((b) => spawnSync(b, ['--version'], { stdio: 'ignore' }).status === 0);
  if (!browser) throw new Error('No Chromium or Chrome was found. Name one with BROWSER=<program>, or save the document yourself and give its file.');
  const child = spawn(browser, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', url], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => []);
      const tab = tabs.find((t) => t.type === 'page' && t.url.startsWith('https://mobalytics.gg/'));
      if (!tab) continue;
      const text = await evaluate(tab.webSocketDebuggerUrl, `(() => { try { return ${DOCUMENT_JS}; } catch { return null; } })()`);
      if (text) return JSON.parse(text);
    }
    throw new Error(`The page did not hold a guide document within a minute: ${url}\nSave the document yourself instead: open the guide in your browser, run copy(${DOCUMENT_JS}) in its console, paste it into a file and give that file to this tool.`);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => { child.once('exit', r); setTimeout(r, 3000); });
    rmSync(profile, { recursive: true, force: true });
  }
}

function evaluate(wsUrl, expression) {
  return new Promise((resolveValue, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener('error', () => reject(new Error('Could not reach the browser.')));
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })));
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id !== 1) return;
      ws.close();
      resolveValue(m.result?.result?.value ?? null);
    });
  });
}

async function main() {
  const [src, wanted] = process.argv.slice(2);
  if (src === '--console') { console.log(`copy(${DOCUMENT_JS})`); return; }
  if (!src) {
    console.error('usage: import-mobalytics.mjs <document.json | mobalytics build address> [slug]\n       import-mobalytics.mjs --console');
    process.exit(2);
  }
  const fromUrl = /^https?:/.test(src);
  if (fromUrl && !slugFromUrl(src)) {
    console.error(`Not a Mobalytics Path of Exile 2 build address: ${src}`);
    process.exit(2);
  }
  const doc = fromUrl ? await documentFromPage(src) : JSON.parse(readFileSync(src, 'utf8'));
  const slug = wanted || slugFor(doc) || (fromUrl ? slugFromUrl(src) : null);
  if (!slug || !SLUG.test(slug)) {
    console.error(`Give a slug (lower-case letters, digits and hyphens): ${slug || 'none found in the document'}`);
    process.exit(2);
  }
  const build = buildFromDocument(doc);
  const out = join(root, 'guide/builds', slug, 'build.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(build, null, 1) + '\n');
  console.log(`${build.source.name} by ${build.source.author}: ${build.brackets.length} brackets -> ${out}`);
  for (const b of build.brackets) console.log(`  ${b.title}: ${b.skills.gems.length} skills, ${b.passives.main?.length || 0} passives, ${Object.keys(b.equipment.slots || {}).length} gear slots`);
  console.log(existsSync(join(dirname(out), 'notes.json')) ? 'Its notes.json was kept.' : 'It has no notes.json: the advice comes from its data alone until one is written.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
