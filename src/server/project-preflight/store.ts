// The project machine check's record per project: <data>/project-preflight/<project>.json, so the setup panel shows the
// last check after a restart, and its card is never raised twice. Small, read once, then kept.

import path from 'node:path';
import { parseStoreSync } from '../durable/read.js';
import { writeJsonDurableSync } from '../durable/write.js';
import type { MachineCheck } from '../../shared/project-preflight.js';

export interface PreflightRecord {
  last?: MachineCheck;
  /** The open card about a red check (its escalation id). */
  card?: string;
  /** "Leave it for now" was the answer: no new card until then (hiring still waits for a green check). */
  quietUntil?: number;
}

const cache = new Map<string, PreflightRecord>();
const fileOf = (dataDir: string, floorId: string) => path.join(dataDir, 'project-preflight', `${floorId.replace(/[^\w.-]/g, '_')}.json`);

/** The project's record (empty when there is none yet). */
export function preflightRecordOf(dataDir: string, floorId: string): PreflightRecord {
  const file = fileOf(dataDir, floorId);
  let r = cache.get(file);
  if (!r) {
    try {
      const v = parseStoreSync(file) as PreflightRecord;
      r = v && typeof v === 'object' ? v : {};
    } catch {
      r = {};
    }
    cache.set(file, r);
  }
  return r;
}

/** Keeps the project's record (a durable write), only when it changed. */
export function savePreflightRecord(dataDir: string, floorId: string, r: PreflightRecord): void {
  const file = fileOf(dataDir, floorId);
  if (JSON.stringify(cache.get(file) ?? {}) === JSON.stringify(r)) return;
  writeJsonDurableSync(file, r);
  cache.set(file, r);
}

/** Forgets what was read (the tests). */
export function clearPreflightRecords(): void {
  cache.clear();
}
