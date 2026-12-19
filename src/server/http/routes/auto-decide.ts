// Team decides' routes (server/auto-decide/): /api/auto-decide/settings?floor=<id> reads (signed in) and changes
// (admins, audited) a project's veto window and whether the Project Manager is away; POST /api/auto-decide/veto
// is a team-decides card's Veto / change (admins, audited).
import type http from 'node:http';
import type { Ctx } from '../../office/context.js';
import { refuseStale } from '../../phone-access/reauth.js';
import { autoDecideOf } from '../../auto-decide/index.js';
import { teamFloor } from '../../roster/adapter.js';
import { readBody, send } from '../util.js';
import { fromOffice } from '../origin.js';
import type { Route } from '../router.js';
import { floorParam } from './files.js';

const fromUs = (req: http.IncomingMessage, ctx: Ctx) => fromOffice(req, ctx.cfg);

async function jsonBody(req: http.IncomingMessage): Promise<Record<string, unknown> | undefined> {
  try {
    const v = JSON.parse((await readBody(req, 16 * 1024)) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return undefined;
  }
}

/** Who is acting: the signed-in account, or the name the page sent (a local office without accounts). */
const whoOf = (session: { account?: { id?: string; name?: string } }, body: Record<string, unknown>) => {
  const name = session.account?.name ?? (typeof body.by === 'string' && body.by.trim() ? body.by.trim().slice(0, 80) : 'The Project Manager');
  return { name, ...(session.account?.id ? { accountId: session.account.id } : {}) };
};

export const autoDecideRoutes = {
  /** GET /api/auto-decide/settings?floor=<id>: the veto window and away, and whether you may change them. */
  settings: {
    method: 'GET',
    path: '/api/auto-decide/settings',
    auth: 'session',
    handle(ctx, { res, url, session }) {
      const floor = floorParam(ctx, url);
      if (!floor) return send(res, 404, { error: 'No such project' });
      return send(res, 200, { settings: autoDecideOf(ctx).store.get(floor.id), admin: ctx.meOf(session.account?.id).admin });
    },
  },
  /** POST /api/auto-decide/settings {floor, vetoMinutes?, away?}: admins only, each change audited. */
  setSettings: {
    method: 'POST',
    path: '/api/auto-decide/settings',
    auth: 'session',
    async handle(ctx, { req, res, session }) {
      if (!fromUs(req, ctx)) return send(res, 403, { error: 'Forbidden' });
      if (!ctx.meOf(session.account?.id).admin) return send(res, 403, { error: 'Only an admin can change team decides' });
      const body = await jsonBody(req);
      if (!body) return send(res, 400, { error: 'Send JSON' });
      if (refuseStale(ctx, req, res)) return;
      const floor = ctx.floors.get(String(body.floor ?? ''));
      if (!floor) return send(res, 404, { error: 'No such project' });
      const ad = autoDecideOf(ctx);
      const was = ad.store.get(floor.id).away;
      const r = ad.store.set(floor.id, body, whoOf(session, body));
      if (typeof r === 'string') return send(res, 400, { error: r });
      // Marked away: the windows still running end now.
      if (r.away && !was) ad.service.awayNow(floor.id);
      return send(res, 200, { settings: r, admin: true });
    },
  },
  /** POST /api/auto-decide/veto {floor, id, text?}: a team-decides card's Veto / change; admins only, audited. */
  veto: {
    method: 'POST',
    path: '/api/auto-decide/veto',
    auth: 'session',
    async handle(ctx, { req, res, session }) {
      if (!fromUs(req, ctx)) return send(res, 403, { error: 'Forbidden' });
      if (!ctx.meOf(session.account?.id).admin) return send(res, 403, { error: 'Only the Project Manager (an admin) can veto' });
      const body = await jsonBody(req);
      if (!body) return send(res, 400, { error: 'Send JSON' });
      if (refuseStale(ctx, req, res)) return;
      const floor = ctx.floors.get(String(body.floor ?? ''));
      if (!floor) return send(res, 404, { error: 'No such project' });
      const error = await autoDecideOf(ctx).service.veto(teamFloor(ctx, floor), String(body.id ?? ''), whoOf(session, body), typeof body.text === 'string' ? body.text : undefined);
      if (error) return send(res, 400, { error });
      return send(res, 200, { ok: true });
    },
  },
} satisfies Record<string, Route>;
