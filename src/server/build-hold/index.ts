// The Build hold (shared/build-hold.ts): Build waits until the architecture (Stage 3) and the build plan (Stage 4) are
// clear, the Project Manager's rule. Every minute each project's setup view (the office's own gate-check, with an agent's
// unapproved waiver already not counted: server/stage-gate/) says whether they are; while one isn't, and the Project
// Manager hasn't allowed Build for a while, the floor's marker is in place (./marker.ts) and every Claude worker's
// bin/build-guard.js holds model writes and Build dispatches. The first held call raises one card for its agent (./guard.ts
// hears it): what is missing, "Allow Build for N hours" or Keep holding. The answer is audited (build-hold.allowed /
// build-hold.kept), goes back to the agent with the card, and the allowance lapses by itself. Once the stages are clear
// the card closes and the agents held are told. Planning and architecture work is never held.
//
// Also here: a pipeline project whose stage the office can't tell (gate-check can't run, the budget books spend to no
// stage) for STAGE_UNKNOWN_MS gets one card pointing at the machine check. Kept in <data>/build-hold/<project>.json (./store.ts).

import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../office/context.js';
import type { Floor } from '../floor.js';
import { agent, audit, byWhom, office } from '../audit/index.js';
import { onForgetFloor } from '../office/forget.js';
import type { RoleId } from '../../shared/roster/roles.js';
import type { EscalationAsk } from '../../shared/roster/escalation.js';
import { allowHours, answerLater, buildMissing, hasStageVerdicts, pipeline, clearText, holdCard, holdNow, holdReason, missingText, STAGE_UNKNOWN_MS, stageUnknown, unknownCard, type HoldView } from '../../shared/build-hold.js';
import type { CardAnswer } from '../stage-gate/reconcile.js';
import { holdRecordOf, saveHoldRecord, type HoldRecord } from './store.js';
import { approvedFor } from '../stage-gate/held.js';
import { holdMarkerPath, removeHoldMarker, writeHoldMarker } from './marker.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import { managerRole } from '../roster/coverage.js';
import { wizardOf } from '../wizard/index.js';
import { currentStage } from '../budget/stage.js';
import { lastMachineCheck, preflightOf } from '../project-preflight/index.js';
import { machineLine } from '../../shared/project-preflight.js';

/** How often each project's stages are looked at. */
export const TICK_MS = 60_000;
/** "Leave it for now" on the stage-unknown card, or Keep holding on the Build card: asked again after this long. */
export const LATER_MS = 4 * 3_600_000;

/** A project as the Build hold sees it. */
export interface HoldFloor {
  id: string;
  dir: string;
}

/** Who a card is raised for: the agent whose call was held, else (undefined) whoever covers Management. */
export interface HoldWho {
  workerId: string;
  by: string;
  role?: string;
}

export interface BuildHoldDeps {
  dataDir: string;
  now(): number;
  /** The project's setup view (verdicts with unapproved waivers not counted, decisions, sign-offs, the check). */
  view(f: HoldFloor): Promise<HoldView | undefined>;
  /** The budget's stage for the project ('—': none). */
  budgetStage(f: HoldFloor): string | undefined;
  /** Raises a card; its id (and the role it is for), or undefined. */
  raise(f: HoldFloor, ask: EscalationAsk, who: HoldWho | undefined, source: string): { id: string; role?: string } | undefined;
  /** The card's state now. */
  card(f: HoldFloor, id: string): CardAnswer | undefined;
  /** Closes an open card the office no longer needs answered (nothing is sent). */
  settle(f: HoldFloor, id: string, why: string): void;
  /** Tells a role something, after its turn. */
  tell(f: HoldFloor, role: string | undefined, text: string, key: string): Promise<string | undefined>;
  /** Runs gate-check again, and the machine check (the stage-unknown card's answer). */
  recheck(f: HoldFloor): void;
  /** What the project's last machine check found, in a line (project-preflight/), for the stage-unknown card. */
  machine?(f: HoldFloor): string | undefined;
  /** The pages should look again. */
  changed(f: HoldFloor): void;
}

