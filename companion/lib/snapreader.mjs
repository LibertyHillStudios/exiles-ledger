// Reads one stash picture: a picture of the game window that the player's own key press took
// (tools/stash-snap.sh). It is read once, by the claude command already signed in on this
// computer, which may only open that picture. Everything read from a picture is a best guess and
// is shown as one.
//
// A test copy of the server never runs the claude command (the outside door is shut). In test
// mode a picture is read only from a saved answer beside it: snap-<time>Z.answer.txt.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { start, testMode } from './outside.mjs';

const RULES = `You read one screenshot of the game Path of Exile 2 and report what it shows, as one JSON object and nothing else.

The screenshot is the whole game window. When the stash is open, the stash panel is on the left: a row of numbered tab buttons above a grid of items, with the open tab's button highlighted. The inventory panel is on the right, with the gold amount shown under the bag grid.

Report exactly these keys:
- "stashOpen": true if the stash panel with its item grid is open, else false.
- "tab": the number written on the highlighted stash tab button, as an integer, or null if no stash is open or the number cannot be read.
- "itemCount": how many separate items are in the open stash tab's grid (count each item once however many cells it covers), as an integer, or null if no stash is open.
- "stackables": the items in the open stash tab's grid that show a stack number in their top-left corner, as a list of {"name": your best guess of the item's name, "count": the number shown}. An empty list if there are none.
- "gold": the gold amount shown in the inventory panel, as an integer without separators, or null if it is not shown.
- "note": one short sentence on anything you could not read clearly.

Never guess a number you cannot see: use null. Output the JSON object only, with no code fence.`;

// The answer, checked: every field has the type the inventory relies on, or the read fails.
export function parseAnswer(text) {
  const s = String(text || '');
  const from = s.indexOf('{');
  const to = s.lastIndexOf('}');
  if (from < 0 || to < from) throw new Error('The answer held no JSON object.');
  let a;
  try { a = JSON.parse(s.slice(from, to + 1)); } catch (e) { throw new Error(`The answer was not valid JSON: ${e.message}`); }
  const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  const out = {
    stashOpen: a.stashOpen === true,
    tab: int(a.tab),
    itemCount: int(a.itemCount),
    stackables: Array.isArray(a.stackables) ? a.stackables.filter((x) => x && typeof x.name === 'string' && int(x.count) !== null).map((x) => ({ name: x.name.trim().slice(0, 80), count: x.count })).slice(0, 120) : [],
    gold: int(a.gold),
    note: typeof a.note === 'string' ? a.note.slice(0, 300) : null,
  };
  if (!out.stashOpen) { out.tab = null; out.itemCount = null; out.stackables = []; }
  return out;
}

// Reads the picture at an absolute path. Resolves the checked answer.
export function readPicture(config, file) {
  if (testMode) {
    const saved = file.replace(/\.png$/, '.answer.txt');
    if (existsSync(saved)) return Promise.resolve().then(() => parseAnswer(readFileSync(saved, 'utf8')));
    return Promise.reject(new Error('Test mode reads no picture: the claude command is never run.'));
  }
  const p = config.pictures;
  return new Promise((resolve, reject) => {
    mkdirSync(config.ask.cwd, { recursive: true });
    // nice keeps the reader below the game; the Read tool, limited to the picture's folder, is the
    // only thing the command may use.
    const args = ['-n', '19', config.ask.command, '-p', '--model', p.model, '--tools', 'Read', '--allowedTools', 'Read', '--add-dir', dirname(file), '--no-session-persistence', '--disable-slash-commands', '--strict-mcp-config', '--system-prompt', RULES, '--output-format', 'text'];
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
      try { resolve(parseAnswer(out)); } catch (e) { reject(e); }
    });
    child.stdin.end(`Read the picture at ${file} and report what it shows.`);
  });
}
