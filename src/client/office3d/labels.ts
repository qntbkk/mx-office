// The names over the people in the 3D view: a tag each in the page over the canvas, with a dot in the
// person's status colour (status.ts), moved to over their head only when a frame is drawn, so a still
// office moves none of them; the nearer ones stay put, and a further one that would cover one goes up
// over it. Clicking one opens that worker's terminal, as clicking them does. They're for the eye only
// (aria-hidden): the list of who's here (list.ts) is what a keyboard or a screen reader gets about.

import { Vector3, type Camera } from 'three';
import type { WorkerInfo } from '../../shared/protocol';
import { h } from '../ui/dom';
import { STATUS_COLOR, STATUS_WORDS, statusOf } from './status';

export interface OfficeLabels {
  /** The tags for the floor's workers: new names and statuses, the gone ones taken away. */
  sync(workers: Iterable<WorkerInfo>): void;
  /** Each tag over its head (`heads`, people.ts), seen by `camera` on a `width` × `height` canvas; off it or behind the camera, hidden. */
  place(camera: Camera, heads: ReadonlyMap<string, Vector3>, width: number, height: number): void;
  /** One tag lit up (the person pointed at, or focused in the list), or none. */
  mark(id: string | null): void;
}

/** A tag, and its size on the screen (0 until it's been measured since its name last changed). */
interface Tag {
  el: HTMLElement;
  dot: HTMLElement;
  name: HTMLElement;
  was: string;
  w: number;
  h: number;
}

export function officeLabels(host: HTMLElement, open: (id: string) => void): OfficeLabels {
  const tags = new Map<string, Tag>();
  const v = new Vector3();
  let lit: string | null = null;
  host.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('.o3d-label')?.dataset.id;
    if (id) open(id);
  });

  return {
    sync(workers) {
      const here = new Set<string>();
      for (const w of workers) {
        here.add(w.id);
        let t = tags.get(w.id);
        if (!t) {
          const dot = h('i.o3d-dot'), name = h('span');
          t = { el: h('div.o3d-label.hidden', { 'data-id': w.id }, dot, name), dot, name, was: '', w: 0, h: 0 };
          tags.set(w.id, t);
          host.append(t.el);
        }
        const s = statusOf(w);
        const now = `${w.name}|${s}`;
        if (t.was === now) continue;
        t.was = now;
        t.w = 0;
        t.name.textContent = w.name;
        t.dot.style.background = STATUS_COLOR[s];
        t.el.title = `${w.name} · ${STATUS_WORDS[s]}`;
        t.el.classList.toggle('waiting', s === 'waiting' || s === 'blocked');
      }
      for (const [id, t] of tags) if (!here.has(id)) (t.el.remove(), tags.delete(id));
    },
    place(camera, heads, width, height) {
      const shown: { t: Tag; x: number; y: number }[] = [];
      for (const [id, t] of tags) {
        const at = heads.get(id);
        if (at) v.copy(at).project(camera);
        const off = !at || v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05;
        t.el.classList.toggle('hidden', off);
        if (off) continue;
        if (!t.w) ((t.w = t.el.offsetWidth), (t.h = t.el.offsetHeight));
        shown.push({ t, x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height });
      }
      // Nearest the bottom of the screen first (nearest the camera); each further one goes up over any it would cover.
      shown.sort((a, b) => b.y - a.y);
      const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
      for (const s of shown) {
        const x0 = s.x - s.t.w / 2, x1 = s.x + s.t.w / 2;
        for (let i = 0; i < 6; i++) {
          const hit = placed.find((b) => x0 < b.x1 && x1 > b.x0 && s.y - s.t.h < b.y1 && s.y > b.y0);
          if (!hit) break;
          s.y = hit.y0 - 1;
        }
        placed.push({ x0, x1, y0: s.y - s.t.h, y1: s.y });
        s.t.el.style.transform = `translate(${Math.round(x0)}px, ${Math.round(s.y - s.t.h)}px)`;
      }
    },
    mark(id) {
      if (lit === id) return;
      if (lit) tags.get(lit)?.el.classList.remove('on');
      lit = id;
      if (id) tags.get(id)?.el.classList.add('on');
    },
  };
}