const done = (e: CardAnswer | undefined) => !!e && e.status === 'resolved' && !!e.resolution;

/** One project's look: the card's answer read, the allowance lapsed, the marker put in place or taken away, the stage-unknown card. Never throws. */
export async function lookHold(deps: BuildHoldDeps, f: HoldFloor): Promise<HoldRecord | undefined> {
  try {
    const view = await deps.view(f);
    if (!view) return undefined;
    const now = deps.now();
    const rec: HoldRecord = { ...holdRecordOf(deps.dataDir, f.id) };
    let moved = false;
    let toldByCard: string | undefined;

    // The Project Manager answered the card: allow Build for N hours, or keep holding.
    if (rec.card) {
      const e = deps.card(f, rec.card.id);
      if (done(e) || !e) {
        const r = e?.resolution;
        if (r && !r.auto && r.outcome !== 'superseded') {
          const hours = allowHours(r.verdict, r.text);
          if (hours) {
            rec.allow = { hours, until: r.at + hours * 3_600_000, by: r.by, at: r.at };
            toldByCard = rec.card.role;
            record(f, 'build-hold.allowed', byWhom(r.by), `Allowed Build for ${hours} hour${hours === 1 ? '' : 's'} while ${missingText(rec.missing ?? [])}`, 'notice', { hours, until: rec.allow.until, answer: r.text.slice(0, 300), escalation: rec.card.id });
          } else {
            // Keep holding: no new card for a while, however many calls are held meanwhile.
            rec.quietUntil = now + LATER_MS;
            record(f, 'build-hold.kept', byWhom(r.by), `Kept Build held: ${missingText(rec.missing ?? [])}`, 'info', { answer: r.text.slice(0, 300), escalation: rec.card.id });
          }
        }
        delete rec.card;
        moved = true;
      }
    }
    if (rec.allow && rec.allow.until <= now) {
      record(f, 'build-hold.allow-ended', office(), `The ${rec.allow.hours}-hour allowance for Build (${rec.allow.by}) ended`, 'info', { hours: rec.allow.hours, by: rec.allow.by });
      delete rec.allow;
      moved = true;
    }

    const missing = buildMissing(view);
    const held = holdNow(missing, rec.allow, now);
    if (held) {
      if (!rec.since) {
        rec.since = now;
        record(f, 'build-hold.on', office(), `Build held: ${missingText(missing!)}`, 'info', { missing: missing!.map((m) => `${m.id}:${m.status}`) });
        moved = true;
      }
      rec.missing = missing;
      writeHoldMarker(f.dir, { floor: f.id, since: rec.since, missing: missing!, reason: holdReason(missing!) });
    } else {
      removeHoldMarker(f.dir);
      if (rec.since) {
        const clear = !missing?.length;
        record(f, 'build-hold.off', office(), clear ? 'Build no longer held: Stages 3 and 4 are clear' : `Build let through: allowed by ${rec.allow?.by ?? 'the Project Manager'} until ${new Date(rec.allow?.until ?? now).toISOString().slice(0, 16).replace('T', ' ')} UTC`, 'info');
        if (clear && rec.card) {
          deps.settle(f, rec.card.id, 'Stages 3 and 4 are clear now: Build is no longer held');
          toldByCard = undefined;
          delete rec.card;
        }
        const text = clearText(clear ? 'clear' : 'allowed', rec.allow);
        for (const role of new Set(rec.heldRoles ?? [])) {
          if (role === toldByCard) continue;
          const err = await deps.tell(f, role, text, `build-hold-${f.id}-${rec.since}-${role}`).catch((e: Error) => e.message);
          if (err) console.warn(`agent-office: build hold: ${role} wasn't told Build may go: ${err}`);
        }
        delete rec.since;
        delete rec.missing;
        delete rec.heldRoles;
        delete rec.quietUntil;
        moved = true;
      }
    }

    moved = (await unknownLook(deps, f, view, rec, now, held)) || moved;
    saveHoldRecord(deps.dataDir, f.id, rec);
    if (moved) deps.changed(f);
    return rec;
  } catch (err) {
    console.error(`agent-office: build hold on ${f.id}: ${(err as Error).message}`);
    return undefined;
  }
}

