// The Build hold's record per project: <data>/build-hold/<project>.json, so a restart keeps the Project Manager's "allow
// Build for N hours", the open card (never raised twice) and when the office lost sight of the stage. Small, read once, then kept.
// The floor's marker (bin/build-guard.js reads it) is in the floor's own .agent-office folder: ./marker.ts.

import path from 'node:path';
import { parseStoreSync } from '../durable/read.js';
import { writeJsonDurableSync } from '../durable/write.js';
import type { HoldAllow, MissingStage } from '../../shared/build-hold.js';

export interface HoldRecord {
  /** Build has been held since (this time round), and for what. */
  since?: number;
  missing?: MissingStage[];
  /** The card raised for the first held call this time round (its agent and role). */
  card?: { id: string; role?: string; at: number };
  /** The Project Manager's allowance. */
  allow?: HoldAllow;
  /** Keep holding was the answer: no new card until then. */
  quietUntil?: number;
  /** The roles whose Build calls were held this time round: told once Build may go. */
  heldRoles?: string[];
  /** The office can't tell the stage: since when, its card, and "leave it for now" until. */
  unknown?: { since: number; card?: string; laterUntil?: number };
}

const cache = new Map<string, HoldRecord>();
const fileOf = (dataDir: string, floorId: string) => path.join(dataDir, 'build-hold', `${floorId.replace(/[^\w.-]/g, '_')}.json`);

/** The project's record (empty when there is none yet). */
export function holdRecordOf(dataDir: string, floorId: string): HoldRecord {
  const file = fileOf(dataDir, floorId);
  let r = cache.get(file);
  if (!r) {
    try {
      const v = parseStoreSync(file) as HoldRecord;
      r = v && typeof v === 'object' ? v : {};
    } catch {
      r = {};
    }
    cache.set(file, r);
  }
  return r;
}

/** Keeps the project's record (a durable write), only when it changed. */
export function saveHoldRecord(dataDir: string, floorId: string, r: HoldRecord): void {
  const file = fileOf(dataDir, floorId);
  if (JSON.stringify(cache.get(file) ?? {}) === JSON.stringify(r)) return;
  writeJsonDurableSync(file, r);
  cache.set(file, r);
}

/** Forgets what was read (the tests). */
export function clearHoldRecords(): void {
  cache.clear();
}
