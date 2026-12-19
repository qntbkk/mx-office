// The 3D view's scene (src/client/office3d/): the floor plan it builds from the 2D Office view's
// (shared/layout.ts) in the floor's palette and with its name (plan.ts, furniture.ts), the walls that cut
// down between the camera and the room (blocks.ts), and the instanced meshes it becomes, let go of on a
// floor switch (build.ts, renderer.ts disposeTree).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { InstancedMesh, Mesh } from 'three';
import { scenePlan, TITLE_AT } from '../src/client/office3d/plan.js';
import { CUTS, WALL_LOW, WALL_TALL, cutAway, turned, wingNorth, type Block } from '../src/client/office3d/blocks.js';
import { buildScene, targetHidden } from '../src/client/office3d/build.js';
import { disposeTree } from '../src/client/office3d/renderer.js';
import { hotspots, type HotspotActions } from '../src/client/pixel/hotspots.js';
import { frameFor } from '../src/client/pixel/frame.js';
import { FLOOR, PLANTS, WALL_T, WING, builtDesks, deskSeat, plantsAt, wingMinZ, DESK_BY_ID } from '../src/shared/layout.js';
import { ZONES } from '../src/shared/zones.js';
import { ROUTER_ROOM } from '../src/client/pixel/router-place.js';
import { floorPalette } from '../src/shared/floors.js';

const maple = floorPalette(0);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test('every desk on the floor is there to point at, where the floor plan has it, the back office’s as it’s built out', () => {
  for (const level of [0, 1, 2]) {
    const plan = scenePlan(level, maple);
    const desks = plan.targets.filter((t) => t.kind === 'desk');
    assert.deepEqual(desks.map((t) => t.id), builtDesks(level).map((d) => d.id), `level ${level}`);
    for (const t of desks) {
      const d = DESK_BY_ID.get(t.id)!;
      // The box takes in the desk and its chair: from the desk, a little toward its seat, turned the same way.
      const c = turned(d.x, d.z, d.rotY, 0, 0.35);
      assert.ok(near(t.x, c.x) && near(t.z, c.z) && t.rotY === d.rotY, t.id);
    }
  }
  assert.equal(scenePlan(0, maple).targets.filter((t) => t.kind === 'desk').length, 16);
  assert.equal(scenePlan(2, maple).targets.filter((t) => t.kind === 'desk').length, 20);
  assert.equal(scenePlan(9, maple).level, WING.rows, 'built out no further than the back office goes');
  // In front of a desk is its seat's side, the way shared/layout.ts deskSeat has it.
  for (const d of builtDesks(2)) {
    const s = deskSeat(d), q = turned(d.x, d.z, d.rotY, 0, 0.85);
    assert.ok(near(s.x, q.x) && near(s.z, q.z), d.id);
  }
});

test('the 3D view’s things to click are the 2D Office view’s, under the same ids', () => {
  const none = () => {};
  const actions: HotspotActions = {
    board: none, queue: none, whiteboard: none, meeting: none, floors: none, services: none, docs: none, station: none,
    hired: () => false,
    counts: () => ({ issues: 0, pulls: 0, queue: 0, services: 0 }),
    zones: () => [],
    say: { jukebox: () => '', machine: () => '', whiteboard: () => '', meeting: () => '' },
  };
  // The 2D view's spots are Jeff's desk (pixel/router-room.ts routerSpot, 'router-jeff') and the hotspots; its zone-* signposts (none here) aren't built in 3D.
  const flat = ['router-jeff', ...hotspots(frameFor(0), actions).map((h) => h.id)].sort();
  const deep = scenePlan(0, maple).targets.filter((t) => t.kind === 'hotspot').map((t) => t.id).sort();
  assert.deepEqual(deep, flat);
  for (const t of scenePlan(0, maple).targets) assert.ok(t.w > 0 && t.h > 0 && t.d > 0, `${t.id} has a size`);
});

