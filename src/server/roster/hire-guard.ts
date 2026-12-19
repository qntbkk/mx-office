// The hire guard: on a project with a team, a worker an agent asks to hire (office-workers hire, the MCP
// hire_worker tool) is not started. The hire becomes an approval card for the Project Manager, with who asks,
// why, the model it would run on, what it would cost by the hour and the day (hire-cost.ts) and its desk,
// under ✅ Approvals and so in Needs you. Approve starts it exactly as an immediate hire (hooks/hire-worker.ts)
// and tells the asking agent who it got; Reject tells the agent, with the Project Manager's reason, through
// the roster's normal delivery. The card's model is written into the request when it is asked, so Approve
// starts what the card showed. Approve waits while the asking agent isn't at work (nobody would direct the
// helper), and when the agent couldn't be told the Project Manager gets a warning. One card per request: the
// same agent asking for the same task again is told it already asked. The requests are on disk
// (hire-guard-store.ts), so a card survives a restart. A task a board agent queues on such a project is
// a hire like any other (hooks/office-hire.ts queuedHire).
//
// A project without a team (nobody on the roster ever hired) hires as before. The autonomy table's "helper
// hires" row (shared/roster/helper-hires.ts) is off at every level; the Project Manager may let a project's
// agents hire without asking, and those hires start at once, tagged like an approved one.
// HireGuard is the logic with its seams; hireGuardOf makes the office's own.

import { randomBytes } from 'node:crypto';
import type { AgentChoice, WorkerInfo } from '../../shared/protocol.js';
import type { AutonomyLevel } from '../../shared/roster/autonomy.js';
import { helperHiresAllowed, waitingReply, type HireCard, type HireEstimate } from '../../shared/roster/helper-hires.js';
import { ROLE_BY_ID, type RoleId } from '../../shared/roster/roles.js';
import type { AuditActor } from '../../shared/audit.js';
import type { HireRequest } from '../office-workers.js';
import type { Ctx } from '../office/context.js';
import { nextFreeSeat } from '../../shared/layout.js';
import { agent, audit, human } from '../audit/index.js';
import { budgetOf } from '../budget/index.js';
import { hireWorker, type HireOutcome } from '../hooks/hire-worker.js';
import { rosterOf, teamFloor } from './adapter.js';
import { estimateHire, type CostSource } from './hire-cost.js';
import { guardData, hasTeam, saveGuard, type HireAskRecord } from './hire-guard-store.js';

/** At most this many hires one agent may have waiting at once. */
export const PENDING_PER_AGENT = 3;

type Who = { id: string; name: string };

export interface HireGuardDeps {
  dataDir: string;
  now(): number;
  /** Whether the floor has a project team: someone on its roster was ever hired. */
  hasTeam(floor: string): boolean;
  level(floor: string): AutonomyLevel;
  /** The asking worker's role on the team, when it is a member. */
  roleOf(floor: string, workerId: string): RoleId | undefined;
  /**
   * The asking agent's worker now: `workerId` while it is on the floor, else (a member, `role`) the member's
   * current worker, woken or hired again since; undefined when there is none (benched, sent home).
   */
  askerNow(floor: string, workerId: string, role: RoleId | undefined): string | undefined;
  deskFree(floor: string, desk: string): boolean;
  /** The desk a hire would get now, when one is free. */
  freeDesk(floor: string): string | undefined;
  officeDefault(floor: string): AgentChoice;
  estimate(floor: string, model: string | undefined, provider: string | undefined): HireEstimate;
  /** Starts the worker (hooks/hire-worker.ts). */
  spawn(floor: string, asker: Who, ask: HireRequest, owner: string | undefined, approvedBy?: string): Promise<HireOutcome>;
  /** Tells worker `workerId` `text` as the office's own message, after its turn, woken when asleep; why not when it couldn't. */
  tell(floor: string, workerId: string, text: string): string | undefined;
  /** The floor's browsers fetch the Team tab (and its approvals) again. */
  changed(floor: string): void;
  toast(floor: string, text: string, level?: 'info' | 'warn'): void;
  audit(floor: string, action: string, actor: AuditActor, summary: string, details?: Record<string, unknown>, target?: { kind: string; id?: string; label?: string }): void;
}

export type AskOutcome =
  | { kind: 'hired'; worker: WorkerInfo }
  | { kind: 'waiting'; request: HireAskRecord; joined: boolean; note: string }
  | { kind: 'refused'; status: number; error: string };

/** `warning`: the asking agent couldn't be told, for the Project Manager to act on. */
export type Decided = { ok: true; request: HireAskRecord; warning?: string } | { ok: false; status: number; error: string };

