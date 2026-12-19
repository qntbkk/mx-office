// The audit of a hands-on action the team took itself (shared/roster/hands-on.ts): at a level that lets it
// (Autonomous: a merge after a recorded Lead review, a tool in the user profile, a user-scope config file;
// from Delegated: restarting its own preview) an agent takes the action, then posts it as FYI with
// `office-workers escalate --urgency info --title "Done: …"`. The office records each such FYI as one audit
// kind, `hands-on.team-action`, with the table row and whether the floor's level allowed it: one the level
// keeps for the Project Manager is recorded as a warning, so the Audit tab shows what was taken outside the
// policy. Heard through roster/raise-hooks.ts, so the roster doesn't depend on this feature.

import type { Ctx } from '../office/context.js';
import { audit, agent } from '../audit/index.js';
import { onEscalationRaised } from '../roster/raise-hooks.js';
import { handsOnAction, teamMay, type HandsOnAction } from '../../shared/roster/hands-on.js';
import type { Escalation } from '../../shared/roster/escalation.js';

/** The one audit kind for a hands-on action the team took. */
export const TEAM_ACTION_AUDIT = 'hands-on.team-action';

/** The hands-on action an FYI reports, and whether its level let the team take it; undefined for any other escalation. */
export function teamActionOf(e: Pick<Escalation, 'fyi' | 'title' | 'details' | 'level'> & Partial<Pick<Escalation, 'teamDecides'>>): { action: HandsOnAction; allowed: boolean } | undefined {
  // One the team decides (server/auto-decide/) asks for the action; it isn't a report of one taken.
  if (!e.fyi || e.teamDecides) return undefined;
  const action = handsOnAction(`${e.title}\n${e.details}`);
  return action ? { action, allowed: teamMay(action, e.level) } : undefined;
}

/** Records `e` when it reports a hands-on action taken. */
export function auditTeamAction(floorId: string, e: Escalation): boolean {
  const t = teamActionOf(e);
  if (!t) return false;
  const { action, allowed } = t;
  audit.record({
    floor: floorId,
    actor: agent(e.by, e.workerId),
    action: TEAM_ACTION_AUDIT,
    target: { kind: 'escalation', id: e.id, label: e.title },
    summary: `Took a hands-on action itself${allowed ? '' : `, outside the policy at level ${e.level}`} (${action.id}): ${e.title}`,
    details: { action: action.id, tier: action.tier, allowed, level: e.level, worker: e.workerId },
    severity: allowed ? 'info' : 'warning',
  });
  return true;
}

/** Starts listening for the team's hands-on FYIs; returns what stops it. */
export function startHandsOnAudit(_ctx: Ctx): () => void {
  return onEscalationRaised(auditTeamAction);
}