test('Jeff’s room is where the 2D Office view has it: glass round it, his desk to click inside it', () => {
  const r = ROUTER_ROOM;
  const inside = (b: { x: number; z: number }) => b.x >= r.minX - 0.01 && b.x <= r.maxX + 0.01 && b.z >= r.minZ - 0.01 && b.z <= r.maxZ + 0.01;
  for (const level of [0, 2]) {
    const plan = scenePlan(level, maple);
    const jeff = plan.targets.find((t) => t.id === 'router-jeff');
    assert.ok(jeff && jeff.kind === 'hotspot' && inside(jeff), `level ${level}: his desk, in his room`);
    const glass = plan.blocks.filter((b) => b.glass && inside(b));
    assert.equal(glass.length, 4, 'glass west, east, and the south either side of the door');
    // Nobody's desk is in his room: he's no worker, and nobody else sits there.
    assert.ok(!plan.targets.some((t) => t.kind === 'desk' && inside(t)), 'no worker desks in it');
  }
  // The 3D page clicks it as the 2D one does: routerSpot first in its things, his judgements heard.
  const page = readFileSync(path.join(import.meta.dirname, '..', 'src/client/office3d.ts'), 'utf8');
  assert.match(page, /return \[routerSpot\(f, stage\), \.\.\.hotspots\(f, hotspotActions\(\)\)\];/);
  assert.match(page, /routerMessage\(msg\);/);
  assert.match(page, /startRouter\(\(\) => store\.floor\);/);
});

test('the floor is in the project’s palette, with each team’s patch and its name on it', () => {
  const colors = (b: Block[]) => new Set(b.map((x) => x.color));
  for (const i of [0, 3, 6]) {
    const p = floorPalette(i);
    const plan = scenePlan(0, p, '  Big Spike  ');
    const floor = plan.blocks.find((b) => b.w === FLOOR.maxX - FLOOR.minX && b.d === FLOOR.maxZ - FLOOR.minZ);
    assert.equal(floor?.color, p.floor, `${p.name}: the boards`);
    assert.ok(near(floor!.y + floor!.h, 0), 'its top is the floor, y 0');
    assert.ok(colors(plan.blocks).has(p.wall) && colors(plan.blocks).has(p.trim), `${p.name}: its walls and trim`);
    assert.equal(plan.title.text, 'Big Spike');
    assert.deepEqual({ x: plan.title.x, z: plan.title.z, w: plan.title.w, d: plan.title.d }, TITLE_AT);
  }
  assert.equal(scenePlan(0, maple).title.text, '', 'no name, nothing written');
  // Each team's patch, its colour along its front.
  const plan = scenePlan(0, maple);
  for (const z of ZONES) assert.ok(plan.blocks.some((b) => b.color === z.color && near(b.x, (z.area.minX + z.area.maxX) / 2) && b.h < 0.05), z.name);
  // A plant fewer by the back office once it's built, as on the 2D view.
  const pots = (level: number) => scenePlan(level, maple).blocks.filter((b) => b.color === '#dfe4ea').length;
  assert.equal(pots(0), PLANTS.length);
  assert.equal(pots(2), plantsAt(2).length);
});

test('everything stands on the floor, inside the building, the back office included once it’s built', () => {
  for (const level of [0, 2]) {
    const plan = scenePlan(level, maple);
    const b = plan.bounds;
    assert.equal(b.minZ, wingMinZ(level));
    const t = WALL_T + 0.01;
    for (const x of [...plan.blocks, ...plan.targets]) {
      assert.ok([x.x, x.y, x.z, x.w, x.h, x.d].every(Number.isFinite) && x.w > 0 && x.h > 0 && x.d > 0, JSON.stringify(x));
      assert.ok(x.y >= -0.25 && x.y + x.h <= WALL_TALL + 1e-9, `from the floor to the ceiling: ${JSON.stringify(x)}`);
      // Its corners, turned as it is.
      const c = Math.abs(Math.cos(x.rotY ?? 0)), s = Math.abs(Math.sin(x.rotY ?? 0));
      const ex = (x.w * c + x.d * s) / 2, ez = (x.w * s + x.d * c) / 2;
      assert.ok(x.x - ex >= b.minX - t && x.x + ex <= b.maxX + t && x.z - ez >= b.minZ - t && x.z + ez <= b.maxZ + t, `inside: ${JSON.stringify(x)}`);
    }
  }
  // Built out, the north wall stops at the back office, which has walls of its own.
  const cuts = (level: number) => new Set(scenePlan(level, maple).blocks.flatMap((b) => (b.cut ? [b.cut.key] : [])));
  assert.deepEqual([...cuts(0)].sort(), ['east', 'north', 'south', 'west']);
  assert.deepEqual([...cuts(2)].sort(), ['east', 'north', 'south', 'west', 'wing-north-2', 'wing-west']);
  const north = scenePlan(2, maple).blocks.find((b) => b.cut === CUTS.north && b.h === WALL_TALL - WALL_LOW)!;
  assert.ok(near(north.x + north.w / 2, WING.minX), 'the north wall ends where the back office begins');
});

