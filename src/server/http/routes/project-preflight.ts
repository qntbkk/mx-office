// 🩺 A project's machine check (server/project-preflight/): GET /api/project-preflight?floor= is the last check and
// whether one is running (the setup panel's Machine check section); POST /api/project-preflight/run?floor= starts one
// (🔄 Re-check), admins only and from the office's own pages, because it runs programs on the office's machine (Java,
// Python, psql, the toolkit's doctor.sh). The page polls the GET while it runs. Nothing secret is ever in an answer.

import type { Route } from '../router.js';
import { sameOrigin, send } from '../util.js';
import { floorParam } from './files.js';
import { preflightOf } from '../../project-preflight/index.js';

export const projectPreflightRoutes = {
  check: {
    path: ['/api/project-preflight', '/api/project-preflight/run'],
    auth: 'session',
    async handle(ctx, { req, res, url, path: p, session }) {
      const floor = floorParam(ctx, url);
      if (!floor) return send(res, 404, { error: 'No such project' });
      const admin = ctx.meOf(session.account?.id).admin;
      const pf = preflightOf(ctx);
      if (p === '/api/project-preflight') {
        if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
        return send(res, 200, { ...pf.view(floor), admin });
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
      if (!sameOrigin(req, ctx.cfg)) return send(res, 403, { error: 'Forbidden' });
      if (!admin) return send(res, 403, { error: 'Only admins (operators) can run the machine check: it runs programs on the office’s machine' });
      void pf.run(floor, 'recheck', session.account?.name ?? 'an admin');
      return send(res, 202, { ...pf.view(floor), running: true, admin });
    },
  },
} satisfies Record<string, Route>;
