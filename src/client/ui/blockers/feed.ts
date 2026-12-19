// The project's office-owned blockers for Needs you (server/blockers/), from GET /api/blockers: fetched for the floor
// on first use and again whenever the audit log says a blocker.* event happened on it (raised, an agent held back or
// joined, checked, cleared). No polling: the office re-tests them itself.

import type { BlockersView } from '../../../shared/blockers';
import type { ServerMsg } from '../../../shared/protocol';

let view: BlockersView | undefined;
let asked: string | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();

export const blockersApi = {
  async view(floor: string): Promise<BlockersView> {
    const res = await fetch(`/api/blockers?floor=${encodeURIComponent(floor)}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as BlockersView;
  },
  /** Re-check now: the office runs its own test; the card closes only when it passes. */
  async recheck(floor: string, kind: string): Promise<BlockersView & { cleared: string[] }> {
    const res = await fetch('/api/blockers/recheck', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ floor, kind }) });
    const out = (await res.json().catch(() => ({}))) as BlockersView & { cleared: string[]; error?: string };
    if (!res.ok) throw new Error(out.error ?? `The office said ${res.status}`);
    return out;
  },
};

async function refresh(floor: string) {
  try {
    const next = await blockersApi.view(floor);
    if (floor !== asked || JSON.stringify(next) === JSON.stringify(view)) return;
    view = next;
    for (const fn of subs) fn();
  } catch {
    // Next event.
  }
}

/** The floor's open blockers as last fetched (the first call for a floor starts fetching); undefined when none is open. */
export function blockersNeed(floor: string | null | undefined): BlockersView | undefined {
  if (!floor || typeof fetch !== 'function') return undefined;
  if (floor !== asked) {
    asked = floor;
    view = undefined;
    void refresh(floor);
  }
  return view && view.floor === floor && view.blockers.length ? view : undefined;
}

export function onBlockersChanged(fn: () => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

/** Takes the view a button's answer carried, so the card changes at once. */
export function setBlockersView(v: BlockersView) {
  if (v.floor !== asked) return;
  view = v;
  for (const fn of subs) fn();
}

/** Every message from the office: a blocker event on this floor means its card may have changed. */
export function blockersFeedMessage(msg: ServerMsg) {
  if (!asked || msg.t !== 'audit.new' || !msg.event.action.startsWith('blocker.') || (msg.floor !== asked && msg.event.floor !== asked)) return;
  clearTimeout(timer);
  const f = asked;
  timer = setTimeout(() => void refresh(f), 300);
}