const sameTask = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** The first line of a task that says something, for "why" when the agent gave no reason. */
const firstLine = (s: string) => s.split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) ?? s;

export class HireGuard {
  private deciding = new Set<string>();
  constructor(readonly deps: HireGuardDeps) {}

  /**
   * The request as the office would start it now, its provider (and the office's default model and effort,
   * when it named none) written in, as hooks/hire-worker.ts and the workers' spawn would fill them: what the
   * card shows, and what Approve starts, whatever the office's default worker is by then.
   */
  resolve(floor: string, ask: HireRequest): HireRequest {
    if (ask.provider !== undefined) return ask;
    const def = this.deps.officeDefault(floor);
    // A model or effort is the default worker's provider's; nothing at all is the default worker itself.
    if (ask.model || ask.effort) return { ...ask, provider: def.provider };
    return { ...ask, provider: def.provider, ...(def.model ? { model: def.model } : {}), ...(def.effort ? { effort: def.effort } : {}) };
  }

  /** The model a request would run on, as the office would start it (its provider's own default when it names none). */
  modelOf(floor: string, ask: HireRequest): string {
    const r = this.resolve(floor, ask);
    return r.model ?? `${r.provider}'s default model`;
  }

  /** Whether an agent's hire on the floor waits for the Project Manager (a team, and agents not let to hire without asking). */
  gated(floor: string): boolean {
    return this.deps.hasTeam(floor) && !helperHiresAllowed(this.deps.level(floor), guardData(this.deps.dataDir, floor).allow);
  }

  /** An agent's hire: started at once where no approval is needed, else a card for the Project Manager. */
  async ask(floor: string, me: Who, ask: HireRequest, owner: string | undefined): Promise<AskOutcome> {
    const d = this.deps;
    if (!d.hasTeam(floor)) {
      const r = await d.spawn(floor, me, ask, owner);
      return r.ok ? { kind: 'hired', worker: r.worker } : { kind: 'refused', status: r.status, error: r.error };
    }
    const data = guardData(d.dataDir, floor);
    if (helperHiresAllowed(d.level(floor), data.allow)) {
      const r = await d.spawn(floor, me, ask, owner);
      if (!r.ok) return { kind: 'refused', status: r.status, error: r.error };
      this.noteHired(floor, r.worker, me);
      return { kind: 'hired', worker: r.worker };
    }
    const mine = data.requests.filter((x) => x.status === 'pending' && x.byWorkerId === me.id);
    const same = mine.find((x) => sameTask(x.ask.prompt, ask.prompt));
    if (same) return { kind: 'waiting', request: same, joined: true, note: waitingReply('a helper', same.card.model, same.id, true) };
    if (mine.length >= PENDING_PER_AGENT) return { kind: 'refused', status: 429, error: `You already have ${mine.length} hires waiting for the Project Manager (${mine.map((x) => x.id).join(', ')}): wait for their answers first` };
    // Written in now, so Approve starts what the card shows.
    const resolved = this.resolve(floor, ask);
    const model = this.modelOf(floor, resolved);
    const provider = resolved.provider;
    const desk = ask.desk ?? d.freeDesk(floor);
    const role = d.roleOf(floor, me.id);
    const title = role ? ROLE_BY_ID.get(role)?.title : undefined;
    const card: HireCard = {
      by: me.name,
      ...(title ? { byRole: title } : {}),
      why: clip(ask.reason ?? firstLine(ask.prompt), 300),
      task: clip(ask.prompt, 600),
      provider,
      model,
      desk: desk ?? 'the next free desk (none free now)',
      ...(ask.issue ? { issue: ask.issue } : {}),
      estimate: d.estimate(floor, resolved.model, provider),
    };
    const request: HireAskRecord = { id: `hire-${randomBytes(4).toString('hex')}`, floor, at: d.now(), byWorkerId: me.id, ...(role ? { byRole: role } : {}), ...(owner ? { owner } : {}), ask: resolved, card, status: 'pending' };
    data.requests.push(request);
    saveGuard(d.dataDir, floor);
    d.changed(floor);
    d.toast(floor, `🙋 ${me.name} asks to hire a helper on ${model}: see ✅ Approvals`);
    d.audit(floor, 'worker.hire-ask', agent(me.name, me.id), `Asked the Project Manager to hire a helper on ${model}`, { request: request.id, model, provider, desk: card.desk, issue: ask.issue, estimate: card.estimate, prompt: { length: ask.prompt.length } });
    return { kind: 'waiting', request, joined: false, note: waitingReply('a helper', model, request.id, false) };
  }

