// Character sync through Path of Building.
//
// Grinding Gear Games serves Path of Exile 2 characters only through its OAuth API, and it is
// not registering new applications. Path of Building is a registered application, so the
// character is fetched by Path of Building itself, signed in by the player, exactly as its
// Import page does. Path of Building writes each answer it receives to poe_api_response.json
// in its own folder; this module presses its Import button and reads that file.
//
// Path of Building runs on a private X display of its own (Xvfb, never the desktop), without the
// graphics card, and is paused (SIGSTOP) between syncs so it costs no processor time while the
// game runs. Its Import button is pressed there with xdotool.
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, signal, start } from './outside.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class PathOfBuilding {
  constructor(config, log = () => {}) {
    this.c = config.pob;
    this.responseFile = join(this.c.dataDir, 'poe_api_response.json');
    // The private display's two processes, written down so a restarted companion can end them.
    this.screenFile = join(config.dataDir, 'pob-screen.json');
    this.env = { ...process.env, DISPLAY: this.c.display };
    delete this.env.WAYLAND_DISPLAY;
    this.log = log;
    this.queue = Promise.resolve();
    this.lastSyncAt = 0;
    this.selected = null; // the character Path of Building's page currently has chosen
  }

  installed() {
    return existsSync(this.c.dataDir);
  }

  // The private display is up when the Xvfb this module started is still running.
  screenPids() {
    try { return JSON.parse(readFileSync(this.screenFile, 'utf8')); } catch { return null; }
  }

  screenUp() {
    const pids = this.screenPids();
    try { return Boolean(pids?.xvfb) && readFileSync(`/proc/${pids.xvfb}/comm`, 'utf8').trim() === 'Xvfb'; } catch { return false; }
  }

  // The process to pause is Path of Building itself, found under the sandbox this module started.
  async appPid() {
    try {
      const { stdout } = await run('flatpak', ['ps', '--columns=child-pid,application']);
      for (const line of stdout.split('\n')) {
        const [pid, app] = line.trim().split(/\s+/);
        if (app !== this.c.app) continue;
        const kids = await run('pgrep', ['-P', pid, '-x', 'rusty-path-of-b']).then((r) => r.stdout.trim().split('\n').filter(Boolean), () => []);
        for (const kid of kids) {
          if (readFileSync(`/proc/${kid}/comm`, 'utf8').trim() === 'rusty-path-of-b') return Number(kid);
        }
      }
    } catch { /* not running */ }
    return null;
  }

  async signal(sig) {
    const pid = await this.appPid();
    if (pid) signal(pid, sig);
    return pid;
  }

  async click([x, y]) {
    await run('xdotool', ['mousemove', String(x), String(y), 'click', '1'], { env: this.env });
  }

  async start() {
    const quiet = { stdio: 'ignore', env: this.env };
    const xvfb = start('Xvfb', [this.c.display, '-screen', '0', `${this.c.screenSize}x24`, '-nolisten', 'tcp'], quiet);
    xvfb.on('error', (e) => this.log(`Xvfb did not start: ${e.message}`));
    await sleep(1000);
    const app = start('nice', ['-n', '19', 'flatpak', 'run', '--nosocket=wayland', '--nosocket=fallback-x11', '--socket=x11', '--nodevice=dri', this.c.app, 'poe2'], quiet);
    app.on('error', (e) => this.log(`Path of Building did not start: ${e.message}`));
    writeFileSync(this.screenFile, JSON.stringify({ xvfb: xvfb.pid, app: app.pid }));
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      if (await this.appPid()) break;
    }
    await sleep(12000); // its first frame, then its update check
    this.selected = null;
  }

  async stop() {
    await this.signal('SIGCONT').catch(() => {});
    const pids = this.screenPids();
    // Path of Building first, then its display; a process id is only signalled while it is still
    // the program this module started.
    const comm = (pid) => { try { return readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return null; } };
    const app = await this.appPid();
    if (app) signal(app, 'SIGTERM');
    if (pids?.xvfb && comm(pids.xvfb) === 'Xvfb') { await sleep(500); signal(pids.xvfb, 'SIGTERM'); }
    rmSync(this.screenFile, { force: true });
    this.selected = null;
  }

  readResponse() {
    try {
      return { data: JSON.parse(readFileSync(this.responseFile, 'utf8')), mtime: statSync(this.responseFile).mtimeMs };
    } catch { return { data: null, mtime: 0 }; }
  }

  async waitForNewResponse(since, ms = 15000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const r = this.readResponse();
      if (r.mtime > since && r.data) return r;
      await sleep(300);
    }
    return null;
  }

  // Opens the import page, loads the character list and chooses the wanted character.
  async choose(wanted) {
    const k = this.c.clicks;
    const before = this.readResponse().mtime;
    await this.click(k.importTab);
    await sleep(2500);
    await this.click(k.start);
    const list = await this.waitForNewResponse(before, 20000);
    if (!list?.data?.characters) throw new Error('Path of Building did not return a character list. It may need signing in again: open its Import page and press "Authorize with Path of Exile".');
    const characters = list.data.characters;
    const target = wanted ? characters.find((c) => c.name === wanted) : characters.find((c) => c.current) || characters.slice().sort((a, b) => b.level - a.level)[0];
    if (!target) throw new Error(`The account has no character named ${wanted}.`);
    // Path of Building lists leagues in alphabetical order, then characters by name.
    const leagues = [...new Set(characters.map((c) => c.league))].sort();
    const leagueRow = leagues.indexOf(target.league);
    await sleep(800);
    await this.click(k.leagueList);
    await sleep(700);
    await this.click([k.leagueFirstRow[0], k.leagueFirstRow[1] + k.leagueRowHeight * leagueRow]);
    await sleep(900);
    const inLeague = characters.filter((c) => c.league === target.league).map((c) => c.name).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
    const charRow = inLeague.indexOf(target.name);
    if (charRow > 0) {
      await this.click([k.leagueList[0] + 80, k.leagueList[1] + 20]);
      await sleep(700);
      await this.click([k.leagueFirstRow[0], k.leagueFirstRow[1] + 20 + k.leagueRowHeight * charRow]);
      await sleep(700);
    }
    this.selected = target.name;
    return { target, characters };
  }

  // One sync: wake Path of Building, press Import, read the answer, pause it again.
  sync(wanted, { force = false } = {}) {
    const job = this.queue.then(() => this.syncNow(wanted, force));
    this.queue = job.catch(() => {});
    return job;
  }

  async syncNow(wanted, force) {
    const wait = this.c.minSecondsBetweenSyncs * 1000 - (Date.now() - this.lastSyncAt);
    if (!force && wait > 0) return { skipped: true, reason: `synced ${Math.round((Date.now() - this.lastSyncAt) / 1000)} s ago` };
    if (!this.installed()) throw new Error(`Path of Building's data folder was not found (${this.c.dataDir}). Install the flatpak ${this.c.app} and start it once.`);
    let characters = null;
    try {
      for (let attempt = 0; ; attempt++) {
        // Its page is only in a known state when this module chose the character on it. After a
        // restart of the companion, or for another character, Path of Building starts afresh.
        const known = attempt === 0 && this.selected && (!wanted || this.selected === wanted);
        if (!known || !this.screenUp() || !(await this.appPid())) {
          await this.stop();
          this.log('starting Path of Building');
          await this.start();
          const chosen = await this.choose(wanted);
          characters = chosen.characters;
          wanted = chosen.target.name;
        } else {
          await this.signal('SIGCONT');
          await sleep(600);
        }
        const before = this.readResponse().mtime;
        await this.click(this.c.clicks.importItemsAndSkills);
        const got = await this.waitForNewResponse(before);
        this.lastSyncAt = Date.now();
        if (!got?.data?.character) {
          this.selected = null;
          // A paused Path of Building can miss the click on a busy machine. That is tried once
          // more from a fresh start before anyone is told; a fresh start that fails is real.
          if (known) { this.log('Path of Building did not answer; starting it afresh'); continue; }
          throw new Error('Path of Building did not answer with a character. The next sync starts it afresh.');
        }
        if (wanted && got.data.character.name !== wanted) {
          this.selected = null;
          throw new Error(`Path of Building imported ${got.data.character.name}, not ${wanted}.`);
        }
        this.selected = got.data.character.name;
        return { raw: got.data, characters, fetchedAt: new Date(got.mtime).toISOString() };
      }
    } finally {
      await sleep(400);
      await this.signal('SIGSTOP').catch(() => {});
    }
  }
}
