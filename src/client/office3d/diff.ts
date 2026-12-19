// Who's where in the 3D view, and what changed since the last look: each worker's place from its desk
// (shared/layout.ts, the 2D Office view's seats), and the difference between two looks at the floor's
// workers, so the people layer (people.ts) adds, takes away, walks over or recolours only those, never
// building the scene again. No three.js here, so it's tested in Node.

import type { WorkerInfo } from '../../shared/protocol';
import { DESK_BY_ID, KIOSK, deskSeat } from '../../shared/layout';
import { statusOf, type Standing } from './status';

/** Where someone is: on the floor at (x, z), facing rotY (three.js's turn round y), and sitting or standing. */
export interface Place {
  x: number;
  z: number;
  rotY: number;
  sit: 'chair' | 'beanbag' | false;
}

/**
 * A worker's place from its desk id: in the chair at a desk or the meeting table (facing it), down on a
 * bean bag, or standing behind a board agent's kiosk facing the room. Nowhere for an id the floor hasn't got.
 */
export function placeOf(deskId: string): Place | undefined {
  const d = DESK_BY_ID.get(deskId);
  if (!d) return;
  // At rotY 0 a desk's worker sits on its +z side facing -z: half a turn from three.js's front (+z).
  const rotY = d.rotY + Math.PI;
  if (d.station) return { ...deskSeat(d, KIOSK.stand), rotY, sit: false };
  if (d.beanbag) return { x: d.x, z: d.z, rotY, sit: 'beanbag' };
  return { ...deskSeat(d), rotY, sit: 'chair' };
}

/** What the people layer last drew someone as. */
export interface Seen {
  deskId: string;
  status: Standing;
  color: string;
  name: string;
}

export const seenOf = (w: WorkerInfo): Seen => ({ deskId: w.deskId, status: statusOf(w), color: w.color, name: w.name });

/** What changed: new people, ids gone, people at another desk, a new status or shirt colour, a new name. */
export interface PeopleDiff {
  add: WorkerInfo[];
  remove: string[];
  move: WorkerInfo[];
  recolor: WorkerInfo[];
  rename: WorkerInfo[];
}

export function diffPeople(before: ReadonlyMap<string, Seen>, workers: Iterable<WorkerInfo>): PeopleDiff {
  const out: PeopleDiff = { add: [], remove: [], move: [], recolor: [], rename: [] };
  const here = new Set<string>();
  for (const w of workers) {
    here.add(w.id);
    const was = before.get(w.id);
    if (!was) {
      out.add.push(w);
      continue;
    }
    const now = seenOf(w);
    if (was.deskId !== now.deskId) out.move.push(w);
    if (was.status !== now.status || was.color !== now.color) out.recolor.push(w);
    if (was.name !== now.name) out.rename.push(w);
  }
  for (const id of before.keys()) if (!here.has(id)) out.remove.push(id);
  return out;
}

/** Whether nothing changed. */
export const unchanged = (d: PeopleDiff) => !d.add.length && !d.remove.length && !d.move.length && !d.recolor.length && !d.rename.length;
