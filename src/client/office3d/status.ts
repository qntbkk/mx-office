// How each person in the 3D view is doing, in one of four colours: the ring at their feet, the bead over
// their head, the dot on their name and the legend under the toolbar. Working and waiting on you are the
// 2D Office view's colours (pixel/overlay.ts), blocked is the office's red. No three.js here, so it's
// tested in Node.

import type { WorkerInfo } from '../../shared/protocol';
import { waitingOnSomeone } from '../../shared/waiting';

export type Standing = 'working' | 'waiting' | 'idle' | 'blocked';

export const STATUS_COLOR: Record<Standing, string> = { working: '#5fd9cb', waiting: '#f2b33d', idle: '#c9d4e3', blocked: '#e05263' };
export const STATUS_WORDS: Record<Standing, string> = { working: 'working', waiting: 'waiting on you', idle: 'idle', blocked: 'blocked' };

/**
 * Blocked: its folder is gone (WorkerInfo.lost), or it's working with its tests failing again and again;
 * waiting on you: a question or a permission open, or done and nobody has looked (shared/waiting.ts);
 * working: starting or busy; idle: anything else (ready, asleep, done and seen).
 */
export function statusOf(w: WorkerInfo): Standing {
  if (w.lost) return 'blocked';
  const busy = w.status === 'working' || w.status === 'starting';
  if (busy && w.action === 'failing') return 'blocked';
  if (waitingOnSomeone(w)) return 'waiting';
  return busy ? 'working' : 'idle';
}
