// The stage gate (shared/stage-gate.ts): an agent's adoption or stage waiver needs the Project Manager. Each toolkit
// project is looked at every two minutes and soon after main moves (./scan.ts: PROJECT.md and the build log on the
// default branch and the team's recent branches), and a waiver added after the project began, or one the toolkit marked
// human-pending, is an urgent Needs-you card raised for the agent who added it ("Ava waived Stages 0–4: approve /
// reject", with the reason). Until it is approved its stages don't count as done (./held.ts, read by the setup view
// through gate-play.ts holdWaivers). The answer goes back to the agent with the card, and the office tells it plainly
// what it means; both decisions are audited (stage-gate.waiver-approved / -rejected). A waiver line that goes from main
// and the branches marks its open card gone. Kept in <data>/stage-gate/<project>.json (./store.ts).

import type { Ctx } from '../office/context.js';
import type { Floor } from '../floor.js';
import { runGit, type Git } from '../gitgraph/index.js';
import { audit, byWhom, office } from '../audit/index.js';
import { onOriginNews } from '../floor-sync/bus.js';
import { onForgetFloor } from '../office/forget.js';
import { ROLES, type RoleId } from '../../shared/roster/roles.js';
import type { EscalationAsk } from '../../shared/roster/escalation.js';
import { approvedStages, decisionText, heldModeStages, heldStages, stagesText, waiverCard, waiverHow, type StageWaiver } from '../../shared/stage-gate.js';
import { addedBy, atIntake, forgetScan, lookWaivers } from './scan.js';
import { newKeys, reconcile, settle, type CardAnswer } from './reconcile.js';
import { allRecords, recordOf, saveRecord, type FloorRecord } from './store.js';
import { dropHeld, setHeld } from './held.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import { managerRole } from '../roster/coverage.js';

/** How often each project's git is looked at (sooner when main moves); answers on the cards are read every TICK_MS. */
export const LOOK_MS = 2 * 60_000;
export const TICK_MS = 30_000;
/** At most this many new waivers' authors are looked up in one look (the rest on the next). */
const NEW_PER_LOOK = 5;

/** A project as the stage gate sees it. */
export interface GateFloor {
  id: string;
  dir: string;
}

export interface StageGateDeps {
  dataDir: string;
  git: Git;
  now(): number;
  /** Raises the card for `w` (for the agent who added it, else whoever covers Management); its id, or undefined. */
  raise(f: GateFloor, w: StageWaiver, ask: EscalationAsk): { id: string; role?: string } | undefined;
  /** The card's state now. */
  card(f: GateFloor, id: string): CardAnswer | undefined;
  /** Marks an open card's waiver gone from main and the branches (`what`), or back (undefined). */
  gone(f: GateFloor, id: string, what: string | undefined): void;
  /** Tells the agent (its role) what the decision means, after its turn. */
  tell(f: GateFloor, role: string | undefined, text: string, key: string): Promise<string | undefined>;
  /** The pages and the setup view should look again (held stages moved, a card changed). */
  changed(f: GateFloor): void;
}

