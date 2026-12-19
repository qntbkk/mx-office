// What the 3D view builds, worked out from the same floor plan as the 2D Office view (shared/layout.ts,
// in metres, y up): the floor in the project's palette (shared/floors.ts, its `palette` in floors.json)
// with each team's patch on it (shared/zones.ts), the walls with their windows and doors, and the
// project's name on the floor. The furniture and the things to click are furniture.ts's, Jeff's room is
// router.ts's; it's all boxes (blocks.ts) for build.ts to turn into meshes. No three.js here, so it's
// tested in Node.

import { BALCONY_DOOR, EXIT_DOOR, FLOOR, SEATING_BY_ID, WALL_T, WINDOWS, WING, wingLevel, wingMinZ, type Opening } from '../../shared/layout';
import { ZONES } from '../../shared/zones';
import type { FloorPalette } from '../../shared/floors';
import { C } from '../pixel/sprites';
import { darken, mix } from '../pixel/paint';
import { floorBounds, type Bounds } from './fit';
import { furniture } from './furniture';
import { routerRoom } from './router';
import { CUTS, WALL_LOW, WALL_TALL, slab, wingNorth, type Block, type Cut, type Target } from './blocks';

/** The project's name, written on the open floor south of the desks. */
export interface Title {
  text: string;
  x: number;
  z: number;
  w: number;
  d: number;
  color: string;
}

export interface ScenePlan {
  level: number;
  blocks: Block[];
  targets: Target[];
  title: Title;
  bounds: Bounds;
}

/** The floor: its trim round the edge, the boards, the back office's, each team's patch and the lounge's rug. */
function floors(level: number, p: FloorPalette): Block[] {
  const t = WALL_T;
  const out = [slab(FLOOR.minX - t, FLOOR.maxX + t, FLOOR.minZ - t, FLOOR.maxZ + t, -0.01, p.trim, 0.2), slab(FLOOR.minX, FLOOR.maxX, FLOOR.minZ, FLOOR.maxZ, 0, p.floor)];
  if (level > 0) out.push(slab(WING.minX - t, WING.maxX + t, wingMinZ(level) - t, FLOOR.minZ, -0.01, p.trim, 0.2), slab(WING.minX, WING.maxX, wingMinZ(level), FLOOR.minZ, 0, p.floorAlt));
  // Each team's patch, tinted toward its colour as the 2D view's are (pixel/zones.ts), with a strip of it along the front.
  for (const z of ZONES) {
    const a = z.area;
    out.push(slab(a.minX, a.maxX, a.minZ, a.maxZ, 0.01, mix(p.floor, z.color, 0.28)), slab(a.minX, a.maxX, a.maxZ - 0.18, a.maxZ, 0.012, z.color));
  }
  const couch = SEATING_BY_ID.get('couch');
  if (couch) out.push(slab(couch.x - 1, FLOOR.maxX - 0.6, -3.4, 3.4, 0.01, C.rug));
  return out;
}

/** A straight wall: the stub that always stands (a shade darker, like a skirting board), and the rest above it that goes when the camera's past `cut`. */
function wall(x0: number, x1: number, z0: number, z1: number, color: string, cut: Cut): Block[] {
  const base = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
  return [
    { ...base, y: 0, h: WALL_LOW, color: darken(color, 0.12) },
    { ...base, y: WALL_LOW, h: WALL_TALL - WALL_LOW, color, cut },
  ];
}

/** A window or a door in an outside wall: a pane on the wall's inside face, gone with the wall's upper part. */
function opening(o: Opening, p: FloorPalette): Block {
  const color = o === BALCONY_DOOR ? C.windowLight : o.y0 === 0 ? darken(p.trim, 0.2) : C.window;
  const h = o.y1 - o.y0, inset = 0.04;
  if (o.wall === 'west') return { x: FLOOR.minX + inset / 2, y: o.y0, z: o.u, w: inset, h, d: o.width, color, cut: CUTS.west };
  if (o.wall === 'east') return { x: FLOOR.maxX - inset / 2, y: o.y0, z: o.u, w: inset, h, d: o.width, color, cut: CUTS.east };
  const north = o.wall === 'north';
  return { x: o.u, y: o.y0, z: north ? FLOOR.minZ + inset / 2 : FLOOR.maxZ - inset / 2, w: o.width, h, d: inset, color, cut: north ? CUTS.north : CUTS.south };
}

/** The outside walls, and the back office's once it's built, with their windows and doors (the loft's high windows left out). */
function walls(level: number, p: FloorPalette): Block[] {
  const t = WALL_T, c = p.wall, back = wingMinZ(level);
  const out = [
    ...wall(FLOOR.minX - t, level > 0 ? WING.minX : FLOOR.maxX + t, FLOOR.minZ - t, FLOOR.minZ, c, CUTS.north),
    ...wall(FLOOR.minX - t, FLOOR.maxX + t, FLOOR.maxZ, FLOOR.maxZ + t, c, CUTS.south),
    ...wall(FLOOR.minX - t, FLOOR.minX, FLOOR.minZ - t, FLOOR.maxZ + t, c, CUTS.west),
    ...wall(FLOOR.maxX, FLOOR.maxX + t, back - t, FLOOR.maxZ + t, c, CUTS.east),
  ];
  if (level > 0) out.push(...wall(WING.minX - t, WING.minX, back - t, FLOOR.minZ, c, CUTS.wingWest), ...wall(WING.minX - t, FLOOR.maxX + t, back - t, back, c, wingNorth(level)));
  return [...out, ...[...WINDOWS.filter((w) => w.y0 < 3), EXIT_DOOR, BALCONY_DOOR].map((o) => opening(o, p))];
}

/** Where the project's name goes: across the open floor between the south pods and the bookshelf. */
export const TITLE_AT = { x: -4.5, z: 9.9, w: 12, d: 1.8 } as const;

/** Everything the 3D view builds for a floor built out `level` rows (see WING), in `palette`, with the project called `name`. */
export function scenePlan(level: number, palette: FloorPalette, name = ''): ScenePlan {
  const l = wingLevel(level);
  const f = furniture(l, palette), jeff = routerRoom();
  return {
    level: l,
    blocks: [...floors(l, palette), ...walls(l, palette), ...f.blocks, ...jeff.blocks],
    targets: [...f.targets, ...jeff.targets],
    title: { text: name.trim(), ...TITLE_AT, color: darken(palette.trim, 0.25) },
    bounds: floorBounds(l),
  };
}
