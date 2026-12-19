// 🩺 The project machine check (shared/project-preflight.ts, ./checks.ts): what a Mendix project's agents need on
// this computer, run for real. It runs before "Hire the project team" (./wizard-step.ts: a red row holds the hires
// and the setup says what to fix, then Retry), on the setup panel's 🔄 Re-check (POST /api/project-preflight/run,
// admins only), on its card's answer, and when the stage-unknown card asks for gate-check again. A red check raises
// one card (never two while one is open): what is red and what fixes each, with first-run setup's 🔧 Fix on the
// setup panel where first-run has one; a green check closes it. "Leave it for now" puts the card off for four hours,
// never the hold on hiring. A row that isn't ok names first what the office's tool memory already has for it
// (server/tool-memory/). Checks are audited (project-preflight.checked); kept in <data>/project-preflight/.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../office/context.js';
import type { Floor } from '../floor.js';
import { audit, byWhom, office } from '../audit/index.js';
import type { RoleId } from '../../shared/roster/roles.js';
import type { EscalationAsk } from '../../shared/roster/escalation.js';
import { hireRefusal, machineCard, machineLater, machineRed, type MachineCheck, type MachineView, type MachineWhy } from '../../shared/project-preflight.js';
import type { CardAnswer } from '../stage-gate/reconcile.js';
import { findMpr } from '../liveapp/checkout.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import { managerRole } from '../roster/coverage.js';
import { checkProjectMachine, type PreflightDeps, type ProjectFacts } from './checks.js';
import { preflightDepsFor } from './machine.js';
import { preflightRecordOf, savePreflightRecord, type PreflightRecord } from './store.js';
import { withRemembered } from '../tool-memory/index.js';

/** How often open cards' answers are looked at. */
export const TICK_MS = 60_000;
/** "Leave it for now": no new card for this long. */
export const LATER_MS = 4 * 3_600_000;

export interface PreflightFloor {
  id: string;
  dir: string;
  name: string;
}

export interface PreflightServiceDeps {
  dataDir: string;
  now(): number;
  /** The machine's deps for the project (a test office's are scripted). */
  machine(f: PreflightFloor): PreflightDeps;
  /** Raises the card; its id, or undefined. */
  raise(f: PreflightFloor, ask: EscalationAsk, source: string): string | undefined;
  card(f: PreflightFloor, id: string): CardAnswer | undefined;
  /** Closes an open card the office no longer needs answered. */
  settle(f: PreflightFloor, id: string, why: string): void;
  /** The pages should look again. */
  changed(f: PreflightFloor): void;
}

/** A project's checks running now, so a second Re-check or the hire waits on the same one. */
const running = new Map<string, Promise<MachineCheck>>();

/** What the project is: a toolkit project (PROJECT.md with a Decisions register), a Mendix app (an .mpr), or neither. */
export function projectFacts(dir: string): ProjectFacts {
  let register = '';
  try {
    register = readFileSync(path.join(dir, 'PROJECT.md'), 'utf8');
  } catch {
    // Not a toolkit project.
  }
  const toolkit = /^##\s*Decisions/m.test(register);
  let mpr: string | undefined;
  try {
    mpr = findMpr(dir);
  } catch {
    mpr = undefined;
  }
  return { dir, toolkit, mendix: toolkit || !!mpr };
}

/** Runs the check (or joins the one running), keeps it, raises or closes the card. Never throws. */
export function runMachineCheck(sd: PreflightServiceDeps, f: PreflightFloor, why: MachineWhy, by?: string): Promise<MachineCheck> {
  const had = running.get(f.id);
  if (had) return had;
  const p = (async () => {
    const start = sd.now();
    const facts = projectFacts(f.dir);
    let rows: MachineCheck['rows'];
    try {
      // A row that isn't ok says first what the office already has for it (server/tool-memory/).
      rows = withRemembered({ dataDir: sd.dataDir }, await checkProjectMachine(sd.machine(f), facts));
    } catch (err) {
      rows = [{ id: 'check', label: 'Machine check', status: 'fail', text: `The check failed: ${(err as Error).message.slice(0, 200)}` }];
    }
    const check: MachineCheck = { at: sd.now(), ms: sd.now() - start, why, toolkit: facts.toolkit, rows };
    const red = machineRed(rows);
    audit.record({
      floor: f.id,
      actor: by ? byWhom(by) : office(),
      action: 'project-preflight.checked',
      target: { kind: 'project', id: f.id, label: 'Machine check' },
      summary: red.length ? `Machine check (${why}): ${red.length} to fix: ${red.map((r) => r.label).join(', ')}` : `Machine check (${why}): green`,
      details: { why, rows: rows.map((r) => `${r.id}:${r.status}`), red: red.map((r) => ({ id: r.id, text: r.text.slice(0, 200) })) },
      severity: red.length ? 'warning' : 'info',
    });
    const rec: PreflightRecord = { ...preflightRecordOf(sd.dataDir, f.id), last: check };
    cardAfter(sd, f, rec, check);
    savePreflightRecord(sd.dataDir, f.id, rec);
    sd.changed(f);
    return check;
  })().finally(() => running.delete(f.id));
  running.set(f.id, p);
  return p;
}

