// The office-owned blockers' routes (server/blockers/). Reading is for anyone signed in (Needs you shows the card);
// Re-check now is an admin's, from the office's own page: the office runs its own test and closes the card only
// when it passes. Nothing here ever holds a secret.
//   GET  /api/blockers?floor=            the project's open blockers
//   POST /api/blockers/recheck           {floor, kind}: the office's own test, now
import type { Route } from '../router.js';
import { readBody, send } from '../util.js';
import { fromOffice } from '../origin.js';
import { floorParam } from './files.js';
import { blockersOf } from '../../blockers/office.js';
import { isBlockerKind, type BlockersView } from '../../../shared/blockers.js';

const NO_STORE = { 'cache-control': 'no-store' };

export const blockersRoutes = {
  view: {
    method: 'GET',
    path: '/api/blockers',
    auth: 'session',
    handle(ctx, { res, url, session }) {
      const floor = floorParam(ctx, url);
      if (!floor) return send(res, 404, { error: 'No such project' });
      const view: BlockersView = { floor: floor.id, blockers: blockersOf(ctx).view(floor.id), admin: ctx.meOf(session.account?.id).admin };
      return send(res, 200, view, NO_STORE);
    },
  },
  recheck: {
    method: 'POST',
    path: '/api/blockers/recheck',
    auth: 'session',
    async handle(ctx, { req, res, session }) {
      if (!fromOffice(req, ctx.cfg)) return send(res, 403, { error: 'Forbidden' });
      if (!ctx.meOf(session.account?.id).admin) return send(res, 403, { error: 'Only the Project Manager (an admin) can ask the office to re-check' });
      let body: Record<string, unknown> = {};
      try {
        const text = await readBody(req, 4 * 1024);
        body = text ? JSON.parse(text) : {};
      } catch {
        return send(res, 400, { error: 'Bad request' });
      }
      const floor = typeof body.floor === 'string' ? ctx.floors.get(body.floor) : undefined;
      if (!floor) return send(res, 404, { error: 'No such project' });
      const kind = isBlockerKind(body.kind) ? body.kind : undefined;
      const by = session.account?.name ?? 'the Project Manager';
      const r = await blockersOf(ctx).recheck({ floor: floor.id, kind, why: `Re-check now (${by})` });
      const view: BlockersView = { floor: floor.id, blockers: blockersOf(ctx).view(floor.id), admin: true };
      return send(res, 200, { ...view, cleared: r.cleared.map((c) => c.kind) }, NO_STORE);
    },
  },
} satisfies Record<string, Route>;
