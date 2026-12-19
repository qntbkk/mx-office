// What the 3D view's scene is made of (plan.ts, furniture.ts): boxes (`Block`), so the whole floor is a
// few instanced meshes (build.ts), and the boxes to point at (`Target`). The walls between the camera
// and the room are cut down to a stub as it turns (`Cut`), so you always see in: a wall's upper part, and
// what hangs on it, go while the camera is on its outer side. No three.js here, so it's tested in Node.

import { FLOOR, WING, wingMinZ } from '../../shared/layout';

/** How tall the walls stand, and the stub they're cut down to when they're between the camera and the room. */
export const WALL_TALL = 4.2;
export const WALL_LOW = 0.45;

/**
 * A wall's outer side: while the camera is past it (nx·x + nz·z > at for each of its `planes`: the wall's
 * outward normal and its line, and for the back office's west wall the old north wall's too), the wall
 * stands cut down and whatever's marked with this is hidden.
 */
export interface Cut {
  key: string;
  planes: readonly (readonly [nx: number, nz: number, at: number])[];
}

/** A box: its middle at (x, z), standing from y up h; w along x and d along z before it's turned rotY. */
export interface Block {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  color: string;
  rotY?: number;
  /** See-through, like the meeting room's walls. */
  glass?: boolean;
  cut?: Cut;
}

/** Something to point at: a desk (its id) or one of the 2D view's hotspots (pixel/hotspots.ts, the same ids). */
export interface Target {
  kind: 'desk' | 'hotspot';
  id: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY?: number;
  cut?: Cut;
}

/** Whether the camera at (x, z) is on `cut`'s outer side, so the wall is down and what hangs on it hidden. */
export function cutAway(cut: Cut, cam: { x: number; z: number }): boolean {
  return cut.planes.every(([nx, nz, at]) => nx * cam.x + nz * cam.z > at);
}

/** The room's four walls' outer sides, and the back office's west wall's: west of it and north of the room. */
export const CUTS = {
  north: { key: 'north', planes: [[0, -1, -FLOOR.minZ]] },
  south: { key: 'south', planes: [[0, 1, FLOOR.maxZ]] },
  east: { key: 'east', planes: [[1, 0, FLOOR.maxX]] },
  west: { key: 'west', planes: [[-1, 0, -FLOOR.minX]] },
  wingWest: { key: 'wing-west', planes: [[-1, 0, -WING.minX], [0, -1, -FLOOR.minZ]] },
} satisfies Record<string, Cut>;
/** The back office's north wall's outer side, built out `level` rows. */
export const wingNorth = (level: number): Cut => ({ key: `wing-north-${level}`, planes: [[0, -1, -wingMinZ(level)]] });

/** A flat box on the ground from (x0, z0) to (x1, z1), its top `top` above the floor. */
export function slab(x0: number, x1: number, z0: number, z1: number, top: number, color: string, thick = 0.02): Block {
  return { x: (x0 + x1) / 2, y: top - thick, z: (z0 + z1) / 2, w: x1 - x0, h: thick, d: z1 - z0, color };
}

/**
 * A point `side` metres along and `out` metres in front of (x, z), turned rotY the way three.js turns
 * things round y: in front is +z before turning, a desk's seat side (shared/layout.ts deskSeat).
 */
export function turned(x: number, z: number, rotY: number, side: number, out: number): { x: number; z: number } {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  return { x: x + side * c + out * s, z: z - side * s + out * c };
}