/** A red check raises the card (none open, not put off); a green one closes it. */
function cardAfter(sd: PreflightServiceDeps, f: PreflightFloor, rec: PreflightRecord, check: MachineCheck) {
  const red = machineRed(check.rows);
  if (!red.length) {
    if (rec.card) {
      sd.settle(f, rec.card, 'The machine check is green now');
      audit.record({ floor: f.id, actor: office(), action: 'project-preflight.cleared', target: { kind: 'project', id: f.id, label: 'Machine check' }, summary: 'The machine check is green: its card is closed', severity: 'info' });
      delete rec.card;
    }
    delete rec.quietUntil;
    return;
  }
  if (rec.card || (rec.quietUntil && rec.quietUntil > sd.now())) return;
  const id = sd.raise(f, { urgency: 'important', trigger: 'blocked', ...machineCard(red, f.name) }, `🩺 Machine check: ${red.map((r) => r.label).join(', ')} to fix before the team is hired`);
  if (id) rec.card = id;
}

/** The card's answer: check again, or leave it for now. True when something moved. */
export async function lookCard(sd: PreflightServiceDeps, f: PreflightFloor): Promise<boolean> {
  const rec: PreflightRecord = { ...preflightRecordOf(sd.dataDir, f.id) };
  if (!rec.card) return false;
  const e = sd.card(f, rec.card);
  if (e && !(e.status === 'resolved' && e.resolution)) return false;
  const r = e?.resolution;
  delete rec.card;
  if (r && !r.auto && r.outcome !== 'superseded' && machineLater(r.verdict, r.text)) {
    rec.quietUntil = sd.now() + LATER_MS;
    audit.record({ floor: f.id, actor: byWhom(r.by), action: 'project-preflight.later', target: { kind: 'project', id: f.id, label: 'Machine check' }, summary: 'Left the machine check for now: no new card for 4 hours (hiring the team still waits for a green check)', severity: 'info' });
    savePreflightRecord(sd.dataDir, f.id, rec);
    sd.changed(f);
    return true;
  }
  savePreflightRecord(sd.dataDir, f.id, rec);
  // Answered (or closed): look again; still red raises a new card.
  await runMachineCheck(sd, f, 'card', r && !r.auto ? r.by : undefined);
  return true;
}

/** Before the team is hired: why not (the check is red), or undefined. */
export async function hireGate(sd: PreflightServiceDeps, f: PreflightFloor, by: string): Promise<string | undefined> {
  const check = await runMachineCheck(sd, f, 'hire', by);
  const red = machineRed(check.rows);
  return red.length ? hireRefusal(red) : undefined;
}

/** What the setup panel shows. */
export function machineView(sd: PreflightServiceDeps, f: PreflightFloor): MachineView {
  const rec = preflightRecordOf(sd.dataDir, f.id);
  return { ...(rec.last ? { last: rec.last } : {}), running: running.has(f.id), ...(rec.card ? { card: rec.card } : {}) };
}

/** The last check kept for a project (the stage-unknown card quotes it). */
export const lastMachineCheck = (dataDir: string, floorId: string): MachineCheck | undefined => preflightRecordOf(dataDir, floorId).last;

const wired = new WeakMap<Ctx, PreflightServiceDeps>();
const ref = (floor: Floor): PreflightFloor => ({ id: floor.id, dir: floor.dir, name: floor.def.repo ?? floor.id });

/** The office's wiring: the machine (or a test office's script), the roster's escalations. */
export function preflightDeps(ctx: Ctx): PreflightServiceDeps {
  const had = wired.get(ctx);
  if (had) return had;
  const real = (f: PreflightFloor): Floor | undefined => ctx.floors.get(f.id);
  const deps: PreflightServiceDeps = {
    dataDir: ctx.cfg.dataDir,
    now: Date.now,
    machine: (f) => preflightDepsFor(ctx, f.dir),
    raise(f, ask, source) {
      const floor = real(f);
      if (!floor) return undefined;
      const r = rosterOf(ctx);
      const d = r.data(floor.id);
      const role: RoleId = managerRole(d);
      const m = d.members[role];
      return r.escalations.raiseFor(teamFloor(ctx, floor), { workerId: m?.workerId ?? 'project-preflight', by: m?.name ?? 'The office', role }, ask, source).id;
    },
    card(f, id) {
      const floor = real(f);
      return floor ? rosterOf(ctx).data(floor.id).escalations.find((e) => e.id === id) : undefined;
    },
    settle(f, id, why) {
      const floor = real(f);
      if (floor) rosterOf(ctx).escalations.settle(teamFloor(ctx, floor), id, why);
    },
    changed(f) {
      const floor = real(f);
      if (floor) ctx.toFloor(floor, { t: 'roster.changed', floor: floor.id });
    },
  };
  wired.set(ctx, deps);
  return deps;
}

/** The office's machine check for a project. */
export function preflightOf(ctx: Ctx) {
  const sd = preflightDeps(ctx);
  return {
    view: (floor: Floor) => machineView(sd, ref(floor)),
    run: (floor: Floor, why: MachineWhy, by?: string) => runMachineCheck(sd, ref(floor), why, by),
    /** For the wizard's team step: why the team can't be hired yet, or undefined. */
    async gate(floorId: string, by: string): Promise<string | undefined> {
      const floor = ctx.floors.get(floorId);
      return floor ? hireGate(sd, ref(floor), by) : undefined;
    },
    last: (floorId: string) => lastMachineCheck(sd.dataDir, floorId),
  };
}

/** Starts the card looks; returns what stops them. */
export function startProjectPreflight(ctx: Ctx): () => void {
  const sd = preflightDeps(ctx);
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      for (const floor of [...ctx.floors.values()]) if (preflightRecordOf(sd.dataDir, floor.id).card) await lookCard(sd, ref(floor)).catch((e: Error) => console.error(`agent-office: machine check on ${floor.id}: ${e.message}`));
    } finally {
      busy = false;
    }
  }, TICK_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
