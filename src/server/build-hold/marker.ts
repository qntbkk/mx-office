// The floor's Build hold marker, <floor>/.agent-office/build-hold.json: there while the office holds Build, gone once
// Build may go. Every Claude worker on the floor has bin/build-guard.js as a PreToolUse hook (./guard.ts), and the hook
// does nothing (a shell test, no Node) unless the marker is there. Written only when what it says changes.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BUILD_HOLD_MARKER, type HoldMarker } from '../../shared/build-hold.js';

export const holdMarkerPath = (dir: string) => path.join(dir, '.agent-office', BUILD_HOLD_MARKER);

/** Puts the marker in place (or keeps it, when it already says this); true when it was written. */
export function writeHoldMarker(dir: string, m: HoldMarker): boolean {
  const file = holdMarkerPath(dir);
  const text = JSON.stringify(m, null, 2);
  try {
    if (readFileSync(file, 'utf8') === text) return false;
  } catch {
    // not there yet
  }
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, file);
    return true;
  } catch (err) {
    console.warn(`agent-office: build hold: couldn't write ${file}: ${(err as Error).message}`);
    return false;
  }
}

/** Takes the marker away; true when it was there. */
export function removeHoldMarker(dir: string): boolean {
  const file = holdMarkerPath(dir);
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}