  private pending(floor: string, id: string): HireAskRecord | string {
    const r = guardData(this.deps.dataDir, floor).requests.find((x) => x.id === id);
    if (!r) return 'No such hire request';
    if (r.status !== 'pending') return `That hire was already ${r.status}${r.decidedBy ? ` by ${r.decidedBy}` : ''}`;
    if (this.deciding.has(id)) return 'That hire is being decided now';
    return r;
  }

  /** The Project Manager's Approve: the worker starts as the asking agent asked, and the agent is told who it got. */
  async approve(floor: string, id: string, by: string, byId?: string): Promise<Decided> {
    const d = this.deps;
    const r = this.pending(floor, id);
    if (typeof r === 'string') return { ok: false, status: r.startsWith('No such') ? 404 : 409, error: r };
    // Nobody to give the helper its work: no paid worker left alone at a desk. The card stays for a later answer.
    const now = d.askerNow(floor, r.byWorkerId, r.byRole);
    if (!now) return { ok: false, status: 409, error: `${r.card.by} isn't at work now (benched or sent home), so nobody would give the helper its work: wake ${r.card.by} first, or Reject` };
    this.deciding.add(id);
    try {
      // The desk it asked for may have been taken since: the next free one then.
      const ask = r.ask.desk && !d.deskFree(floor, r.ask.desk) ? { ...r.ask, desk: undefined } : r.ask;
      const asker = { id: now, name: r.card.by };
      const out = await d.spawn(floor, asker, ask, r.owner, by);
      if (!out.ok) return { ok: false, status: out.status, error: out.error };
      Object.assign(r, { status: 'approved', decidedBy: by, decidedAt: d.now(), workerId: out.worker.id, workerName: out.worker.name });
      this.noteHired(floor, out.worker, asker, by);
      d.changed(floor);
      d.audit(floor, 'worker.hire-approve', human(by, byId), `Approved ${r.card.by}'s helper hire: ${out.worker.name} on ${r.card.model}`, { request: r.id, model: r.card.model, desk: out.desk }, { kind: 'worker', id: out.worker.id, label: out.worker.name });
      const branch = out.worker.worktree ? ` on branch ${out.worker.worktree.branch}` : '';
      const miss = d.tell(floor, now, `The Project Manager (${by}) approved your helper hire (${r.id}): ${out.worker.name} is at ${out.desk}${branch} (id ${out.worker.id}), on ${r.card.model}, with the task you gave. It is not on the project's team: tell it what it needs with office-workers tell, and send it home when its work is done.`);
      return { ok: true, request: r, ...(miss ? { warning: `${out.worker.name} started, but ${r.card.by} couldn't be told (${miss}): tell ${r.card.by} who it got, or send ${out.worker.name} home` } : {}) };
    } finally {
      this.deciding.delete(id);
    }
  }

  /** The Project Manager's Reject: nothing starts, and the asking agent is told why. */
  reject(floor: string, id: string, by: string, reason: string | undefined, byId?: string): Decided {
    const d = this.deps;
    const r = this.pending(floor, id);
    if (typeof r === 'string') return { ok: false, status: r.startsWith('No such') ? 404 : 409, error: r };
    const why = reason?.replace(/\s+/g, ' ').trim().slice(0, 1000) || undefined;
    Object.assign(r, { status: 'rejected', decidedBy: by, decidedAt: d.now(), ...(why ? { reason: why } : {}) });
    saveGuard(d.dataDir, floor);
    d.changed(floor);
    d.audit(floor, 'worker.hire-reject', human(by, byId), `Rejected ${r.card.by}'s helper hire on ${r.card.model}${why ? `: ${why}` : ''}`, { request: r.id, model: r.card.model, ...(why ? { reason: why } : {}) });
    const now = d.askerNow(floor, r.byWorkerId, r.byRole);
    const text = `The Project Manager (${by}) declined your request to hire a helper on ${r.card.model} (${r.id})${why ? `: ${why}` : '.'} Don't start one another way: carry on with the team you have (your own subagents, or the member who covers that work), or raise it with escalate if it blocks you.`;
    const miss = now ? d.tell(floor, now, text) : `${r.card.by} isn't at work now`;
    return { ok: true, request: r, ...(miss ? { warning: `Declined, but ${r.card.by} couldn't be told (${miss}): tell ${r.card.by} when you can, so it stops waiting` } : {}) };
  }

