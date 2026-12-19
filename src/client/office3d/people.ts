// The people in the 3D view: a low-poly figure for each of the floor's workers, in its own shirt colour,
// at its desk (diff.ts placeOf), with a ring at its feet and a bead over its head in its status colour
// (status.ts). Live updates only touch who changed (diff.ts): someone new is added, someone gone is let
// go of, a move walks the figure over to its new seat (drawing only while it walks), and a new status
// swaps the ring's material. Nothing idles, so a still office draws nothing. The bean bags that are out
// (shared/layout.ts beanbagsOut) are here too, since who sits where decides them.

import { BoxGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry, RingGeometry, SphereGeometry, Vector3 } from 'three';
import type { WorkerInfo } from '../../shared/protocol';
import { BEANBAGS, beanbagsOut } from '../../shared/layout';
import { STATUS_COLOR, type Standing } from './status';
import { diffPeople, placeOf, seenOf, unchanged, type Place, type Seen } from './diff';

/** How long a walk to another seat takes. */
const WALK_MS = 700;
/** Where the body starts: on a chair, down on a bean bag, or on legs. */
const BASE = { chair: 0.45, beanbag: 0.22, stand: 0.78 } as const;
/** How far over the body's base the name goes. */
const LABEL_UP = 1.32;

interface Figure {
  group: Group;
  body: Group;
  legs: Mesh;
  shirt: MeshLambertMaterial;
  marks: Mesh[];
  place: Place;
  walk?: { from: Vector3; to: Place; start: number };
}

export interface OfficePeople {
  root: Group;
  /** Brings the figures up to date with the floor's workers (built out `level` rows): true when anything changed. */
  sync(workers: Iterable<WorkerInfo>, level: number, now: number): boolean;
  /** Moves the walks on: true while someone's still walking. */
  step(now: number): boolean;
  /** Where each one's name goes, over their head, by worker id. */
  heads(): ReadonlyMap<string, Vector3>;
  /** Where someone is on the floor, for the camera to turn to them. */
  at(id: string): Place | undefined;
}

export function officePeople(): OfficePeople {
  const root = new Group();
  root.name = 'people';
  const geo = {
    legs: new BoxGeometry(0.34, BASE.stand, 0.22),
    torso: new CylinderGeometry(0.19, 0.25, 0.6, 6),
    head: new IcosahedronGeometry(0.17, 0),
    eyes: new BoxGeometry(0.18, 0.05, 0.04),
    ring: new RingGeometry(0.42, 0.56, 16).rotateX(-Math.PI / 2),
    bead: new OctahedronGeometry(0.11, 0),
    beanbag: new SphereGeometry(0.5, 10, 6),
  };
  const mat = {
    skin: new MeshLambertMaterial({ color: '#f1c9a5' }),
    trousers: new MeshLambertMaterial({ color: '#3a4660' }),
    eyes: new MeshLambertMaterial({ color: '#1d2333' }),
    beanbag: new MeshLambertMaterial({ color: '#4a6aa0' }),
  };
  // One material per status, shared: a new status is a material swap, not a new one.
  const status = new Map((Object.keys(STATUS_COLOR) as Standing[]).map((s) => [s, new MeshBasicMaterial({ color: STATUS_COLOR[s] })]));

  const bags = new Map(BEANBAGS.map((b) => {
    const m = new Mesh(geo.beanbag, mat.beanbag);
    m.scale.set(1, 0.45, 1);
    m.position.set(b.x, 0.2, b.z);
    m.visible = false;
    m.userData = { kind: 'desk', id: b.id };
    root.add(m);
    return [b.id, m] as const;
  }));

  const figures = new Map<string, Figure>();
  const seen = new Map<string, Seen>();
  const heads = new Map<string, Vector3>();

  function seat(f: Figure, p: Place) {
    f.place = p;
    f.group.position.set(p.x, 0, p.z);
    f.group.rotation.y = p.rotY;
    f.legs.visible = !p.sit;
    f.body.position.y = p.sit ? BASE[p.sit] : BASE.stand;
  }
  function add(w: WorkerInfo, p: Place) {
    const group = new Group();
    group.name = `worker-${w.id}`;
    group.userData = { kind: 'worker', id: w.id };
    const shirt = new MeshLambertMaterial({ color: w.color });
    const legs = new Mesh(geo.legs, mat.trousers);
    legs.position.y = BASE.stand / 2;
    const body = new Group();
    const torso = new Mesh(geo.torso, shirt);
    torso.position.y = 0.3;
    const head = new Mesh(geo.head, mat.skin);
    head.position.y = 0.79;
    // Its eyes on its front, so you can tell which way it faces.
    const eyes = new Mesh(geo.eyes, mat.eyes);
    eyes.position.set(0, 0.82, 0.15);
    const bead = new Mesh(geo.bead, status.get(seenOf(w).status));
    bead.position.y = 1.12;
    body.add(torso, head, eyes, bead);
    const ring = new Mesh(geo.ring, bead.material);
    ring.position.y = 0.025;
    group.add(legs, body, ring);
    root.add(group);
    const f: Figure = { group, body, legs, shirt, marks: [ring, bead], place: p };
    seat(f, p);
    figures.set(w.id, f);
  }
  function remove(id: string) {
    const f = figures.get(id);
    if (!f) return;
    f.shirt.dispose();
    f.group.removeFromParent();
    figures.delete(id);
    heads.delete(id);
  }

  function step(now: number): boolean {
    let walking = false;
    for (const f of figures.values()) {
      if (!f.walk) continue;
      const t = Math.min(1, (now - f.walk.start) / WALK_MS);
      const e = t * t * (3 - 2 * t);
      f.group.position.set(f.walk.from.x + (f.walk.to.x - f.walk.from.x) * e, 0, f.walk.from.z + (f.walk.to.z - f.walk.from.z) * e);
      if (t < 1) walking = true;
      else {
        seat(f, f.walk.to);
        f.walk = undefined;
      }
    }
    return walking;
  }

  return {
    root,
    sync(workers, level, now) {
      const list = [...workers];
      const d = diffPeople(seen, list);
      for (const id of d.remove) (remove(id), seen.delete(id));
      for (const w of d.add) {
        const p = placeOf(w.deskId);
        if (p) add(w, p);
      }
      for (const w of d.move) {
        const f = figures.get(w.id), p = placeOf(w.deskId);
        if (!p) remove(w.id);
        else if (!f) add(w, p);
        else f.walk = { from: f.group.position.clone(), to: p, start: now };
      }
      for (const w of d.recolor) {
        const f = figures.get(w.id);
        if (!f) continue;
        f.shirt.color.set(w.color);
        for (const m of f.marks) m.material = status.get(seenOf(w).status)!;
      }
      for (const w of list) seen.set(w.id, seenOf(w));
      // The bean bags out: every one in use, and the next free one once the desks are full.
      const taken = new Set(list.map((w) => w.deskId));
      const out = beanbagsOut((id) => taken.has(id), level);
      let bagged = false;
      for (const [id, m] of bags) if (m.visible !== out.has(id)) ((m.visible = out.has(id)), (bagged = true));
      return !unchanged(d) || bagged;
    },
    step,
    heads() {
      for (const [id, f] of figures) {
        const p = f.group.position;
        const v = heads.get(id) ?? new Vector3();
        heads.set(id, v.set(p.x, f.body.position.y + LABEL_UP, p.z));
      }
      return heads;
    },
    at: (id) => figures.get(id)?.place,
  };
}
