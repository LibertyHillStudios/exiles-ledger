// Reads the game's own log (Client.txt) as it is written and turns its lines into events.
// The game writes this file itself; nothing here touches the game or its other files.
// Chat lines (global, trade, guild, party, whispers) are skipped and never stored.
import { createReadStream, existsSync, statSync, watch } from 'node:fs';
import { createInterface } from 'node:readline';

const LINE = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d) \d+ [0-9a-f]+ \[(\w+) Client \d+\] (.*)$/;
// The game writes this line each time it starts, before any line of the usual shape.
const OPENING = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d) \*+ LOG FILE OPENING \*+$/;
const CHAT = /^[#$@%&]/;
// "From Name: ..." and "To Name: ..." are whispers; "Name: text" from a player is local chat.
const WHISPER = /^@?(From|To) /;

const ACT_TOWNS = new Set(['Clearfell Encampment', 'The Ardura Caravan', 'Ziggurat Encampment', 'Kingsmarch', 'The Refuge', 'Ziggurat Refuge']);

export function parseLine(line) {
  const o = OPENING.exec(line);
  if (o) return { at: new Date(Number(o[1]), Number(o[2]) - 1, Number(o[3]), Number(o[4]), Number(o[5]), Number(o[6])).toISOString(), type: 'start' };
  const m = LINE.exec(line);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, , body] = m;
  // The log is written in the computer's local time.
  const at = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).toISOString();
  if (CHAT.test(body) || WHISPER.test(body)) return null;

  let x;
  if ((x = /^Generating level (\d+) area "([^"]+)" with seed (\d+)/.exec(body))) {
    const code = x[2];
    const act = /^(?:C_)?G(\d+)_/.exec(code);
    return { at, type: 'area', areaLevel: Number(x[1]), areaCode: code, act: act ? Number(act[1]) : null, town: /_town$/i.test(code) || /^Hideout/i.test(code), cruel: code.startsWith('C_') };
  }
  if ((x = /^\[SCENE\] Set Source \[(.+)\]$/.exec(body))) {
    const name = x[1];
    if (name === '(null)' || name === '(unknown)' || /^Act \d+$/.test(name)) return null;
    return { at, type: 'areaName', name, town: ACT_TOWNS.has(name) };
  }
  if ((x = /^: (.+?) \(([^)]+)\) is now level (\d+)$/.exec(body))) return { at, type: 'level', character: x[1], class: x[2], level: Number(x[3]) };
  if ((x = /^: (.+?) has been slain\.$/.exec(body))) return { at, type: 'death', character: x[1] };
  if ((x = /^: You have received (\d+) (Weapon Set )?Passive Skill Points?\.$/.exec(body))) return { at, type: 'passivePoints', points: Number(x[1]), weaponSet: !!x[2] };
  if ((x = /^: (.+?) has received (.+)\.$/.exec(body))) return { at, type: 'questReward', character: x[1], reward: plain(x[2]) };
  if ((x = /^: (\d+) Items? identified$/.exec(body))) return { at, type: 'identified', count: Number(x[1]) };
  if ((x = /^: AFK mode is now (ON|OFF)/.exec(body))) return { at, type: 'afk', on: x[1] === 'ON' };
  if ((x = /^: You have played for (.+)\.$/.exec(body))) return { at, type: 'played', text: x[1] };
  if ((x = /^: You have died (\d+) times?\.$/.exec(body))) return { at, type: 'deathCount', count: Number(x[1]) };
  if (/^: Trade (accepted|cancelled)\.$/.test(body)) return { at, type: 'trade', result: /accepted/.test(body) ? 'accepted' : 'cancelled' };
  if (/^Connected to .*login\.pathofexile2\.com/.test(body)) return { at, type: 'login' };
  if (/^\[WINDOW\] (Gained|Lost) focus$/.test(body)) return { at, type: 'focus', focused: /Gained/.test(body) };
  return null;
}

// The game marks its terms as [Key|Shown text] or [Shown text].
export function plain(text) {
  return String(text).replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

// Follows the log from its current end. onEvent gets each parsed event; replay(n) first
// feeds the last n bytes so the dashboard knows where the character is standing.
export class ClientLog {
  constructor(file, onEvent) {
    this.file = file;
    this.onEvent = onEvent;
    this.offset = 0;
    this.reading = false;
    this.again = false;
    this.partial = '';
  }

  async start({ replayBytes = 4_000_000 } = {}) {
    if (!this.file || !existsSync(this.file)) return false;
    const size = statSync(this.file).size;
    this.offset = Math.max(0, size - replayBytes);
    this.skipFirst = this.offset > 0; // the first line of a mid-file read is cut short
    await this.read(true);
    this.watcher = watch(this.file, () => this.read(false));
    // The game sometimes appends without the watcher firing on network or overlay drives.
    this.timer = setInterval(() => this.read(false), 2000);
    return true;
  }

  stop() {
    this.watcher?.close();
    clearInterval(this.timer);
  }

  async read(replay) {
    if (this.reading) { this.again = true; return; }
    this.reading = true;
    try {
      if (!existsSync(this.file)) return;
      const size = statSync(this.file).size;
      if (size < this.offset) { this.offset = 0; this.partial = ''; } // the game started a new log
      if (size === this.offset) return;
      const stream = createReadStream(this.file, { start: this.offset, end: size - 1, encoding: 'utf8' });
      let text = this.partial;
      for await (const chunk of stream) text += chunk;
      this.offset = size;
      const lines = text.split('\n');
      this.partial = lines.pop() ?? '';
      if (this.skipFirst) { lines.shift(); this.skipFirst = false; }
      for (const raw of lines) {
        const ev = parseLine(raw.replace(/\r$/, ''));
        if (ev) this.onEvent(ev, { replay });
      }
    } finally {
      this.reading = false;
      if (this.again) { this.again = false; this.read(false); }
    }
  }
}

export async function parseFile(file) {
  const events = [];
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }) });
  for await (const line of rl) {
    const ev = parseLine(line.replace(/\r$/, ''));
    if (ev) events.push(ev);
  }
  return events;
}
