// The stage gate's bookkeeping, pure: what one look at git (./scan.ts) does to the waivers the office tracks (new ones,
// which need a card, which are gone from main and the team's branches, which came back), and what the Project
// Manager's answer on a card decided. ./index.ts reads git, raises and closes the cards and keeps the file.

import { answerApproves, logFacts, needsApproval, registerHumanPending, type StageWaiver } from '../../shared/stage-gate.js';
import type { Look, Seen } from './scan.js';

/** Gone waivers kept this long for the record, then dropped. */
export const GONE_KEEP_MS = 30 * 86_400_000;

export interface Reconciled {
  waivers: StageWaiver[];
  /** Waivers that need a card now (needs approval, pending, none raised yet). */
  raise: StageWaiver[];
  /** Waivers whose line just went from main and the team's branches. */
  gone: StageWaiver[];
  /** Waivers whose line is back after being gone. */
  back: StageWaiver[];
}

/**
 * Who added each new waiver, found by the caller (./scan.ts addedBy), by key; `intake`: a mode line set while the project
 * was still at intake (./scan.ts atIntake), which counts as the project's start.
 */
export type Added = ReadonlyMap<string, { by?: string; at?: number; sha?: string; intake?: boolean }>;

/** The keys `look` found that the office doesn't track yet (the caller looks up who added them). */
export function newKeys(known: readonly StageWaiver[], look: Look): Seen[] {
  const have = new Set(known.map((w) => w.key));
  const out = new Map<string, Seen>();
  for (const s of look.seen) if (!have.has(s.key) && (!out.has(s.key) || s.ref === 'main')) out.set(s.key, s);
  return [...out.values()];
}

/** The tracked waivers after one look. */
export function reconcile(known: readonly StageWaiver[], look: Look, added: Added, now: number): Reconciled {
  const byKey = new Map<string, Seen[]>();
  for (const s of look.seen) byKey.set(s.key, [...(byKey.get(s.key) ?? []), s]);
  const out: Reconciled = { waivers: [], raise: [], gone: [], back: [] };
  const done = new Set<string>();
  for (const old of known) {
    const seen = byKey.get(old.key);
    done.add(old.key);
    if (!seen) {
      if (old.goneAt !== undefined && now - old.goneAt > GONE_KEEP_MS) continue;
      const w = old.goneAt !== undefined ? old : { ...old, onMain: false, branches: [], goneAt: now };
      if (old.goneAt === undefined) out.gone.push(w);
      out.waivers.push(w);
      continue;
    }
    const w: StageWaiver = { ...old, ...where(seen), humanPending: old.humanPending || pendingIn(seen) };
    delete w.goneAt;
    // Put back after the Project Manager didn't approve it: asked again, on a new card.
    if (old.goneAt !== undefined && old.state === 'rejected') {
      w.state = 'pending';
      delete w.escalation;
      delete w.decidedBy;
      delete w.decidedAt;
    }
    if (old.goneAt !== undefined) {
      // Put back later: the project's start only if it is in the first PROJECT.md (a mode line set at intake, taken out
      // and put back once the planning began, is a waiver like any other).
      w.atStart = look.start.has(old.key);
      const a = added.get(old.key);
      if (a?.by) w.by = a.by;
      if (a?.sha) w.sha = a.sha;
      if (a?.at) w.at = a.at;
      out.back.push(w);
    }
    out.waivers.push(w);
    if (needsApproval(w) && w.state === 'pending' && !w.escalation) out.raise.push(w);
  }
  for (const [key, seen] of byKey) {
    if (done.has(key)) continue;
    const s = seen.find((x) => x.ref === 'main') ?? seen[0];
    const facts = logFacts(s.reg, s.log);
    const a = added.get(key) ?? {};
    const w: StageWaiver = {
      key,
      kind: s.reg.kind,
      target: s.reg.target,
      stages: s.reg.stages,
      reason: s.reg.reason,
      ...(a.by ? { by: a.by } : {}),
      at: facts.at ?? a.at ?? now,
      humanPending: pendingIn(seen),
      atStart: look.start.has(key) || (s.reg.kind === 'mode' && a.intake === true),
      ...where(seen),
      state: 'pending',
      ...(a.sha ? { sha: a.sha } : {}),
    };
    out.waivers.push(w);
    if (needsApproval(w)) out.raise.push(w);
  }
  return out;
}

const where = (seen: readonly Seen[]) => ({ onMain: seen.some((s) => s.ref === 'main'), branches: [...new Set(seen.filter((s) => s.ref !== 'main').map((s) => s.ref))] });

/** Whether any copy of the waiver is marked human-pending: the build log's line, or the register's ✋ ASSUMED row. */
const pendingIn = (seen: readonly Seen[]) => seen.some((s) => logFacts(s.reg, s.log).humanPending || (s.reg.kind === 'adopt' && registerHumanPending(s.projectMd, s.reg.target)));

const unraised = (w: StageWaiver): StageWaiver => {
  const { escalation: _, ...rest } = w;
  return rest;
};

/** The card's answer as the stage gate reads it. */
export interface CardAnswer {
  status: 'open' | 'resolved';
  resolution?: { verdict: string; text: string; by: string; at: number; auto?: unknown; outcome?: string };
}

/** A waiver the Project Manager just decided on its card: approved only by Approve (✅, the option, or a reply starting yes/approve). */
export interface Decided {
  waiver: StageWaiver;
  approved: boolean;
  by: string;
  at: number;
  text: string;
}

/**
 * The pending waivers whose card was answered: Approve approves; any other answer (Reject, a reply in other words,
 * Noted) leaves the stages not done. A card the office closed by itself (auto) or as a duplicate is no decision:
 * the waiver stays pending and gets a new card.
 */
export function settle(waivers: readonly StageWaiver[], cardOf: (id: string) => CardAnswer | undefined): { waivers: StageWaiver[]; decided: Decided[] } {
  const decided: Decided[] = [];
  const out = waivers.map((w) => {
    if (w.state !== 'pending' || !w.escalation) return w;
    const e = cardOf(w.escalation);
    // The card is gone (the roster lost it): raise it again.
    if (!e) return unraised(w);
    if (e.status !== 'resolved' || !e.resolution) return w;
    const r = e.resolution;
    if (r.auto || r.outcome === 'superseded') return unraised(w);
    const approved = answerApproves(r.verdict, r.text);
    const next: StageWaiver = { ...w, state: approved ? 'approved' : 'rejected', decidedBy: r.by, decidedAt: r.at };
    decided.push({ waiver: next, approved, by: r.by, at: r.at, text: r.text });
    return next;
  });
  return { waivers: out, decided };
}
