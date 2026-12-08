// 🔀 GET /api/processes?floor=: the Processes tab's view (server/processes/): the toolkit's process model on main,
// its wireframes, the pinned questions, and each step checked against the app's model at that commit.
// GET /api/processes/wireframes?floor=: the Design gallery's Wireframes: every wireframe beside the app's page it is
// of (matches, differs, not built), and the pages with no wireframe. Read-only; anyone signed in may read them, as
// the Documents page.

import { processesView, wireframesView } from '../../processes/index.js';
import { send } from '../util.js';
import type { Route } from '../router.js';
import { floorParam } from './files.js';

export const processesRoutes = {
  view: {
    method: 'GET',
    path: '/api/processes',
    auth: 'session',
    async handle(ctx, { res, url }) {
      const floor = floorParam(ctx, url);
      if (!floor) return send(res, 404, { error: 'No such project' });
      return send(res, 200, await processesView(ctx, floor), { 'cache-control': 'no-store' });
    },
  },
  wireframes: {
    method: 'GET',
    path: '/api/processes/wireframes',
    auth: 'session',
    async handle(ctx, { res, url }) {
      const floor = floorParam(ctx, url);
      if (!floor) return send(res, 404, { error: 'No such project' });
      return send(res, 200, await wireframesView(ctx, floor), { 'cache-control': 'no-store' });
    },
  },
} satisfies Record<string, Route>;
