// The office's one set of blockers (./index.ts), made the first time something asks: the db-login test is the
// office's own psql login with the login in use now (pg-connection/ testPgLogin, which the Connections section shows
// too), agents are told through the roster's delivery, and every step is audited as blocker.* (which tells the pages
// to fetch the card again, ui/blockers/feed.ts). `startBlockers` (office/timers.ts) re-tests what is open on a timer.

import type { BlockerKind } from '../../shared/blockers.js';
import { JOINED_NOTE } from '../../shared/blockers.js';
import { audit, office } from '../audit/index.js';
import type { Ctx } from '../office/context.js';
import { testPgLogin } from '../pg-connection/index.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import { Blockers, type Who } from './index.js';

/** How often the office re-tests an open blocker by itself. */
export const RECHECK_MS = 3 * 60_000;

type Deps = Pick<Ctx, 'cfg' | 'floors'>;

const offices = new WeakMap<object, Blockers>();

export function blockersOf(ctx: Deps): Blockers {
  let b = offices.get(ctx.cfg);
  if (b) return b;
  b = new Blockers({
    dataDir: ctx.cfg.dataDir,
    check: async (kind: BlockerKind) => {
      if (kind === 'db-login') {
        const c = await testPgLogin(ctx.cfg.dataDir);
        return { ok: c.ok, text: c.text };
      }
      return { ok: false, text: 'no test for this kind' };
    },
    tell: (floorId, workerId, text) => {
      const floor = ctx.floors.get(floorId);
      const w = floor?.workers.get(workerId);
      if (!floor || !w) return false;
      const sent = rosterOf(ctx as Ctx).delivery.send(teamFloor(ctx as Ctx, floor), w, text, { origin: 'office', by: 'Blockers', wake: true });
      return sent.status !== 'refused';
    },
    audit: (floor, action, summary, details) => void audit.record({ floor, actor: office('Blockers'), action, target: { kind: 'blocker', id: `${floor}:${String(details?.kind ?? '')}`, label: 'Office blocker' }, summary, details, severity: action === 'blocker.raised' ? 'warning' : 'info' }),
  });
  offices.set(ctx.cfg, b);
  return b;
}

/** An agent's own escalation (hooks/office-escalate.ts): when it is about an open blocker, joined to it, with what to tell the agent; else nothing. */
export function joinBlocker(ctx: Deps, floorId: string, who: Who, ask: { title: string; details?: string }): { kind: BlockerKind; note: string } | undefined {
  const r = blockersOf(ctx).join(floorId, who, ask);
  return r ? { kind: r.kind, note: JOINED_NOTE[r.kind] } : undefined;
}

/** After a change that may have fixed it (a Connections save, a Test login): every open one of that kind re-tested now. */
export function recheckBlockers(ctx: Deps, kind: BlockerKind, why: string): void {
  const b = blockersOf(ctx);
  if (b.all().some((r) => r.kind === kind)) void b.recheck({ kind, why }).catch(() => undefined);
}

/** At the office's start: what is open re-tested a little later, then every RECHECK_MS while anything is. */
export function startBlockers(ctx: Deps, everyMs = RECHECK_MS): () => void {
  const tick = () => {
    const b = blockersOf(ctx);
    if (b.all().length) void b.recheck({ why: 'the office’s own timer' }).catch(() => undefined);
  };
  const first = setTimeout(tick, 30_000);
  first.unref?.();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
