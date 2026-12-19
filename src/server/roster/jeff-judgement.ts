// Jeff's second look on a floor (judge/judgement.ts has the prompt and the gate, judge/context.ts what it
// reads): when the first look says an agent's turn ended waiting on the Project Manager and he's about to
// raise it (mode On, the office's rule missed it, its message really asks something, not a lexical duplicate),
// the floor's judgement model reads the ask with the floor's context first. Sure enough (JUDGE_AT) that it's a
// new ask, he raises it, to the Project Manager or, when the team could answer it at this level, to the member
// covering the team it names (never back to the agent that asked: Management's own questions go to the Lead
// named). The same ask open or answered in the last six hours (naming it), no ask at all, or not sure enough:
// he holds it. With no judgement model at all (no `claude` CLI), or when the second look failed, timed out or hit
// its hourly cap, the first look's call stands (raised to the Project Manager, never routed), and the details say
// the second look was unavailable: an ask is never dropped for want of an answer.

import type { WorkerInfo } from '../../shared/protocol.js';
import type { RoleId, TeamId } from '../../shared/roster/roles.js';
import { coverOf } from '../../shared/roster/coverage.js';
import type { SecondLookRow } from '../../shared/judge.js';
import { judgementContext } from '../judge/context.js';
import { planDeadline } from '../judge/deadline.js';
import { judgementCall, type JudgementCall, type JudgementVerdict } from '../judge/judgement.js';
import type { Roster } from './index.js';
import type { RosterData } from './store.js';
import type { TeamFloor } from './types.js';

export interface SecondLook {
  verdict?: JudgementVerdict;
  call: JudgementCall;
  /** The call failed, timed out or was capped: the first look's raise stands. */
  failed?: true;
  /** For a routed ask: the role whose member answers it. */
  to?: RoleId;
}

/** The role a routed ask goes to: whoever covers the team named, never the agent that asked. */
export function routeRole(d: Pick<RosterData, 'coverage'>, answerer: TeamId, raiser: RoleId | undefined): RoleId | undefined {
  const r = coverOf(d.coverage, answerer);
  return r && r !== raiser ? r : undefined;
}

/** The second look at an agent's ask; undefined when there's no judgement model (act on the first look, as before). */
export async function secondLook(roster: Roster, floor: TeamFloor, w: WorkerInfo, role: RoleId | undefined, text: string): Promise<SecondLook | undefined> {
  const judgement = roster.deps.judgement;
  if (!judgement) return undefined;
  const d = roster.data(floor.id);
  // The plan's deadline as the team wrote it down (judge/deadline.ts): the office keeps none of its own.
  const deadline = await planDeadline(floor.dir).catch(() => undefined);
  const ctx = judgementContext({ agent: { name: w.name, ...(role ? { role } : {}) }, text, level: d.settings.autonomy, escalations: d.escalations, workerId: w.id, now: roster.deps.now(), ...(deadline ? { deadline } : {}) });
  const v = await judgement(ctx.text, ctx.refs, { model: d.settings.jeff.model, effort: d.settings.jeff.effort }).catch(() => undefined);
  if (v === 'unavailable') return undefined;
  // No answer (a CLI error, the timeout, the hourly cap, a pause after failures): raised on the first look, to the Project Manager.
  if (!v) return { call: { call: 'raise' }, failed: true };
  let call = judgementCall(v.judgement, ctx.refs);
  let to: RoleId | undefined;
  if (call.call === 'route') {
    to = routeRole(d, call.answerer!, role);
    if (!to) call = { call: 'raise' };
  }
  return { verdict: v, call, ...(to ? { to } : {}) };
}

/** How the second look is logged, once it's known what came of it. */
export function secondRow(s: SecondLook, outcome: SecondLookRow['call'], to?: string): SecondLookRow {
  const j = s.verdict?.judgement;
  return {
    model: s.verdict?.model ?? 'none',
    ask: j?.ask ?? (s.failed ? 'unavailable' : 'no answer'),
    ...(s.call.same ? { same: s.call.same } : {}),
    team: !!j?.team,
    answerer: j?.answerer ?? 'pm',
    priority: j?.priority ?? 'normal',
    confidence: j?.confidence ?? 0,
    ms: s.verdict?.ms ?? 0,
    call: outcome,
    ...(to ? { to } : {}),
    ...(j?.why ? { why: j.why } : {}),
  };
}

/** The second look in a line, for the escalation's details. */
export function secondLine(s: SecondLook): string {
  const j = s.verdict?.judgement;
  if (s.failed) return "Jeff's second look was unavailable (it failed, timed out or hit its hourly cap): raised on his first look.";
  if (!j) return '';
  return `Jeff's second look (${s.verdict!.model}): a new ask, ${j.priority} priority, ${Math.round(j.confidence * 100)}% sure${j.why ? `: ${j.why}` : ''}.`;
}
