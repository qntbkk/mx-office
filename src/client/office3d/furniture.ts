// What stands on the 3D view's floor (plan.ts), from the same places as the 2D Office view's
// (shared/layout.ts): the desks and their chairs (the back office's once it's built), the board agents'
// kiosks, the meeting room, the boards and screens on the walls, the whiteboard, the bookshelf, the
// lounge, the kitchen, the gong, the elevator and the plants, all boxes (blocks.ts) in the 2D view's
// colours (pixel/sprites.ts). And what to point at: each desk, and each of the 2D view's hotspots
// (pixel/hotspots.ts) under the same id, so a click does what it does there.

import {
  BOARDS,
  BOOKSHELF,
  CABINET,
  DESK_SIZE,
  ELEVATOR,
  ELEVATOR_FRONT,
  FLOOR,
  GONG,
  JUKEBOX,
  KIOSK,
  MACHINE_MONITOR,
  MEETING_ROOM,
  MEETING_SEATS,
  MEETING_TABLE,
  SEATING_BY_ID,
  STATIONS,
  STATION_AGENT,
  TV,
  WHITEBOARD,
  builtDesks,
  plantsAt,
  type DeskDef,
} from '../../shared/layout';
import type { FloorPalette } from '../../shared/floors';
import { C } from '../pixel/sprites';
import { KITCHEN } from '../pixel/props';
import { darken } from '../pixel/paint';
import { CUTS, WALL_TALL, turned, type Block, type Target } from './blocks';

type Box = Omit<Block, 'color'>;
const box = (x: number, y: number, z: number, w: number, h: number, d: number, more: Partial<Box> = {}): Box => ({ x, y, z, w, h, d, ...more });