/** One project's look: git read, cards raised and closed, answers settled, the record kept. Never throws. */
export async function lookFloor(deps: StageGateDeps, f: GateFloor): Promise<FloorRecord | undefined> {
  try {
    const look = await lookWaivers(f.dir, deps.git, deps.now());
    if (!look) return undefined;
    const rec = recordOf(deps.dataDir, f.id, f.dir);
    if (!look.toolkit && !rec.waivers.length) return apply(deps, f, rec, false);
    const fresh = newKeys(rec.waivers, look).slice(0, NEW_PER_LOOK);
    const added = new Map<string, { by?: string; at?: number; sha?: string; intake?: boolean }>();
    for (const s of fresh) {
      const a = await addedBy(f.dir, deps.git, s.sha, s.reg.line);
      // A mode line set while the project was still at intake is its shape, not a waiver to approve.
      added.set(s.key, s.reg.kind === 'mode' && a.sha ? { ...a, intake: await atIntake(f.dir, deps.git, a.sha) } : a);
    }
    // A waiver put back after it was gone: who put it back (the newest commit that touched its line).
    for (const old of rec.waivers.filter((w) => w.goneAt !== undefined).slice(0, NEW_PER_LOOK)) {
      const s = look.seen.find((x) => x.key === old.key && x.ref === 'main') ?? look.seen.find((x) => x.key === old.key);
      if (s) added.set(s.key, await addedBy(f.dir, deps.git, s.sha, s.reg.line, true));
    }
    // Keys beyond the batch wait for the next look (their author isn't known yet).
    const later = new Set(newKeys(rec.waivers, look).slice(NEW_PER_LOOK).map((s) => s.key));
    const r = reconcile(rec.waivers, { ...look, seen: look.seen.filter((s) => !later.has(s.key)) }, added, deps.now());
    let waivers = r.waivers;
    for (const w of r.gone) if (w.escalation && w.state === 'pending') deps.gone(f, w.escalation, `The waiver line is gone (or changed) in PROJECT.md on ${look.branch} and the team's branches`);
    for (const w of r.back) if (w.escalation && w.state === 'pending') deps.gone(f, w.escalation, undefined);
    for (const w of r.raise) {
      if (!rec.waivers.some((x) => x.key === w.key)) record(f, 'stage-gate.waiver-found', office(), w, `${w.by ?? 'An agent'} waived ${stagesText(w.stages)} (${waiverHow(w)}): the stages don't count as done until the Project Manager approves`);
      const card = deps.raise(f, w, { urgency: 'urgent', trigger: 'plan', ...waiverCard(w, look.branch) });
      if (card) waivers = waivers.map((x) => (x.key === w.key ? { ...x, escalation: card.id, ...(card.role ? { role: card.role } : {}) } : x));
    }
    for (const w of r.waivers) if (!rec.waivers.some((x) => x.key === w.key) && !r.raise.some((x) => x.key === w.key)) record(f, 'stage-gate.waiver-seen', office(), w, `${stagesText(w.stages)} waived at the project's start (${waiverHow(w)}): counted as done, no card`, 'info');
    return await settleInto(deps, f, { dir: f.dir, waivers });
  } catch (err) {
    console.error(`agent-office: stage gate on ${f.id}: ${(err as Error).message}`);
    return undefined;
  }
}

/** Reads the answers on a project's open cards (no git); the record. */
export async function settleFloor(deps: StageGateDeps, f: GateFloor): Promise<FloorRecord> {
  return settleInto(deps, f, recordOf(deps.dataDir, f.id, f.dir));
}

async function settleInto(deps: StageGateDeps, f: GateFloor, rec: FloorRecord): Promise<FloorRecord> {
  const s = settle(rec.waivers, (id) => deps.card(f, id));
  const next: FloorRecord = { dir: f.dir, waivers: s.waivers };
  const before = JSON.stringify(recordOf(deps.dataDir, f.id, f.dir));
  for (const d of s.decided) {
    const w = d.waiver;
    record(f, d.approved ? 'stage-gate.waiver-approved' : 'stage-gate.waiver-rejected', byWhom(d.by), w, `${d.approved ? 'Approved' : 'Did not approve'} ${w.by ?? 'an agent'}'s waiver of ${stagesText(w.stages)}${d.approved ? ': the stages count as done' : ': the stages stay not done until the waiver is taken out and they are finished'}`, 'notice', { answer: d.text.slice(0, 300), escalation: w.escalation });
    const err = await deps.tell(f, w.role, decisionText(w, d.approved, d.by), w.key).catch((e: Error) => e.message);
    if (err) console.warn(`agent-office: stage gate: ${w.by ?? 'the agent'} wasn't told the decision on ${stagesText(w.stages)}: ${err}`);
  }
  if (JSON.stringify(next) !== before) saveRecord(deps.dataDir, f.id, next);
  return apply(deps, f, next, s.decided.length > 0);
}

/** The held stages put in force for the setup view; the pages told when they moved (or a decision came in). */
function apply(deps: StageGateDeps, f: GateFloor, rec: FloorRecord, decided: boolean): FloorRecord {
  const moved = setHeld(f.dir, heldStages(rec.waivers), approvedStages(rec.waivers), heldModeStages(rec.waivers));
  if (moved || decided) deps.changed(f);
  return rec;
}