test('the walls between the camera and the room cut down to a stub, and what hangs on them goes with them', () => {
  // The fitted camera, from the south-east and outside the south wall: the south wall goes, the rest stand.
  const fitted = { x: 12, z: 23 };
  assert.deepEqual(Object.entries(CUTS).filter(([, c]) => cutAway(c, fitted)).map(([k]) => k), ['south']);
  assert.deepEqual(Object.entries(CUTS).filter(([, c]) => cutAway(c, { x: -30, z: -30 })).map(([k]) => k), ['north', 'west', 'wingWest']);
  assert.deepEqual(Object.entries(CUTS).filter(([, c]) => cutAway(c, { x: 0, z: 0 })).map(([k]) => k), [], 'straight down from above: none');
  assert.equal(cutAway(wingNorth(2), { x: 15, z: wingMinZ(2) - 1 }), true);
  // The back office's west wall only from out past it to the north-west, where it would hide the back office.
  assert.equal(cutAway(CUTS.wingWest, { x: 0, z: FLOOR.minZ - 5 }), true);
  assert.equal(cutAway(CUTS.wingWest, { x: 0, z: FLOOR.minZ + 5 }), false);
  const plan = scenePlan(0, maple);
  // Every wall: a stub that always stands, and the rest above it with the wall's cut.
  const walls = plan.blocks.filter((b) => b.h === WALL_TALL - WALL_LOW);
  assert.equal(walls.length, 4);
  for (const w of walls) {
    assert.ok(w.cut && near(w.y, WALL_LOW));
    assert.ok(plan.blocks.some((s) => !s.cut && s.y === 0 && s.h === WALL_LOW && near(s.x, w.x) && near(s.z, w.z)), `${w.cut.key} has its stub`);
  }
  // The boards and screens on the walls, and their targets, go with their wall.
  const on = (id: string) => plan.targets.find((t) => t.id === id)?.cut?.key;
  assert.deepEqual(['issues', 'queue', 'pulls', 'services', 'tv', 'machine'].map(on), ['north', 'north', 'north', 'east', 'east', 'west']);
  assert.equal(on('whiteboard'), undefined, 'the whiteboard stands on its own');
});

test('the scene is a few instanced meshes, its walls cut down as the camera turns, and all of it let go of on a floor switch', () => {
  const plan = scenePlan(2, maple);
  const scene = buildScene(plan);
  const meshes: InstancedMesh[] = [];
  scene.root.traverse((o) => o instanceof InstancedMesh && meshes.push(o));
  assert.equal(meshes.reduce((n, m) => n + m.count, 0), plan.blocks.length, 'every box an instance');
  assert.ok(meshes.length <= 12, `${meshes.length} draw calls for the floor`);
  assert.equal(scene.targets.children.length, plan.targets.length);
  assert.ok(scene.targets.children.every((t) => t instanceof Mesh && !(t.material as { visible: boolean }).visible), 'targets are never drawn');
  // Cutting: from the fitted side the south wall goes, and turning round to the north brings it back.
  assert.equal(scene.cut({ x: 12, z: 23 }), true);
  assert.equal(scene.root.getObjectByName('wall-south')?.visible, false);
  assert.equal(scene.cut({ x: 12, z: 23 }), false, 'nothing changed, nothing to draw');
  const board = scene.targets.children.find((t) => t.userData.id === 'issues')!;
  assert.equal(targetHidden(scene, board), false);
  scene.cut({ x: 0, z: -40 });
  assert.equal(scene.root.getObjectByName('wall-south')?.visible, true);
  assert.equal(targetHidden(scene, board), true, 'the north wall is down: its boards are too');
  // Let go of: every geometry and material, and out of the scene.
  let freed = 0;
  scene.root.traverse((o) => {
    if (o instanceof Mesh) {
      o.geometry.addEventListener('dispose', () => freed++);
      (o.material as { addEventListener(t: string, f: () => void): void }).addEventListener('dispose', () => freed++);
    }
  });
  const parent = new Mesh();
  parent.add(scene.root);
  disposeTree(scene.root);
  assert.ok(freed > 0 && !scene.root.parent, 'freed and taken out');
});
