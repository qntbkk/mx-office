// Helper hires: an agent hiring an extra worker (office-workers hire, the MCP hire_worker tool) on a project
// with a team. The team is the roster's members and their subagents; a helper an agent hires is outside it,
// costs money by the hour and was how a Lead nobody approved ended up at a desk. So on a floor with a team the
// office does not start it: the hire becomes an approval card for the Project Manager (who asks, why, the
// model and an estimate of what it costs), and only Approve starts it (server/roster/hire-guard.ts).
//
// The autonomy table's "helper hires" row: at which levels an agent's hire starts without asking. Off at every
// level by default; the Project Manager can let a project's agents hire without asking (the per-floor override,
// kept by the guard). It is its own file so the autonomy table (autonomy.ts) stays as it is. Pure: the
// browser imports it too.

import type { AutonomyLevel } from './autonomy.js';

/** The autonomy table's row: whether an agent's helper hire starts without the Project Manager, per level. */
export const HELPER_HIRES: Readonly<Record<AutonomyLevel, boolean>> = { 1: false, 2: false, 3: false, 4: false };
export const HELPER_HIRES_LABEL = 'an agent hiring a helper (an extra worker outside the team)';

/** Whether an agent's helper hire starts at once: the project's own choice when it made one, else the level's row. */
export function helperHiresAllowed(level: AutonomyLevel, override?: boolean): boolean {
  return override ?? HELPER_HIRES[level];
}

/** An estimate of what a hire costs, from the office's ledger (server/roster/hire-cost.ts). */
export interface HireEstimate {
  /** Dollars per busy hour and per busy day; missing when the provider isn't priced. */
  perHour?: number;
  perDay?: number;
  /** Where the figure comes from, in words: "median of 6 Opus agent-days on this project". */
  basis: string;
}

/** What an approval card for a helper hire shows (ApprovalItem.hire). */
export interface HireCard {
  /** The agent that asked, and its role on the team when it has one. */
  by: string;
  byRole?: string;
  /** Why, in its words (its reason, else the start of the task). */
  why: string;
  /** The task it would be given, cut short. */
  task: string;
  provider?: string;
  /** The model it would run on, as the office would start it ("opus"), or the provider's default. */
  model: string;
  desk: string;
  issue?: number;
  estimate: HireEstimate;
}

/**
 * A worker at a desk on a project with a team that isn't one of the team: one an agent hired (tagged
 * "off-team · hired by <agent>" on the floor, the Agents page and the budget), or one a person hired from a
 * desk ("not on the team · hired by <person>").
 */
export interface OffTeamWorker {
  workerId: string;
  name: string;
  /** Who hired it, and (an agent's hire through the guard) that agent's worker id. */
  by: string;
  byWorkerId?: string;
  at: number;
  /** The Project Manager who approved it, when the hire waited for them. */
  approvedBy?: string;
  /** A person hired it (from a desk, or a task they queued), not an agent. */
  byPerson?: boolean;
}

/** The tag such a worker gets on the floor and the Team tab: "off-team · hired by Barbara", "not on the team · hired by Pat". */
export const offTeamTag = (by: string, byPerson = false) => (byPerson ? `not on the team · hired by ${by}` : `off-team · hired by ${by}`);

/** The same as a role, in the budget and on the Agents page: "Off-team · hired by Barbara". */
export const offTeamLabel = (by: string, byPerson = false) => {
  const t = offTeamTag(by, byPerson);
  return t[0].toUpperCase() + t.slice(1);
};

/** "$4.20", "$12", "$140" style money for the card. */
const usd = (n: number) => `$${n >= 100 ? Math.round(n).toLocaleString('en-US') : Number.isInteger(n) ? n : n.toFixed(2)}`;

/** The estimate in a line: "about $12/hour, $48 a busy day (median of 6 Opus agent-days on this project)". */
export function estimateWords(e: HireEstimate): string {
  if (e.perHour === undefined || e.perDay === undefined) return e.basis;
  return `about ${usd(e.perHour)}/hour, ${usd(e.perDay)} a busy day (${e.basis})`;
}

/** What the asking agent is told when its hire waits for the Project Manager. */
export function waitingReply(name: string, model: string, id: string, joined: boolean): string {
  return joined
    ? `Already asked (${id}): the Project Manager has not answered yet. Their answer comes back to you as a message. Don't ask again.`
    : `Asked the Project Manager to approve hiring ${name} on ${model} (${id}); wait for the answer. It comes back to you as a message: on approval the office starts the helper and tells you who it is. Meanwhile carry on with what doesn't need it, and don't try another way to start one.`;
}
