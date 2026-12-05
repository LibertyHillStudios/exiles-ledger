// A small file that exists only while the game is running and the character is in a town.
// The picture script (tools/stash-snap.sh --hover) looks for it before it takes a picture on a
// Ctrl press, so no picture is ever taken on a Ctrl press in the field, where there is no stash,
// and none when the companion is not running.
import { rmSync, writeFileSync } from 'node:fs';

export const inTown = (live) => Boolean(live && live.gameRunning && live.town);

// Makes the file match `live`. Returns whether it is now present.
export function syncTownFlag(file, live) {
  const on = inTown(live);
  try { if (on) writeFileSync(file, ''); else rmSync(file, { force: true }); } catch { /* the picture script then takes nothing, which is the safe side */ }
  return on;
}
