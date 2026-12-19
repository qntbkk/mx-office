// An office-owned blocker in Needs you (server/blockers/, shared/blockers.ts): ONE card per project and kind, however
// many agents hit it or escalated about it — "The office can't log in to PostgreSQL", with what the office's own test
// found, who it holds back and which escalations joined it. Its own buttons (ui/blockers/card.ts): Re-check now (the
// office runs its test and closes the card only when it passes) and Set it in Connections. Pure.

import type { NeedItem } from '../needsyou.js';
import type { BlockersView, BlockerView } from '../blockers.js';
import type { Candidate } from './candidates.js';

/** What the card's buttons need. */
export interface BlockerCard {
  blocker: BlockerView;
}

export const BLOCKER_AFTER =
  'After you fix it in 🔌 Connections › PostgreSQL (live apps): the office tests its own login by itself (after each save, on Re-check now and every few minutes) and closes this card only when that works. Every agent it held back is told once.';

const names = (xs: readonly { name: string }[]) => (xs.length ? `${xs.slice(0, 4).map((x) => x.name).join(', ')}${xs.length > 4 ? ` and ${xs.length - 4} more` : ''}` : '');

export function blockerCandidates(v: BlockersView | undefined, floor: string | undefined): Candidate[] {
  if (!v || !floor || v.floor !== floor) return [];
  return v.blockers.map((b) => {
    const held = names(b.blocked);
    const text = `${b.title}: agents’ app starts are paused until it works${held ? ` (${held} waiting)` : ''}`;
    const need: NeedItem = { key: `blocker-${b.kind}`, kind: 'blocker', icon: '🐘', text, since: b.since, level: 'block', action: 'Review', target: { to: 'floor', floor } };
    return {
      need,
      source: { id: `blk:${b.kind}`, type: 'other' as const, label: 'The office’s own check', text, target: need.target },
      keys: [],
      kind: 'hands-on' as const,
      prio: 1,
      body: {
        question: b.title,
        detail: b.text,
        evidence: [
          ...(b.lastCheck ? [{ label: `The office’s last test: ${b.lastCheck.ok ? 'works' : 'still failing'} — ${b.lastCheck.text}` }] : []),
          ...(held ? [{ label: `Held back: ${held}` }] : []),
          ...b.joined.slice(-5).map((j) => ({ label: `${j.by}’s escalation joined this card: ${j.title}` })),
        ],
        blocks: [{ label: 'Every agent’s app start (office-app start) on this project' }],
        owner: 'the office',
        after: BLOCKER_AFTER,
        notes: ['PGPASSWORD, pgpass.conf, PATH and restarting the office change nothing: the office passes its own password to every app start.'],
        blocker: { blocker: b },
      },
    };
  });
}
