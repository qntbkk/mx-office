// Starting a worker an agent asked for (office-workers hire, the MCP hire_worker tool): a free desk, a worktree
// fresh from GitHub when the project has a branch, the asking agent's account, the toast, the audit record, the
// chatter's handoff and the issue claimed. The hire route calls it at once where no approval is needed, and the
// Project Manager's Approve on a helper hire's card calls it later with the same request (roster/hire-guard.ts),
// so an approved hire starts exactly as an immediate one does.

import { nextFreeSeat } from '../../shared/layout.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import type { Floor } from '../floor.js';
import type { Ctx } from '../office/context.js';
import type { HireRequest } from '../office-workers.js';
import { agent, audit } from '../audit/index.js';
import { agentHired } from '../chatter/hooks.js';

export type HireOutcome = { ok: true; worker: WorkerInfo; desk: string } | { ok: false; status: number; error: string };

/**
 * Hires the worker `asker` asked for, running as `owner` (the asker's account, kept from when it asked).
 * `approvedBy`: the Project Manager who approved it, for the toast and the record.
 */
export async function hireWorker(ctx: Ctx, floor: Floor, asker: { id: string; name: string }, ask: HireRequest, owner: string | undefined, approvedBy?: string): Promise<HireOutcome> {
  const who = asker.name;
  const desk = ask.desk ?? nextFreeSeat((id) => floor.workers.deskOccupied(id), floor.plan.wing)?.id;
  if (!desk) return { ok: false, status: 409, error: 'Every desk and bean bag is taken: send someone home first' };
  // A model or effort is the office's default worker's unless it says whose.
  const provider = ask.provider ?? (ask.model || ask.effort ? floor.workers.officeDefault.provider : undefined);
  const worktree = ask.worktree ?? !!floor.project.branch;
  // Its worktree starts from what's on GitHub now, like one hired from a desk.
  if (worktree) await floor.workers.fetchBase();
  if (!ctx.floors.has(floor.id)) return { ok: false, status: 410, error: 'This project closed' };
  const r = await floor.workers.spawn(desk, who, ask.prompt, worktree, 'agent', provider, ask.model, ask.effort, undefined, owner);
  if (typeof r === 'string') return { ok: false, status: 400, error: r };
  const what = ask.issue ? ` for issue #${ask.issue}` : ' with a task';
  ctx.toastFloor(floor, `${who} hired ${r.name}${what}${approvedBy ? ` (approved by ${approvedBy})` : ''}`);
  audit.record({ floor: floor.id, actor: agent(who, asker.id), action: 'worker.hire', target: { kind: 'worker', id: r.id, label: r.name }, summary: `Hired ${r.name}${what}`, details: { provider: r.provider, model: r.model, desk, issue: ask.issue, prompt: { length: ask.prompt.length }, ...(approvedBy ? { approvedBy } : {}) } });
  agentHired(floor.id, asker, r, ask.prompt || (ask.issue ? `Issue #${ask.issue}` : ''));
  if (ask.issue) {
    const n = ask.issue;
    floor.queue.dropIssue(n);
    const as = owner ? ctx.signins.ghAs(owner) : undefined;
    if (typeof as === 'string') ctx.toastFloor(floor, `Couldn't assign issue #${n} on GitHub: ${as}`, 'warn');
    else void floor.github.claim(n, as).then((e) => e && ctx.toastFloor(floor, `Couldn't assign issue #${n} on GitHub: ${e}`, 'warn'));
  }
  return { ok: true, worker: r, desk };
}
