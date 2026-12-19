// The Workers tab's ranking: every worker graded A–F on the standard criteria and its team role's own
// (shared/ranking/), ranked in the building, on its floor, among its model and its role (server/ranking/).
import { analysisOf } from '../../analysis/index.js';
import { rankingReport } from '../../ranking/index.js';
import { offTeamRanking } from '../../roster/hire-guard-store.js';
import { liveHireOf } from '../../roster/off-team.js';
import { send } from '../util.js';
import type { Route } from '../router.js';

export const rankingRoutes = {
  /** GET /api/ranking?floor=<id>, or ?floor=all (or none) for the whole building. */
  report: {
    method: 'GET',
    path: '/api/ranking',
    auth: 'session',
    handle(ctx, { res, url }) {
      const asked = url.searchParams.get('floor');
      const floor = asked && asked !== 'all' ? asked : undefined;
      if (floor && !ctx.floors.has(floor) && !analysisOf(ctx).store.all().some((r) => r.floor === floor)) return send(res, 404, { error: 'No such project' });
      // A worker off a team's project says so instead of "Worker" (roster/hire-guard.ts, off-team.ts).
      return send(res, 200, offTeamRanking(ctx.cfg.dataDir, rankingReport(ctx, floor), (f, id) => liveHireOf(ctx, f, id)));
    },
  },
} satisfies Record<string, Route>;