/** The stage-unknown card: raised after STAGE_UNKNOWN_MS, answered (gate-check again, or later), closed once the stage is known. True when it moved. */
async function unknownLook(deps: BuildHoldDeps, f: HoldFloor, view: HoldView, rec: HoldRecord, now: number, held: boolean): Promise<boolean> {
  const budget = pipeline(view) ? deps.budgetStage(f) : undefined;
  const u = stageUnknown(view, budget);
  if (!u) {
    if (!rec.unknown) return false;
    if (rec.unknown.card) {
      deps.settle(f, rec.unknown.card, 'The office can tell the stage again');
      record(f, 'stage-unknown.cleared', office(), 'The office can tell the stage again', 'info');
    }
    delete rec.unknown;
    return true;
  }
  const un = (rec.unknown = { ...(rec.unknown ?? { since: now }) });
  let moved = false;
  if (un.card) {
    const e = deps.card(f, un.card);
    if (!e || done(e)) {
      const r = e?.resolution;
      if (r && !r.auto && r.outcome !== 'superseded' && answerLater(r.verdict, r.text)) {
        un.laterUntil = now + LATER_MS;
        record(f, 'stage-unknown.later', byWhom(r.by), 'Left the unknown stage for now: asked again in 4 hours', 'info');
      } else {
        if (r && !r.auto) record(f, 'stage-unknown.recheck', byWhom(r.by), 'Asked for gate-check to run again', 'info');
        deps.recheck(f);
      }
      un.since = now;
      delete un.card;
      moved = true;
    }
  }
  if (!un.card && now - un.since >= STAGE_UNKNOWN_MS && !(un.laterUntil && un.laterUntil > now)) {
    const card = deps.raise(f, { urgency: 'important', trigger: 'blocked', ...unknownCard(u, un.since, { held, verdicts: hasStageVerdicts(view), budgetUnknown: budget === '—' }, deps.machine?.(f)) }, undefined, `❔ Stage unknown: ${u.gate ? "gate-check can't run" : 'spend booked to no stage'}`);
    if (card) {
      un.card = card.id;
      record(f, 'stage-unknown.raised', office(), `The office can't tell the stage: ${u.why}`, 'warning', { since: un.since, gate: u.gate, escalation: card.id });
      moved = true;
    }
  }
  return moved;
}

/**
 * A worker's guard held one of its Build calls (bin/build-guard.js told /office/build-hold): audited, and the card raised
 * for that agent if this hold has none open yet. A call held by a marker the office has since taken away raises nothing.
 */
export function heldCall(deps: BuildHoldDeps, f: HoldFloor, who: HoldWho, why: string, what: string): void {
  audit.record({ floor: f.id, actor: agent(who.by, who.workerId), action: 'build-hold.denied', target: { kind: 'project', id: f.id, label: 'Build' }, summary: `Held ${why}: Build waits for the architecture and the build plan`, details: { why, command: what }, severity: 'notice' });
  const rec: HoldRecord = { ...holdRecordOf(deps.dataDir, f.id) };
  if (!rec.since) return;
  if (who.role && !(rec.heldRoles ?? []).includes(who.role)) rec.heldRoles = [...(rec.heldRoles ?? []), who.role];
  if (!rec.card && !(rec.quietUntil && rec.quietUntil > deps.now())) {
    const card = deps.raise(f, { urgency: 'important', trigger: 'plan', ...holdCard(rec.missing ?? [], who.by, why) }, who, `🚧 Build held: ${who.by} tried ${why} before the architecture and the build plan are clear`);
    if (card) rec.card = { id: card.id, ...(card.role ? { role: card.role } : {}), at: deps.now() };
  }
  saveHoldRecord(deps.dataDir, f.id, rec);
  deps.changed(f);
}

