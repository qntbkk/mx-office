// POST /office/workers/merge: the team merging a reviewed branch on a project off GitHub (`office-workers merge
// <branch>`, or the agent-office MCP server's merge_branch tool, bin/office-merge.js). The rules and the merge are
// local-merge/team.ts; this reads the request and gives it the caller's seat on the team (its role, the coverage, the
// members' names), the floor's autonomy level, and the escalation a merge request for the Project Manager becomes.
// The worker's own hook token says who's asking (checked by officeWorkers before it hands over).

import type http from 'node:http';
import type { WorkerInfo } from '../../shared/protocol.js';
import type { Floor } from '../floor.js';
import { send } from '../http/util.js';
import type { Ctx } from '../office/context.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import { readTeamMerge, teamMerge, type TeamMergeDeps } from '../local-merge/team.js';

/** The roster's part of the team merge: the caller's seat, and its merge request filed as its own escalation. */
function teamDeps(ctx: Ctx, floor: Floor, me: WorkerInfo): TeamMergeDeps {
  try {
    const roster = rosterOf(ctx);
    const tf = teamFloor(ctx, floor);
    const d = roster.data(floor.id);
    const role = roster.roleOf(tf, me.id);
    return {
      seat: { ...(role ? { role } : {}), coverage: d.coverage, nameOf: (r) => d.members[r]?.name ?? r },
      raise: (ask) => {
        const r = roster.escalations.raiseOrJoin(tf, me, ask);
        return { id: r.escalation.id, joined: r.joined };
      },
    };
  } catch {
    return {};
  }
}

export async function officeMerge(ctx: Ctx, floor: Floor, me: WorkerInfo, body: unknown, res: http.ServerResponse) {
  const ask = readTeamMerge(body);
  if (typeof ask === 'string') return send(res, 400, { error: ask });
  const out = await teamMerge(ctx, floor, me, ask, teamDeps(ctx, floor, me));
  return send(res, out.status, out.body);
}
