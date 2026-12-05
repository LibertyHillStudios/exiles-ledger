// Where things live on this computer. Every value can be overridden in
// ~/.config/poe2-companion/config.json; the defaults fit a Steam install on Linux.
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testMode } from './outside.mjs';

const home = homedir();
export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// The live service's data folder and port. A test copy of the server may use neither.
export const LIVE_DATA_DIR = join(home, '.local/share/poe2-companion/data');
export const LIVE_PORT = 47822;

const POE2_STEAM_APP = '2694490';

// Steam lists every library folder in libraryfolders.vdf; the game's log is in the one that holds it.
function findClientLog() {
  const vdfs = [
    join(home, '.local/share/Steam/steamapps/libraryfolders.vdf'),
    join(home, '.steam/steam/steamapps/libraryfolders.vdf'),
    join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/libraryfolders.vdf'),
  ];
  for (const vdf of vdfs) {
    if (!existsSync(vdf)) continue;
    const paths = [...readFileSync(vdf, 'utf8').matchAll(/"path"\s+"([^"]+)"/g)].map((m) => m[1]);
    for (const lib of paths) {
      if (!existsSync(join(lib, 'steamapps', `appmanifest_${POE2_STEAM_APP}.acf`))) continue;
      return join(lib, 'steamapps/common/Path of Exile 2/logs/Client.txt');
    }
  }
  return null;
}

const defaults = {
  port: LIVE_PORT,
  host: '127.0.0.1',
  character: null, // null follows the character the game marks as current
  league: null,
  dataDir: LIVE_DATA_DIR,
  clientLog: null, // found in loadConfig, never in test mode
  // The command line the game's process is found by (pgrep -f).
  gameProcess: 'PathOfExileSteam.exe',
  // The alt gear tab: `tab` the stash tab that holds it (counted from 1), `weaponsFirst` the
  // weapon types given room before other weapons (for example ["Crossbows"]), and `first` what
  // gets room before everything else (["rarity"] puts gear with increased Rarity of Items found
  // first).
  altGear: { tab: null, weaponsFirst: [], first: [] },
  pob: {
    app: 'community.pathofbuilding.PathOfBuilding',
    dataDir: join(home, '.var/app/community.pathofbuilding.PathOfBuilding/data/RustyPathOfBuilding2'),
    display: ':98', // the private X display Path of Building runs on
    screenSize: '820x620',
    minSecondsBetweenSyncs: 90,
    // Gear and gem changes leave no line in the game's log, so the character is also re-read
    // on a slow beat while the game is being played.
    beatMinutes: 4,
    // Where Path of Building 0.23's import page puts its controls on that screen.
    clicks: {
      importTab: [70, 70],
      start: [735, 98],
      leagueList: [450, 118],
      leagueRowHeight: 14,
      leagueFirstRow: [402, 137],
      importItemsAndSkills: [433, 208],
    },
  },
  ask: { command: 'claude', model: 'opus', timeoutSeconds: 180, cwd: join(home, '.local/share/poe2-companion/ask-cwd') },
  // Each stash picture is read once by the claude command (companion/lib/snapreader.mjs).
  pictures: { model: 'opus', timeoutSeconds: 240 },
  // Each Ctrl-press picture's tooltip is read by tesseract; a model looks only when a line read
  // fails the check against the game's wording (companion/lib/hoverreader.mjs).
  hover: { model: 'haiku', timeoutSeconds: 120, modelQueue: 4, waitingMost: 60 },
  // Both of these ask a website for something, so both are off until turned on.
  // art.fetch: pictures of items and skill preview clips that are not on disk yet are fetched
  // from poe2db.tw the first time the page needs them, one request at a time.
  art: { fetch: false },
  // patchNotes.enabled: the official patch notes forum is read every `everyMinutes` (never more
  // often than every 15) for lines that name the build's skills, supports and class.
  patchNotes: { enabled: false, forumUrl: 'https://www.pathofexile.com/forum/view-forum/2212', everyMinutes: 180 },
};

function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? merge(base[k], v) : v;
  }
  return out;
}

// The real path of a folder, or of the nearest part of it that exists, so a link or a
// trailing slash cannot dress the live folder up as another one.
function realPath(path) {
  const full = resolve(path);
  let at = full;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  const real = existsSync(at) ? realpathSync(at) : at;
  return join(real, relative(at, full));
}
const inside = (child, parent) => { const r = relative(parent, child); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

// Test mode will not start without its own data folder and port, and never with the live ones.
// The reasons are thrown before anything is read, written or listened on.
export function testModeProblems(env = process.env) {
  const problems = [];
  const dir = env.POE2_COMPANION_DATA;
  const port = env.POE2_COMPANION_PORT;
  if (!dir) problems.push('POE2_COMPANION_DATA must name a data folder of its own (tools/test-server.mjs makes one).');
  else if (inside(realPath(dir), realPath(LIVE_DATA_DIR)) || inside(realPath(LIVE_DATA_DIR), realPath(dir))) problems.push(`POE2_COMPANION_DATA is the live data folder (${LIVE_DATA_DIR}) or holds it. Test mode refuses it.`);
  if (port === undefined || port === '') problems.push('POE2_COMPANION_PORT must be set (0 picks a free port).');
  else if (!/^\d+$/.test(port) || Number(port) > 65535) problems.push(`POE2_COMPANION_PORT is not a port number: ${port}`);
  else if (Number(port) === LIVE_PORT) problems.push(`POE2_COMPANION_PORT is the live port ${LIVE_PORT}. Test mode refuses it.`);
  return problems;
}

export function loadConfig() {
  if (testMode) {
    const problems = testModeProblems();
    if (problems.length) throw new Error(`The companion refuses to start in test mode:\n- ${problems.join('\n- ')}`);
  }
  // A test copy reads no settings file unless it is handed one, so the live settings cannot
  // point it at the real game, Path of Building or the claude command.
  const file = process.env.POE2_COMPANION_CONFIG || (testMode ? null : join(home, '.config/poe2-companion/config.json'));
  const user = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const config = merge(defaults, user);
  config.testMode = testMode;
  if (process.env.POE2_COMPANION_DATA) config.dataDir = process.env.POE2_COMPANION_DATA;
  if (process.env.POE2_COMPANION_PORT) config.port = Number(process.env.POE2_COMPANION_PORT);
  if (testMode) {
    config.host = '127.0.0.1';
    // Only a log the test names is read, never the game's own.
    config.clientLog = process.env.POE2_COMPANION_CLIENT_LOG || null;
  } else if (!('clientLog' in user)) config.clientLog = findClientLog();
  mkdirSync(config.dataDir, { recursive: true });
  return config;
}
