// The stage gate's record per project: <data>/stage-gate/<project>.json, the waivers the office has seen (shared/stage-gate.ts
// StageWaiver: who, when, which stages, the card, the Project Manager's decision) and the floor folder they are for, so
// the held stages are back in force at the office's start before the first look. Small, read once, then kept.

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { parseStoreSync } from '../durable/read.js';
import { writeJsonDurableSync } from '../durable/write.js';
import type { StageWaiver } from '../../shared/stage-gate.js';

export interface FloorRecord {
  /** The floor folder the waivers are for. */
  dir: string;
  waivers: StageWaiver[];
}

const cache = new Map<string, FloorRecord>();
const dirOf = (dataDir: string) => path.join(dataDir, 'stage-gate');
const fileOf = (dataDir: string, floorId: string) => path.join(dirOf(dataDir), `${floorId.replace(/[^\w.-]/g, '_')}.json`);

const valid = (w: StageWaiver) => !!w && typeof w.key === 'string' && (w.kind === 'adopt' || w.kind === 'waive' || w.kind === 'mode') && Array.isArray(w.stages) && typeof w.at === 'number' && ['pending', 'approved', 'rejected'].includes(w.state);

/** The project's record (empty when there is none yet). */
export function recordOf(dataDir: string, floorId: string, dir: string): FloorRecord {
  const file = fileOf(dataDir, floorId);
  let r = cache.get(file);
  if (!r) {
    try {
      const v = parseStoreSync(file) as Partial<FloorRecord>;
      r = { dir: typeof v.dir === 'string' ? v.dir : dir, waivers: Array.isArray(v.waivers) ? v.waivers.filter(valid).map((w) => ({ ...w, branches: Array.isArray(w.branches) ? w.branches : [] })) : [] };
    } catch {
      r = { dir, waivers: [] };
    }
    cache.set(file, r);
  }
  return r;
}

/** Keeps the project's record (a durable write). */
export function saveRecord(dataDir: string, floorId: string, r: FloorRecord): void {
  const file = fileOf(dataDir, floorId);
  writeJsonDurableSync(file, r);
  cache.set(file, r);
}

/** Every project's record on disk, by project id (the office's start). */
export function allRecords(dataDir: string): Map<string, FloorRecord> {
  const out = new Map<string, FloorRecord>();
  let names: string[] = [];
  try {
    names = readdirSync(dirOf(dataDir)).filter((n) => n.endsWith('.json'));
  } catch {
    return out;
  }
  for (const n of names) {
    const id = n.slice(0, -'.json'.length);
    const r = recordOf(dataDir, id, '');
    if (r.dir) out.set(id, r);
  }
  return out;
}

/** Forgets what was read (the tests). */
export function clearRecords(): void {
  cache.clear();
}
