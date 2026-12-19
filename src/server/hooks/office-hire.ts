// POST /office/workers: an agent hiring a worker (`office-workers hire`, or the agent-office MCP server's
// hire_worker tool, bin/office-workers.js). The worker's own hook token says who's asking (checked by
// officeWorkers before it hands over). On a project with a team the hire waits for the Project Manager's
// approval card (roster/hire-guard.ts) and the agent is told so; elsewhere it starts at once
// (hooks/hire-worker.ts), as it always did. A task a board agent queues (POST /office/queue) would start a
// worker too: on such a project it goes the same way (queuedHire), so telling the Task queue agent to queue
// one is no way round the Project Manager.

import type http from 'node:http';
import type { WorkerInfo } from '../../shared/protocol.js';
import type { Floor } from '../floor.js';
import { send } from '../http/util.js';
import type { Ctx } from '../office/context.js';
import { readHireRequest } from '../office-workers.js';
import { hireGuardOf } from '../roster/hire-guard.js';

export async function officeHire(ctx: Ctx, floor: Floor, me: WorkerInfo, body: unknown, res: http.ServerResponse, row: (id: string) => unknown) {
  const ask = readHireRequest(body, floor.project.agentProviders);
  if (typeof ask === 'string') return send(res, 400, { error: ask });
  // It runs as whoever the asking worker runs as.
  const out = await hireGuardOf(ctx).ask(floor.id, { id: me.id, name: me.name }, ask, floor.workers.ownerOf(me.id));
  if (out.kind === 'refused') return send(res, out.status, { error: out.error });
  if (out.kind === 'hired') return send(res, 200, { ok: true, worker: row(out.worker.id) });
  const r = out.request;
  return send(res, 202, { ok: true, pending: true, joined: out.joined, request: { id: r.id, status: r.status, model: r.card.model, desk: r.card.desk }, note: out.note });
}

/**
 * A task a board agent queues on a project where an agent's hire waits for the Project Manager: a helper hire
 * card instead of a queue entry (Approve starts it as a hire, tagged off-team). False when the queue takes it
 * as before (no team, or the project lets agents hire without asking); true when it answered.
 */
export async function queuedHire(ctx: Ctx, floor: Floor, me: WorkerInfo, task: { prompt: string; title?: string; issue?: number }, res: http.ServerResponse): Promise<boolean> {
  const guard = hireGuardOf(ctx);
  if (!guard.gated(floor.id)) return false;
  const ask = readHireRequest({ prompt: task.prompt, ...(task.issue ? { issue: task.issue } : {}), reason: `queued on the task queue${task.title ? `: ${task.title.slice(0, 200)}` : ''}` }, floor.project.agentProviders);
  if (typeof ask === 'string') return (send(res, 400, { error: ask }), true);
  const out = await guard.ask(floor.id, { id: me.id, name: me.name }, ask, floor.workers.ownerOf(me.id));
  if (out.kind === 'refused') send(res, out.status, { error: out.error });
  else if (out.kind === 'hired') send(res, 200, { ok: true, worker: { id: out.worker.id, name: out.worker.name } });
  else send(res, 202, { ok: true, pending: true, joined: out.joined, request: { id: out.request.id, status: out.request.status, model: out.request.card.model, desk: out.request.card.desk }, note: `On this project a queued task starts a helper outside the team, so it waits for the Project Manager. ${out.note}` });
  return true;
}
