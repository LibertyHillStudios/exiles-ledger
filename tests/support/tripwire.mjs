// Loaded into a test copy of the server with `node --import`, beneath the companion's own code.
// It is the tests' independent check on test mode: every way a Node program can start another
// program, signal a process, open a connection, look up a host name, or write into the live
// companion's folder (~/.local/share/poe2-companion) is replaced with one that writes the
// attempt to TRIPWIRE_LOG and throws. The companion's own door (companion/lib/outside.mjs)
// should stop all of these first; anything that reaches here got past it.
import childProcess from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const logFile = process.env.TRIPWIRE_LOG;
if (!logFile) throw new Error('tripwire: TRIPWIRE_LOG must name the file attempts are written to.');
const append = fs.appendFileSync;
// Everything the live companion keeps: its data, art, Path of Building shim and the rest.
const guarded = [join(homedir(), '.local/share/poe2-companion')];

function trip(kind, what) {
  append(logFile, JSON.stringify({ kind, what: String(what).slice(0, 200) }) + '\n');
  return new Error(`tripwire: ${kind} blocked (${what})`);
}

for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  childProcess[name] = (command) => { throw trip('program', `${name} ${command}`); };
}

const realKill = process.kill.bind(process);
process.kill = (pid, sig) => {
  if (Number(pid) === process.pid) return realKill(pid, sig);
  throw trip('signal', `${sig ?? 'SIGTERM'} to ${pid}`);
};

net.Socket.prototype.connect = function connect(...args) {
  const o = args[0];
  throw trip('connection', typeof o === 'object' && o ? `${o.host || o.path || ''}:${o.port ?? ''}` : args.join(':'));
};
globalThis.fetch = async (url) => { throw trip('fetch', url); };
// Looking up an address that is already a number asks no one (the server's own listen does it).
const realLookup = dns.lookup;
const realPromiseLookup = dns.promises.lookup;
dns.lookup = function lookup(host, ...rest) { if (net.isIP(host)) return realLookup.call(this, host, ...rest); throw trip('dns', host); };
dns.promises.lookup = async function lookup(host, ...rest) { if (net.isIP(host)) return realPromiseLookup.call(this, host, ...rest); throw trip('dns', host); };

const inGuarded = (p) => { try { const full = resolve(String(p)); return guarded.some((g) => full === g || full.startsWith(g + sep)); } catch { return false; } };
for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync', 'unlinkSync', 'rmdirSync', 'createWriteStream', 'copyFileSync', 'cpSync', 'renameSync', 'truncateSync']) {
  const real = fs[name];
  fs[name] = function guardedWrite(...args) {
    const targets = ['copyFileSync', 'cpSync', 'renameSync'].includes(name) ? [args[1]] : [args[0]];
    if (targets.some(inGuarded)) throw trip('live folder write', `${name} ${targets[0]}`);
    return real.apply(this, args);
  };
}
for (const name of ['writeFile', 'appendFile', 'mkdir', 'rm', 'unlink']) {
  const real = fs.promises[name];
  fs.promises[name] = async function guardedWrite(...args) {
    if (inGuarded(args[0])) throw trip('live folder write', `${name} ${args[0]}`);
    return real.apply(this, args);
  };
}

// Named imports of node: modules (import { spawn } from 'node:child_process') see the replacements.
syncBuiltinESMExports();
