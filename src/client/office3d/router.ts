// Jeff's room in the 3D view, where the 2D Office view has it (pixel/router-place.ts): a glass office on
// the open floor with its back wall to the north, his switchboard and trays on it, and Jeff at his desk
// facing the room. He's the office's quick judge, not a worker, so he's boxes here like the furniture,
// never one of the people (people.ts). His desk is the 2D view's 'router-jeff' hotspot under the same id,
// so a click opens his card (pixel/router-room.ts routerSpot). No three.js here, so it's tested in Node.

import { JEFF_LOOK } from '../pixel/chars';
import { ROUTER_ROOM, ROUTER_SEAT } from '../pixel/router-place';
import { C } from '../pixel/sprites';
import { slab, type Block, type Target } from './blocks';

const SUIT = '#3a3f4b';
const BACK_WALL = 2.4;
const GLASS = 2.2;

export function routerRoom(): { blocks: Block[]; targets: Target[] } {
  const r = ROUTER_ROOM, w = r.maxX - r.minX;
  const sx = r.minX + w * ROUTER_SEAT.across, sz = r.minZ + ROUTER_SEAT.back;
  const b = (x: number, y: number, z: number, bw: number, h: number, d: number, color: string, glass = false): Block => ({ x, y, z, w: bw, h, d, color, ...(glass ? { glass } : {}) });
  const door = { x0: r.minX + w * 0.7, x1: r.minX + w * 0.7 + 0.9 };
  const blocks: Block[] = [
    // The carpet, its accent along the front; the back wall, the switchboard and the trays' rack on it.
    slab(r.minX, r.maxX, r.minZ, r.maxZ, 0.014, '#e9dcc8'),
    slab(r.minX, r.maxX, r.maxZ - 0.15, r.maxZ, 0.016, C.amber),
    b((r.minX + r.maxX) / 2, 0, r.minZ + 0.05, w, BACK_WALL, 0.1, C.wall),
    b(r.minX + 1.3, 1.2, r.minZ + 0.13, 2, 0.6, 0.06, C.ink),
    b(r.maxX - 1.2, 0, r.minZ + 0.6, 0.8, 1.9, 0.5, '#56637a'),
    // Glass west, east and south, the door's gap in the south.
    b(r.minX, 0, (r.minZ + r.maxZ) / 2, 0.05, GLASS, r.maxZ - r.minZ, C.window, true),
    b(r.maxX, 0, (r.minZ + r.maxZ) / 2, 0.05, GLASS, r.maxZ - r.minZ, C.window, true),
    b((r.minX + door.x0) / 2, 0, r.maxZ, door.x0 - r.minX, GLASS, 0.05, C.window, true),
    b((door.x1 + r.maxX) / 2, 0, r.maxZ, r.maxX - door.x1, GLASS, 0.05, C.window, true),
    // His chair, him in his suit and his own colour's tie, and his desk in front of him.
    b(sx, 0.42, sz, 0.55, 0.1, 0.55, '#5a2a30'),
    b(sx, 0.42, sz - 0.3, 0.55, 0.7, 0.08, '#5a2a30'),
    b(sx, 0.52, sz, 0.46, 0.62, 0.3, SUIT),
    b(sx, 0.72, sz + 0.16, 0.08, 0.36, 0.02, JEFF_LOOK.shirt),
    b(sx, 1.16, sz, 0.3, 0.3, 0.28, JEFF_LOOK.skin),
    b(sx, 1.42, sz - 0.02, 0.32, 0.08, 0.3, JEFF_LOOK.hair),
    b(sx, 0.72, sz + 0.8, 2.4, 0.06, 0.8, '#a0714f'),
    b(sx, 0, sz + 1.1, 2.3, 0.72, 0.1, '#7a5238'),
  ];
  const targets: Target[] = [{ kind: 'hotspot', id: 'router-jeff', x: sx, y: 0, z: sz + 0.4, w: 2.6, h: 1.6, d: 1.8 }];
  return { blocks, targets };
}
