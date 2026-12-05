// The one door to the outside world. Every program the companion starts, every signal it sends
// to another process and every request it makes to another computer goes through this module;
// no other module imports node:child_process, calls fetch or sends a signal (a test checks it).
//
// In test mode (POE2_COMPANION_TEST=1) the door is shut: each of these refuses at once, says why,
// and is written down, so a test copy of the server can never start or signal Path of Building,
// watch the clipboard, run the claude command, or ask any website for anything.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

export const testMode = process.env.POE2_COMPANION_TEST === '1';

const runFile = promisify(execFile);
const refused = [];

// What was refused, newest last. Only the program's name, the address's host and path, or the
// process id are kept: never arguments that could carry text from the clipboard or a question.
export const refusedAttempts = () => refused.map((r) => ({ ...r }));

function refuse(kind, what) {
  refused.push({ at: new Date().toISOString(), kind, what });
  if (refused.length > 200) refused.shift();
  return new Error(`Test mode: ${kind} refused (${what}). The test server never reaches outside itself.`);
}

const where = (url) => { try { const u = new URL(url); return `${u.host}${u.pathname}`; } catch { return 'an address that could not be read'; } };

// Runs a program to its end. Resolves { stdout, stderr } like util.promisify(execFile).
export function run(command, args = [], options = {}) {
  if (testMode) return Promise.reject(refuse('running a program', command));
  return runFile(command, args, options);
}

// Starts a program that keeps running. Returns its ChildProcess.
export function start(command, args = [], options = {}) {
  if (testMode) throw refuse('starting a program', command);
  return spawn(command, args, options);
}

// Asks another computer for something. Same arguments and answer as fetch.
export function request(url, options) {
  if (testMode) return Promise.reject(refuse('a network request', where(url)));
  return fetch(url, options);
}

// Sends a signal to another process.
export function signal(pid, sig) {
  if (testMode) throw refuse('a signal to another process', `${sig} to ${pid}`);
  return process.kill(pid, sig);
}
