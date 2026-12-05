// Answers a question about the character, the guide or an item by asking Claude through
// the Claude Code command line that is already signed in on this computer (the player's own
// subscription, no API key). The question goes with the live character, the advice, the
// guide's text for the current level bracket and the last items copied in game.
import { mkdirSync } from 'node:fs';
import { bossLines } from './bosses.mjs';
import { start, testMode } from './outside.mjs';

const RULES = `You are the build coach inside a player's Path of Exile 2 dashboard. The player plays one character and follows one build guide; both are given below as data.

How to answer:
- Lead with the answer in one sentence. Then numbered steps if there is something to do. Say exactly which item or gem goes where.
- Keep it short and plain. Assume the player may be new to the game: explain any game term in a few words the first time you use it.
- Use only the data below and well-established game rules. Never invent a stat, number, drop location or mechanic. If the data does not answer it, say so and say what the player should copy or check in game.
- Say where each claim comes from: "Guide" for the build guide's text, "Your character" for the synced data, "My read" for your own judgement.
- The character data comes from the game's servers and can be a few minutes old. Bags and stash are not available from the game for Path of Exile 2: you only know the items the player has copied with Ctrl+C, which the dashboard keeps as the stash inventory (below). A kept item may have been sold or moved since; anything read from a stash picture is an estimate.
- No em dashes. Plain Markdown only.`;

export function buildPrompt({ question, state, bracket, build, itemText }) {
  const c = state.character;
  const parts = [];
  parts.push(`# Question\n${question}`);
  if (itemText) parts.push(`# The item the question is about (copied from the game)\n${itemText}`);
  if (c) {
    parts.push(`# The character (synced ${c.fetchedAt})\n${JSON.stringify({ name: c.name, class: c.class, ascendancy: c.ascendancy, league: c.league, level: c.level, gameVersion: c.gameVersion, equipment: c.equipment.map(({ icon, ...i }) => i), skills: c.skills.map(({ icon, supports, ...s }) => ({ ...s, supports: supports.map((x) => x.name) })), questRewards: c.passives.questRewards, attributeChoices: c.passives.attributeChoices })}`);
  } else parts.push('# The character\nNot synced yet.');
  if (state.live) parts.push(`# Where the character is right now (from the game log)\n${JSON.stringify(state.live)}`);
  if (state.bosses?.view) parts.push(`# The boss for where the character is (from the dashboard's boss tips: each step is kept only where a quoted sentence from its source supports it; say the source when you use one)\n${bossLines(state.bosses).join('\n')}`);
  if (state.advice) parts.push(`# What the dashboard currently says to do\n${JSON.stringify({ bracket: state.advice.bracket, totalsFromGearAndQuests: state.advice.totals, steps: state.advice.steps.map(({ title, detail, source }) => ({ title, detail, source })), passivePlan: state.advice.passives ? { next: state.advice.passives.order.map((o) => ({ target: o.target, path: o.path.map((p) => p.name) })), tookEarly: state.advice.passives.offGuide.map((n) => n.name) } : null })}`);
  if (bracket) parts.push(`# The guide for this level (${build.source.name} by ${build.source.author}, ${build.source.url}, bracket "${bracket.title}")\n${JSON.stringify({ summary: bracket.summary, gear: Object.fromEntries(Object.entries(bracket.equipment.slots).map(([k, v]) => [k, { name: v.name, mods: v.mods, runes: v.runes }])), gearNotes: bracket.equipment.notes, skills: bracket.skills.gems, gemOrder: bracket.skills.priority, skillNotes: bracket.skills.notes, passiveOrder: bracket.passives.mainOrder.map((p) => p.name), passiveNotes: bracket.passives.notes })}`);
  if (!bracket) { parts.push('# Guide\nNo build guide is set for this character. Answer from the character and well-established game rules, and say so.'); return parts.join('\n\n'); }
  const later = build.brackets.filter((b) => b !== bracket).map((b) => ({ bracket: b.title, summary: b.summary, skills: b.skills.gems.map((g) => `${g.skill}: ${g.supports.join(', ')}`), gear: Object.fromEntries(Object.entries(b.equipment.slots).map(([k, v]) => [k, `${v.name}${v.mods.length ? ` (${v.mods.join('; ')})` : ''}`])), gearNotes: b.equipment.notes.slice(0, 1500), skillNotes: b.skills.notes.slice(0, 1500) }));
  parts.push(`# The guide's other level brackets\n${JSON.stringify(later)}`);
  parts.push(`# The guide's overview and FAQ\n${build.overview}\n\n${build.howItWorks}`);
  if (state.stash) {
    const s = state.stash;
    parts.push(`# The stash inventory and upgrade picks (worked out ${s.computedAt} for this character)\n${JSON.stringify({ notKnown: s.unknowns.lines, counts: s.counts, picks: s.picks.filter((g) => g.candidates.length).map((g) => ({ slot: g.label, action: g.action, wearing: g.worn.map((w) => (w.empty ? null : `${w.name ? `${w.name}, ` : ''}${w.base}`)), kept: g.candidates.slice(0, 4).map((c) => ({ item: `${c.name ? `${c.name}, ` : ''}${c.base}`, verdict: c.glance.word, why: c.glance.reason, against: c.comparedWith, differences: c.differences, requires: c.requirements, lastCopied: c.lastSeen, where: c.place.label, mayBeGone: c.mayBeGone })) })), wholeSet: s.wholeSet, attributes: s.attributesNote })}`);
  }
  if (state.items?.length) parts.push(`# Items copied recently (newest first)\n${state.items.slice(0, 8).map((i) => `--- copied ${i.at}\n${i.text}`).join('\n')}`);
  if (state.patches?.threads?.length) parts.push(`# Recent official patch notes that mention this build\n${JSON.stringify(state.patches.threads.filter((t) => t.relevant?.length).slice(0, 4).map((t) => ({ title: t.title, posted: t.posted, lines: t.relevant.map((r) => r.line) })))}`);
  return parts.join('\n\n');
}

// What a test copy of the server answers instead. It is marked so it can never pass for advice.
export const TEST_MODE_REPLY = '[Test mode] This is a fixed reply. A test copy of the companion never runs the claude command, so no question was asked.';

export function ask(config, prompt, onChunk) {
  if (testMode) { onChunk?.(TEST_MODE_REPLY); return Promise.resolve(TEST_MODE_REPLY); }
  return new Promise((resolve, reject) => {
    // CLAUDE_CODE_DISABLE_CLAUDE_MDS keeps this computer's own instruction files out of the
    // question, which is smaller and answers from the data alone.
    const args = ['-p', '--model', config.ask.model, '--tools', '', '--no-session-persistence', '--disable-slash-commands', '--strict-mcp-config', '--system-prompt', RULES, '--output-format', 'text'];
    mkdirSync(config.ask.cwd, { recursive: true });
    const child = start(config.ask.command, args, { cwd: config.ask.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`No answer within ${config.ask.timeoutSeconds} seconds.`)); }, config.ask.timeoutSeconds * 1000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; onChunk?.(d); });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error((err || out || `claude exited with ${code}`).trim().slice(0, 600)));
    });
    child.stdin.end(prompt);
  });
}
