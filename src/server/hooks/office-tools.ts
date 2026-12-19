// POST /office/workers/tools: the office's tool memory, for any worker (`office-tools find|record|list`, or the
// agent-office MCP server's tools_find and tools_record tools, bin/office-tools.js). op find: whether the office
// already has a tool on this computer or in its cache, and how to reuse it (before downloading anything). op record:
// what an agent installed and where, kept office-wide for the next project (an installer it names is cached). op
// list: everything remembered. The worker's own hook token says who's asking (checked by officeWorkers before it
// hands over); the project it records for is the worker's floor. Nothing secret is kept (shared/tool-memory.ts scrubs).

import type http from 'node:http';
import type { WorkerInfo } from '../../shared/protocol.js';
import type { Floor } from '../floor.js';
import { send } from '../http/util.js';
import type { Ctx } from '../office/context.js';
import { bytesText, readQuery, readRecordAsk } from '../../shared/tool-memory.js';
import { findTools, recordTool, toolMemoryDeps, toolMemoryView } from '../tool-memory/index.js';

export async function officeTools(ctx: Ctx, floor: Floor, me: WorkerInfo, body: unknown, res: http.ServerResponse) {
  const d = toolMemoryDeps(ctx);
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const project = { id: floor.id, name: floor.def.name || floor.id };
  if (b.op === 'list') {
    const v = toolMemoryView(d);
    return send(res, 200, { ...v, cacheText: bytesText(v.cacheBytes) });
  }
  if (b.op === 'find' || b.op === undefined) {
    const q = readQuery(b);
    if (typeof q === 'string') return send(res, 400, { error: q });
    return send(res, 200, findTools(d, q, project.name));
  }
  if (b.op !== 'record') return send(res, 400, { error: 'op is find, record or list' });
  const ask = readRecordAsk(b);
  if (typeof ask === 'string') return send(res, 400, { error: ask });
  const r = await recordTool(d, ask, { by: me.name, workerId: me.id, project });
  return send(res, 200, { ok: true, created: r.created, entry: r.entry, note: r.note });
}
