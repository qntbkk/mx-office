// Who on a project with a team isn't on it, for the budget and the Agents page (hire-guard-store.ts gives the
// Team tab's list the same way): a worker an agent hired through the guard by its record, and any other
// worker still at a desk by who created it, an agent when that is a member's or a worker's name on the floor
// (an agent's hire from before the guard), else a person. A project without a team labels nobody.

import { ROLES } from '../../shared/roster/roles.js';
import type { Ctx } from '../office/context.js';
import { rosterOf } from './adapter.js';
import { agentNamesOf, hasTeam, isHire, liveHire, type LiveHire } from './hire-guard-store.js';

/** What the office knows of worker `workerId` on floor `floorId` when it is off a project's team; undefined when it isn't (or the project has no team). */
export function liveHireOf(ctx: Ctx, floorId: string, workerId: string): LiveHire | undefined {
  try {
    const floor = ctx.floors.get(floorId);
    const w = floor?.workers.get(workerId);
    if (!floor || !w || !isHire(w)) return undefined;
    const d = rosterOf(ctx).data(floorId);
    if (!hasTeam(d) || ROLES.some((r) => d.members[r.id]?.workerId === workerId)) return undefined;
    return liveHire(w, agentNamesOf(d, floor.workers.list()));
  } catch {
    return undefined;
  }
}
