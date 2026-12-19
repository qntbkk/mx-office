// Pointing at things in the 3D view: what's under the pointer (a ray from the camera through it), its
// hover card (pixel/tips.ts, the 2D Office view's), and what a click, a right-click or a long press does
// (office3d.ts `use`, the 2D Office view's actions). People win over anything else there; a board on a
// wall that's cut down (build.ts) isn't there to hit, nor a bean bag that isn't out.

import { Raycaster, Vector2, type Object3D, type PerspectiveCamera } from 'three';
import { targetHidden, type OfficeScene } from './build';
import type { OfficeCamera } from './camera';

/** Something to act on: a worker, a desk or bean bag (by its id), or one of the 2D view's hotspots. */
export interface Picked {
  kind: 'worker' | 'desk' | 'hotspot';
  id: string;
}

export interface PointerParts {
  canvas: HTMLCanvasElement;
  stage: HTMLElement;
  tip: HTMLElement;
  cam: OfficeCamera;
  /** The people (people.ts) and the floor's targets (build.ts), as they are now. */
  layers(): { people: Object3D; scene?: OfficeScene };
  use(p: Picked): void;
  tipFor(p: Picked): HTMLElement[] | null;
  menu(id: string, x: number, y: number): void;
  /** The worker under the pointer (null: none), for its name to light up. */
  hover(id: string | null): void;
}

/** The thing `o` (or what it's part of) stands for, when it and everything it's in is shown. */
function tagged(o: Object3D | null): Picked | undefined {
  let found: Picked | undefined;
  for (; o; o = o.parent) {
    if (!o.visible) return;
    if (!found && o.userData.kind) found = { kind: o.userData.kind, id: o.userData.id };
  }
  return found;
}

/**
 * Which of what's under the pointer (nearest first) a click is for, as on the 2D Office view (pixel.ts
 * hitAt): a person first, even behind a thing's box (the meeting table's takes in the chairs round it);
 * then the nearest thing; a desk only when there's nothing else (its box takes in its chair and whoever's in it).
 */
export function pickOf(under: (Picked | undefined)[]): Picked | undefined {
  const first = (kind: Picked['kind']) => under.find((t) => t?.kind === kind);
  return first('worker') ?? first('hotspot') ?? first('desk');
}

export function officePointer(p: PointerParts): { pick(clientX: number, clientY: number): Picked | undefined } {
  const ray = new Raycaster();
  const at = new Vector2();
  const camera = (): PerspectiveCamera => p.cam.camera;

  function pick(clientX: number, clientY: number): Picked | undefined {
    const r = p.canvas.getBoundingClientRect();
    at.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(at, camera());
    const { people, scene } = p.layers();
    const hits = ray.intersectObjects(scene ? [people, scene.targets] : [people], true);
    return pickOf(hits.filter((hit) => !(scene && targetHidden(scene, hit.object))).map((hit) => tagged(hit.object)));
  }

  const hideTip = () => p.tip.classList.add('hidden');
  let over = '';
  p.canvas.addEventListener('pointermove', (e) => {
    if (e.buttons) return hideTip();
    const s = pick(e.clientX, e.clientY);
    const key = s ? `${s.kind}:${s.id}` : '';
    if (key !== over) {
      over = key;
      p.canvas.classList.toggle('point', !!s);
      p.hover(s?.kind === 'worker' ? s.id : null);
    }
    const body = s && p.tipFor(s);
    p.tip.classList.toggle('hidden', !body);
    if (!body) return;
    p.tip.replaceChildren(...body);
    // Beside the pointer, kept inside the office.
    const r = p.stage.getBoundingClientRect();
    const x = e.clientX - r.left + 16, y = e.clientY - r.top + 16;
    p.tip.style.left = `${Math.max(8, Math.min(x, r.width - p.tip.offsetWidth - 8))}px`;
    p.tip.style.top = `${y + p.tip.offsetHeight > r.height - 8 ? e.clientY - r.top - p.tip.offsetHeight - 12 : y}px`;
  });
  p.canvas.addEventListener('pointerleave', () => {
    over = '';
    hideTip();
    p.canvas.classList.remove('point');
    p.hover(null);
  });
  p.canvas.addEventListener('click', (e) => {
    if (p.cam.dragged()) return;
    const s = pick(e.clientX, e.clientY);
    hideTip();
    if (s) p.use(s);
  });
  // Right-click (or a long press on a touch screen) a worker for its menu (pixel/hud.ts).
  function menuAt(clientX: number, clientY: number): boolean {
    const s = pick(clientX, clientY);
    if (s?.kind !== 'worker') return false;
    const r = p.stage.getBoundingClientRect();
    hideTip();
    p.menu(s.id, clientX - r.left, clientY - r.top);
    return true;
  }
  p.canvas.addEventListener('contextmenu', (e) => {
    // A right-drag moves the camera: no menu at its end.
    if (!p.cam.dragged() && menuAt(e.clientX, e.clientY)) e.preventDefault();
  });
  let press: number | undefined;
  p.canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') press = window.setTimeout(() => p.cam.dragged() || menuAt(e.clientX, e.clientY), 550);
  });
  p.canvas.addEventListener('pointerup', () => clearTimeout(press));
  p.canvas.addEventListener('pointercancel', () => clearTimeout(press));
  return { pick };
}
