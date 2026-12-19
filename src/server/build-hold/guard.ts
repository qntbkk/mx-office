// The hook server's /office/build-hold, where a worker's Build hold guard (bin/build-guard.js, installed by ./hook.ts)
// tells the office it held a Build call: audited, and the card raised for that agent (./index.ts heldCall).

import type http from 'node:http';
import { readBody, send } from '../http/util.js';
import type { Ctx } from '../office/context.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import type { Floor } from '../floor.js';
import { buildHoldDeps, heldCall, type BuildHoldDeps } from './index.js';

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** The worker's role on its project's team (the roster), when it has one. */
type RoleOf = (floor: Floor, workerId: string) => string | undefined;

/** POST /office/build-hold {why, command}: a worker's guard held one of its Build calls. `deps`, `roleOf`: the tests'. */
export async function officeBuildHold(ctx: Ctx, req: http.IncomingMessage, res: http.ServerResponse, url: URL, deps?: BuildHoldDeps, roleOf?: RoleOf) {
  const workerId = url.searchParams.get('worker') ?? '';
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const floor = ctx.workerFloor(workerId);
  const me = floor?.workers.authenticate(workerId, token);
  if (!floor || !me) return send(res, 401, { error: 'Send your own AGENT_OFFICE_WORKER_ID as ?worker= and AGENT_OFFICE_HOOK_TOKEN as the bearer token' });
  if (req.method !== 'POST') return send(res, 405, { error: 'POST /office/build-hold' });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse((await readBody(req, 8192)) || '{}');
  } catch {
    return send(res, 400, { error: 'Send JSON' });
  }
  const why = clip(body.why, 120) || 'a Build call';
  const command = clip(body.command, 300);
  const role = (roleOf ?? ((f: Floor, id: string) => rosterOf(ctx).roleOf(teamFloor(ctx, f), id)))(floor, workerId);
  heldCall(deps ?? buildHoldDeps(ctx), { id: floor.id, dir: floor.dir }, { workerId, by: me.name, ...(role ? { role } : {}) }, why, command);
  return send(res, 200, { ok: true });
}
