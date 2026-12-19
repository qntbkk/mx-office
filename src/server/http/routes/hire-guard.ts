// The Project Manager's answer to a helper hire an agent asked for (server/roster/hire-guard.ts), from its card
// under ✅ Approvals: Approve starts the worker as the agent asked, Reject tells the agent why. And whether a
// project's agents may hire helpers without asking (the autonomy table's "helper hires" row, off by default).
// An admin's, from the office's own page, audited; through Phone access Approve and letting agents hire
// without asking need the password again (they spend money). Each answers with the team as it is after it,
// and a `warning` when the asking agent couldn't be told the answer.
//   POST /api/hire-guard/action  {floor, action: approve|reject, id, reason?}  or  {floor, action: allow, allow: true|false|null}
import { rosterOf, teamFloor } from '../../roster/adapter.js';
import { hireGuardOf } from '../../roster/hire-guard.js';
import { levelOf } from '../../budget/index.js';
import { refuseStale } from '../../phone-access/reauth.js';
import { readBody, sameOrigin, send } from '../util.js';
import type { Route } from '../router.js';

const ONLY_ADMINS = 'Only the Project Manager (an admin) can decide on helper hires';

export const hireGuardRoutes = {
  action: {
    method: 'POST',
    path: '/api/hire-guard/action',
    auth: 'session',
    async handle(ctx, { req, res, session }) {
      if (!sameOrigin(req, ctx.cfg)) return send(res, 403, { error: 'Forbidden' });
      const me = ctx.meOf(session.account?.id);
      if (!me.admin) return send(res, 403, { error: ONLY_ADMINS });
      let body: Record<string, unknown>;
      try {
        body = JSON.parse((await readBody(req, 16 * 1024)) || '{}') as Record<string, unknown>;
      } catch {
        return send(res, 400, { error: 'Send JSON' });
      }
      const floor = typeof body.floor === 'string' ? ctx.floors.get(body.floor) : undefined;
      if (!floor) return send(res, 404, { error: 'No such project' });
      if (refuseStale(ctx, req, res, () => body.action === 'approve' || (body.action === 'allow' && body.allow === true))) return;
      const by = session.account?.name ?? (typeof body.by === 'string' && body.by.trim() ? body.by.trim().slice(0, 32) : 'The Project Manager');
      const byId = session.account?.id;
      const guard = hireGuardOf(ctx);
      const id = typeof body.id === 'string' ? body.id.slice(0, 40) : '';
      let warning: string | undefined;
      if (body.action === 'approve' || body.action === 'reject') {
        const out = body.action === 'approve' ? await guard.approve(floor.id, id, by, byId) : guard.reject(floor.id, id, by, typeof body.reason === 'string' ? body.reason : undefined, byId);
        if (!out.ok) return send(res, out.status, { error: out.error });
        warning = out.warning;
      } else if (body.action === 'allow') {
        if (body.allow !== true && body.allow !== false && body.allow !== null) return send(res, 400, { error: 'allow is true, false or null (follow the autonomy level)' });
        guard.setAllow(floor.id, body.allow ?? undefined, by, byId);
      } else return send(res, 400, { error: 'action is approve, reject or allow' });
      const level = levelOf(ctx, floor.id);
      return send(res, 200, { ...rosterOf(ctx).view(teamFloor(ctx, floor), me.admin), ...(level ? { level } : {}), ...(warning ? { warning } : {}) });
    },
  },
} satisfies Record<string, Route>;