export function furniture(level: number, p: FloorPalette): { blocks: Block[]; targets: Target[] } {
  const blocks: Block[] = [];
  const targets: Target[] = [];
  const add = (b: Box, color: string) => blocks.push({ ...b, color });
  const spot = (id: string, b: Box, kind: Target['kind'] = 'hotspot') => targets.push({ kind, id, ...b });

  /** A piece of furniture turned like `d` (its front, +z, toward the seat): `side` along it, `out` toward the seat. */
  const at = (d: { x: number; z: number; rotY: number }, side: number, out: number, y: number, w: number, h: number, depth: number) => {
    const q = turned(d.x, d.z, d.rotY, side, out);
    return box(q.x, y, q.z, w, h, depth, { rotY: d.rotY });
  };
  const chair = (d: DeskDef, out: number) => {
    add(at(d, 0, out, 0, 0.1, 0.42, 0.1), C.chair);
    add(at(d, 0, out, 0.42, 0.5, 0.1, 0.5), C.chair);
    add(at(d, 0, out + 0.24, 0.42, 0.5, 0.55, 0.08), C.chairTop);
  };

  // The desks: a top on two end panels, a monitor at the far side, and a chair on the seat side.
  const { width: dw, depth: dd, height: dh } = DESK_SIZE;
  for (const d of builtDesks(level)) {
    add(at(d, 0, 0, dh - 0.06, dw, 0.06, dd), C.desk);
    for (const side of [-1, 1]) add(at(d, side * (dw / 2 - 0.05), 0, 0, 0.06, dh - 0.06, dd - 0.1), C.deskFront);
    add(at(d, 0, -dd / 2 + 0.2, dh + 0.04, 0.62, 0.4, 0.05), C.laptop);
    chair(d, 0.75);
    spot(d.id, at(d, 0, 0.35, 0, dw, 1.2, dd + 0.8), 'desk');
  }

  // The board agents' kiosks, in each one's colour, waiting for someone to ask it something.
  for (const s of STATIONS) {
    add(box(s.x, 0, s.z, KIOSK.width, KIOSK.height + 0.4, KIOSK.depth), s.station ? STATION_AGENT[s.station].color : C.teal);
    add(box(s.x, KIOSK.height + 0.4, s.z, KIOSK.width + 0.08, 0.05, KIOSK.depth + 0.08), C.desk);
    spot(s.id, box(s.x, 0, s.z, KIOSK.width + 0.3, 1.5, KIOSK.depth + 0.3));
  }

  // The meeting room: glass on its two inside walls (the door's gap in the north one), the table and its chairs.
  const m = MEETING_ROOM;
  const glass: Partial<Box> = { glass: true };
  add(box((m.minX + m.door.x0) / 2, 0, m.minZ, m.door.x0 - m.minX, m.height, 0.05, glass), C.window);
  add(box((m.door.x1 + m.maxX) / 2, 0, m.minZ, m.maxX - m.door.x1, m.height, 0.05, glass), C.window);
  add(box(m.minX, 0, (m.minZ + m.maxZ) / 2, 0.05, m.height, m.maxZ - m.minZ, glass), C.window);
  const t = MEETING_TABLE;
  add(box(t.x, t.height - 0.06, t.z, t.width, 0.06, t.depth), C.wood);
  add(box(t.x, 0, t.z, t.width - 1, t.height - 0.06, 0.3), C.woodDark);
  for (const s of MEETING_SEATS) chair(s, 0.55);
  spot('meeting', box(t.x, 0, t.z, t.width + 0.4, 1.1, t.depth + 0.4));

  // The boards on the north wall: a frame, the board, and its colour along the top; gone with the wall's upper part.
  const north = { cut: CUTS.north };
  for (const id of ['issues', 'queue', 'pulls'] as const) {
    const b = BOARDS[id], y = b.y - b.height / 2;
    add(box(b.x, y - 0.1, FLOOR.minZ + 0.03, b.width + 0.2, b.height + 0.2, 0.06, north), C.ink);
    add(box(b.x, y, FLOOR.minZ + 0.08, b.width, b.height, 0.04, north), C.board);
    add(box(b.x, y + b.height - 0.35, FLOOR.minZ + 0.11, b.width, 0.35, 0.02, north), STATION_AGENT[id].color);
    spot(id, box(b.x, y, FLOOR.minZ + 0.2, b.width, b.height, 0.4, north));
  }
  // On the east wall: the services board and the TV; on the west, the office's machine's monitor.
  const sv = BOARDS.services, east = { cut: CUTS.east }, west = { cut: CUTS.west };
  add(box(FLOOR.maxX - 0.03, sv.y - sv.height / 2 - 0.1, sv.z, 0.06, sv.height + 0.2, sv.width + 0.2, east), C.ink);
  add(box(FLOOR.maxX - 0.08, sv.y - sv.height / 2, sv.z, 0.04, sv.height, sv.width, east), C.board);
  add(box(FLOOR.maxX - 0.11, sv.y + sv.height / 2 - 0.35, sv.z, 0.02, 0.35, sv.width, east), C.teal);
  spot('services', box(FLOOR.maxX - 0.2, sv.y - sv.height / 2, sv.z, 0.4, sv.height, sv.width, east));
  add(box(FLOOR.maxX - 0.08, TV.y - TV.height / 2, TV.z, 0.1, TV.height, TV.width, east), C.screenOff);
  spot('tv', box(FLOOR.maxX - 0.2, TV.y - TV.height / 2, TV.z, 0.4, TV.height, TV.width, east));
  const mm = MACHINE_MONITOR;
  add(box(FLOOR.minX + 0.05, mm.y - mm.height / 2, mm.z, 0.08, mm.height, mm.width, west), C.screen);
  spot('machine', box(FLOOR.minX + 0.2, mm.y - mm.height / 2, mm.z, 0.4, mm.height, mm.width, west));

  // The whiteboard on wheels, facing into the room.
  const wb = WHITEBOARD;
  add(box(wb.x, wb.bottom - 0.05, wb.z - 0.04, wb.width + 0.1, wb.height + 0.1, 0.04), C.glassEdge);
  add(box(wb.x, wb.bottom, wb.z, wb.width, wb.height, 0.05), C.board);
  for (const side of [-1, 1]) add(box(wb.x + side * (wb.width / 2 - 0.1), 0, wb.z - 0.04, 0.06, wb.bottom, 0.6), C.potDark);
  spot('whiteboard', box(wb.x, 0, wb.z, wb.width, wb.bottom + wb.height, 0.6));

  // The bookshelf against the south wall, three rows of books facing the room.
  const bs = BOOKSHELF;
  add(box(bs.x, 0, bs.z, bs.width, bs.height, bs.depth), C.woodDark);
  [C.red, C.teal, C.amber].forEach((c, i) => add(box(bs.x, 0.25 + i * 0.7, bs.z - 0.06, bs.width - 0.16, 0.42, bs.depth - 0.04), c));
  spot('bookshelf', box(bs.x, 0, bs.z, bs.width, bs.height, bs.depth + 0.2));

  // The lounge: the jukebox and the arcade cabinet against the east wall, and the couch facing the TV.
  const j = JUKEBOX;
  add(box(j.x, 0, j.z, j.depth, j.height, j.width), C.red);
  add(box(j.x - j.depth / 2, 0.5, j.z, 0.03, 0.8, j.width - 0.4), C.amber);
  spot('jukebox', box(j.x, 0, j.z, j.depth + 0.2, j.height, j.width));
  const cb = CABINET;
  add(box(cb.x, 0, cb.z, cb.depth, cb.height, cb.width), '#6d7ff2');
  add(box(cb.x - cb.depth / 2, 1.05, cb.z, 0.03, 0.5, cb.width - 0.2), C.screen);
  spot('arcade', box(cb.x, 0, cb.z, cb.depth + 0.2, cb.height, cb.width));
  const couch = SEATING_BY_ID.get('couch');
  if (couch) {
    add(at(couch, 0, 0, 0, 3.4, 0.45, 0.9), C.chair);
    add(at(couch, 0, -0.38, 0.45, 3.4, 0.45, 0.2), C.chairTop);
  }

  // The kitchen along the south wall, with its coffee machine.
  const k = KITCHEN, kz = FLOOR.maxZ - k.depth / 2;
  add(box((k.minX + k.maxX) / 2, 0, kz, k.maxX - k.minX, 0.86, k.depth), C.desk);
  add(box((k.minX + k.maxX) / 2, 0.86, kz, k.maxX - k.minX + 0.04, 0.05, k.depth + 0.04), C.deskEdge);
  add(box(k.coffee, 0.91, kz, 0.4, 0.45, 0.4), C.laptop);
  spot('coffee', box(k.coffee, 0, kz, 0.8, 1.5, k.depth + 0.2));

  // The gong on its frame by the north wall.
  for (const side of [-1, 1]) add(box(GONG.x + side * (GONG.width / 2 - 0.05), 0, GONG.z, 0.08, GONG.height - 0.2, 0.08), C.woodDark);
  add(box(GONG.x, GONG.height - 0.28, GONG.z, GONG.width, 0.08, 0.1), C.woodDark);
  add(box(GONG.x, 0.75, GONG.z, 1.2, 1.2, 0.06), C.amber);
  spot('gong', box(GONG.x, 0, GONG.z, GONG.width, GONG.height, 0.6));

  // The elevator's shaft, out from the north wall, with its doors facing the room.
  const e = ELEVATOR, ez = (FLOOR.minZ + ELEVATOR_FRONT) / 2;
  add(box(e.x, 0, ez, e.width, WALL_TALL, e.depth), darken(p.wall, 0.18));
  add(box(e.x, 0, ELEVATOR_FRONT + 0.02, e.doorWidth, e.doorHeight, 0.04), C.deskFront);
  add(box(e.x, 0, ELEVATOR_FRONT + 0.05, 0.03, e.doorHeight, 0.02), C.ink);
  spot('elevator', box(e.x, 0, ELEVATOR_FRONT, e.width, e.doorHeight + 0.4, 0.6));

  // The plants: a pot and two tiers of leaves, as big as each is.
  for (const [x, z, s] of plantsAt(level)) {
    add(box(x, 0, z, 0.45 * s, 0.45 * s, 0.45 * s), C.pot);
    add(box(x, 0.45 * s, z, 0.8 * s, 0.85 * s, 0.8 * s), C.leaf);
    add(box(x, 1.3 * s, z, 0.5 * s, 0.4 * s, 0.5 * s), C.leafLight);
  }
  return { blocks, targets };
}