  /** The Project Manager's answer to "may agents hire helpers without asking" on this project; undefined follows the level. */
  setAllow(floor: string, allow: boolean | undefined, by: string, byId?: string) {
    const d = this.deps;
    const data = guardData(d.dataDir, floor);
    if (allow === undefined) delete data.allow;
    else data.allow = allow;
    saveGuard(d.dataDir, floor);
    d.changed(floor);
    d.audit(floor, 'roster.helper-hires', human(by, byId), allow ? 'Let agents hire helpers without asking' : allow === false ? 'Agents ask before hiring a helper' : 'Helper hires follow the autonomy level', { allow });
  }

  /** A worker an agent hired: tagged off-team on the floor, the Agents page and the budget. */
  private noteHired(floor: string, w: WorkerInfo, by: Who, approvedBy?: string) {
    const data = guardData(this.deps.dataDir, floor);
    data.hired.push({ workerId: w.id, name: w.name, by: by.name, byWorkerId: by.id, at: this.deps.now(), ...(approvedBy ? { approvedBy } : {}) });
    saveGuard(this.deps.dataDir, floor);
  }
}

const guards = new WeakMap<object, HireGuard>();

/** The office's hire guard (one per office). */
export function hireGuardOf(ctx: Ctx): HireGuard {
  let g = guards.get(ctx.cfg);
  if (g) return g;
  const floorOf = (id: string) => ctx.floors.get(id);
  const ledgerOf = (id: string) => {
    const b = budgetOf(ctx);
    const ref = b.floorRef(id);
    return ref ? b.file(ref).ledger : undefined;
  };
  g = new HireGuard({
    dataDir: ctx.cfg.dataDir,
    now: () => Date.now(),
    hasTeam: (id) => {
      try {
        return hasTeam(rosterOf(ctx).data(id));
      } catch {
        return false;
      }
    },
    level: (id) => rosterOf(ctx).data(id).settings.autonomy,
    roleOf: (id, workerId) => {
      const floor = floorOf(id);
      return floor ? rosterOf(ctx).roleOf(teamFloor(ctx, floor), workerId) : undefined;
    },
    askerNow: (id, workerId, role) => {
      const floor = floorOf(id);
      if (!floor) return undefined;
      if (floor.workers.get(workerId)) return workerId;
      const m = role ? rosterOf(ctx).data(id).members[role] : undefined;
      return m?.workerId && floor.workers.get(m.workerId) ? m.workerId : undefined;
    },
    deskFree: (id, desk) => !floorOf(id)?.workers.deskOccupied(desk),
    freeDesk: (id) => {
      const floor = floorOf(id);
      return floor ? nextFreeSeat((s) => floor.workers.deskOccupied(s), floor.plan.wing)?.id : undefined;
    },
    officeDefault: (id) => floorOf(id)?.workers.officeDefault ?? { provider: 'claude' },
    estimate: (id, model, provider) => {
      const sources: CostSource[] = [];
      try {
        const here = ledgerOf(id);
        if (here) sources.push({ label: 'this project', rows: here.rows, agents: here.agents });
        const rows: CostSource['rows'][number][] = [];
        let agents: CostSource['agents'] = {};
        for (const other of ctx.floors.keys()) {
          if (other === id) continue;
          const l = ledgerOf(other);
          if (l) (rows.push(...l.rows), (agents = { ...agents, ...l.agents }));
        }
        if (rows.length) sources.push({ label: "the office's other projects", rows, agents });
      } catch {
        // no ledger yet: the default rates
      }
      return estimateHire(model, provider, sources);
    },
    spawn: async (id, asker, ask, owner, approvedBy) => {
      const floor = floorOf(id);
      if (!floor) return { ok: false, status: 410, error: 'This project closed' };
      return hireWorker(ctx, floor, asker, ask, owner, approvedBy);
    },
    tell: (id, workerId, text) => {
      const floor = floorOf(id);
      const w = floor?.workers.get(workerId);
      if (!floor || !w) return 'not on the floor any more';
      const sent = rosterOf(ctx).delivery.send(teamFloor(ctx, floor), w, text, { origin: 'office', by: 'Helper hires', wake: true });
      return sent.status === 'refused' ? sent.why : undefined;
    },
    changed: (id) => {
      const floor = floorOf(id);
      if (floor) teamFloor(ctx, floor).changed();
    },
    toast: (id, text, level) => ctx.toastFloor(floorOf(id), text, level),
    audit: (floor, action, actor, summary, details, target) => void audit.record({ floor, actor, action, summary, details, target }),
  });
  guards.set(ctx.cfg, g);
  return g;
}