function record(f: HoldFloor, action: string, actor: ReturnType<typeof office>, summary: string, severity: 'info' | 'notice' | 'warning', details: Record<string, unknown> = {}) {
  audit.record({ floor: f.id, actor, action, target: { kind: 'project', id: f.id, label: action.startsWith('stage-unknown') ? 'Stage' : 'Build' }, summary, details, severity });
}

const wired = new WeakMap<Ctx, BuildHoldDeps>();

/** The office's wiring: the setup view, the budget's stage, the roster's escalations and tell. */
export function buildHoldDeps(ctx: Ctx): BuildHoldDeps {
  const had = wired.get(ctx);
  if (had) return had;
  const real = (f: HoldFloor): Floor | undefined => ctx.floors.get(f.id);
  const deps: BuildHoldDeps = {
    dataDir: ctx.cfg.dataDir,
    now: Date.now,
    async view(f) {
      const floor = real(f);
      // With the stages a waiver the Project Manager approved covers (the auto-mode ASSUMED row it wrote then counts).
      return floor ? { ...(await wizardOf(ctx).setup(floor)), approved: approvedFor(floor.dir) } : undefined;
    },
    budgetStage: (f) => currentStage(f.dir),
    raise(f, ask, who, source) {
      const floor = real(f);
      if (!floor) return undefined;
      const r = rosterOf(ctx);
      const d = r.data(floor.id);
      const role = (who?.role as RoleId | undefined) ?? (who ? undefined : managerRole(d));
      const m = role ? d.members[role] : undefined;
      const e = r.escalations.raiseFor(teamFloor(ctx, floor), who ? { workerId: who.workerId, by: who.by, ...(role ? { role } : {}) } : { workerId: m?.workerId ?? 'build-hold', by: m?.name ?? 'The office', ...(role ? { role } : {}) }, ask, source);
      return { id: e.id, ...(role ? { role } : {}) };
    },
    card(f, id) {
      const floor = real(f);
      return floor ? rosterOf(ctx).data(floor.id).escalations.find((e) => e.id === id) : undefined;
    },
    settle(f, id, why) {
      const floor = real(f);
      if (floor) rosterOf(ctx).escalations.settle(teamFloor(ctx, floor), id, why);
    },
    async tell(f, role, text, key) {
      const floor = real(f);
      if (!floor) return 'The project is gone';
      return rosterOf(ctx).interrupts.tell(teamFloor(ctx, floor), text, 'The office', 'after', {}, undefined, `tell:${key}`, undefined, role as RoleId | undefined);
    },
    recheck(f) {
      const floor = real(f);
      if (!floor) return;
      wizardOf(ctx).recheck(floor);
      void preflightOf(ctx).run(floor, 'stage-unknown');
    },
    machine: (f) => machineLine(lastMachineCheck(ctx.cfg.dataDir, f.id)),
    changed(f) {
      const floor = real(f);
      if (floor) ctx.toFloor(floor, { t: 'roster.changed', floor: floor.id });
    },
  };
  wired.set(ctx, deps);
  return deps;
}

/** Starts the looks; returns what stops them. */
export function startBuildHold(ctx: Ctx): () => void {
  const deps = buildHoldDeps(ctx);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const floor of [...ctx.floors.values()]) {
        // Only a toolkit project can be held (its folder has PROJECT.md), or one the office still has something on.
        const rec = holdRecordOf(deps.dataDir, floor.id);
        if (!existsSync(path.join(floor.dir, 'PROJECT.md')) && !rec.since && !rec.unknown && !rec.card && !existsSync(holdMarkerPath(floor.dir))) continue;
        await lookHold(deps, { id: floor.id, dir: floor.dir });
      }
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();
  // After the stage gate's first look (20 s), so an unapproved waiver is already not counted.
  const first = setTimeout(() => void tick(), 30_000);
  first.unref?.();
  const offForget = onForgetFloor((f) => removeHoldMarker(f.dir));
  return () => {
    clearInterval(timer);
    clearTimeout(first);
    offForget();
  };
}