function record(f: GateFloor, action: string, actor: ReturnType<typeof office>, w: StageWaiver, summary: string, severity: 'info' | 'notice' | 'warning' = 'warning', extra: Record<string, unknown> = {}) {
  audit.record({ floor: f.id, actor, action, target: { kind: 'stage', id: w.key, label: `${stagesText(w.stages)} waived` }, summary, details: { kind: w.kind, target: w.target, stages: w.stages, reason: w.reason.slice(0, 300), by: w.by, humanPending: w.humanPending, atStart: w.atStart, onMain: w.onMain, branches: w.branches, ...(w.sha ? { sha: w.sha } : {}), ...extra }, severity });
}

/** The held stages from every project's record, in force from the office's start (before the first look). */
export function restoreHeld(dataDir: string): void {
  for (const r of allRecords(dataDir).values()) setHeld(r.dir, heldStages(r.waivers), approvedStages(r.waivers), heldModeStages(r.waivers));
}

/** The office's wiring: the roster's escalations and tell. */
export function stageGateDeps(ctx: Ctx): StageGateDeps {
  const real = (f: GateFloor): Floor | undefined => ctx.floors.get(f.id);
  return {
    dataDir: ctx.cfg.dataDir,
    git: runGit,
    now: Date.now,
    raise(f, w, ask) {
      const floor = real(f);
      if (!floor) return undefined;
      const r = rosterOf(ctx);
      const d = r.data(floor.id);
      // The agent who added it, by its commit's name; else whoever covers Management relays it.
      const named = w.by ? ROLES.find((x) => d.members[x.id]?.name.toLowerCase() === w.by!.toLowerCase())?.id : undefined;
      const role: RoleId = named ?? managerRole(d);
      const m = d.members[role];
      const e = r.escalations.raiseFor(teamFloor(ctx, floor), { workerId: m.workerId ?? 'stage-gate', by: m.name, role }, ask, `🚧 Stage gate: ${w.by ?? 'an agent'} waived ${stagesText(w.stages)}, waiting for your approval`);
      return { id: e.id, role };
    },
    card(f, id) {
      const floor = real(f);
      return floor ? rosterOf(ctx).data(floor.id).escalations.find((e) => e.id === id) : undefined;
    },
    gone(f, id, what) {
      const floor = real(f);
      if (floor) rosterOf(ctx).escalations.markGone(teamFloor(ctx, floor), id, what);
    },
    async tell(f, role, text, key) {
      const floor = real(f);
      if (!floor) return 'The project is gone';
      return rosterOf(ctx).interrupts.tell(teamFloor(ctx, floor), text, 'The office', 'after', {}, undefined, `tell:stage-gate-${key}`, undefined, role as RoleId | undefined);
    },
    changed(f) {
      const floor = real(f);
      if (floor) ctx.toFloor(floor, { t: 'roster.changed', floor: floor.id });
    },
  };
}

/** Starts the looks; returns what stops them. */
export function startStageGate(ctx: Ctx): () => void {
  const deps = stageGateDeps(ctx);
  restoreHeld(deps.dataDir);
  const lastLook = new Map<string, number>();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const floor of [...ctx.floors.values()]) {
        const f = { id: floor.id, dir: floor.dir };
        if (deps.now() - (lastLook.get(floor.dir) ?? -Infinity) >= LOOK_MS) {
          lastLook.set(floor.dir, deps.now());
          await lookFloor(deps, f);
        } else if (recordOf(deps.dataDir, f.id, f.dir).waivers.some((w) => w.state === 'pending' && w.escalation)) await settleFloor(deps, f);
      }
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();
  const first = setTimeout(() => void tick(), 20_000);
  first.unref?.();
  // Main moved: the next tick looks at that project's git again.
  const offNews = onOriginNews((dir, news) => news === 'fetched' && lastLook.delete(dir));
  const offForget = onForgetFloor((f) => {
    lastLook.delete(f.dir);
    dropHeld(f.dir);
    forgetScan(f.dir);
  });
  return () => {
    clearInterval(timer);
    clearTimeout(first);
    offNews();
    offForget();
  };
}
