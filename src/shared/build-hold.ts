// The Build hold, pure (server/build-hold/, bin/build-guard.js). The Project Manager's rule: hold Build until the build
// plan and the architecture are clear. In a real build a Lead adopted Stage 5 at night to get past the toolkit's own plan
// rule, and Build ran for hours on an unsigned Stage 3. So while Stage 3 (Architecture & Design) or Stage 4 (Build Plan)
// hasn't passed (or been waived at the project's start, by the entry mode, or by an agent with the Project Manager's
// approval: gate-play.ts holdWaivers has turned an unapproved one back already), every agent's model writes (mxcli exec,
// the toolkit's exec.sh …) and the Lead Developer's Build dispatches to its subagents are held, with one card that says
// what is missing and lets the Project Manager allow Build for a few hours. Planning and architecture work never is.
//
// Also here: when the office can't tell the stage at all (gate-check can't run, the budget books spend to no stage),
// which a real night spent seven hours in without a word. Both read the setup view the server worked out.

import { signedOff, waiverRow, type SignoffRequest } from './gate-play.js';
import { STAGE_TITLES, type StageCheck } from './stage-derive.js';

/** The stages Build waits for: Stage 3 (Architecture & Design) and Stage 4 (Build Plan). */
export const HOLD_STAGES = ['3', '4'] as const;

/** The floor's marker, in its .agent-office folder, while Build is held: bin/build-guard.js reads it. */
export const BUILD_HOLD_MARKER = 'build-hold.json';

/** What the Build hold reads of the setup view (shared/wizard.ts SetupView). */
export interface HoldView {
  toolkit?: boolean;
  entry?: string;
  verdicts?: readonly { id: string; title?: string; status: string; detail?: string }[];
  decisions?: readonly { stage: string; decision: string; status: string }[];
  signoffs?: readonly SignoffRequest[];
  /** The stages a waiver the Project Manager approved covers (server/stage-gate/ held.ts approvedFor). */
  approved?: readonly string[];
  stage?: { check: StageCheck };
}

/** A stage Build waits for, and what it is now. */
export interface MissingStage {
  id: string;
  title: string;
  /** gate-check's verdict (PENDING, FAIL, MANUAL), or UNKNOWN when gate-check has no verdicts. */
  status: string;
  detail?: string;
}

/** The Project Manager's "allow Build for N hours". */
export interface HoldAllow {
  hours: number;
  until: number;
  by: string;
  at: number;
}

/** What the floor's marker holds (written by the office, read by bin/build-guard.js). */
export interface HoldMarker {
  floor: string;
  since: number;
  missing: MissingStage[];
  /** What a held agent is told, as it is. */
  reason: string;
}

const norm = (id: string) => id.trim().toUpperCase().replace(/^STAGE\s*/, '');
const stageRow = (id: string) => /^[0-7]$/.test(norm(id));

/** Whether gate-check has given any stage verdicts (Stages 0–7) for the project, an older commit's included. */
export const hasStageVerdicts = (v: Pick<HoldView, 'verdicts'>): boolean => (v.verdicts ?? []).some((x) => stageRow(x.id));

/** A project that runs the toolkit's stage pipeline: a decision register, and not an assurance review. */
export const pipeline = (v: Pick<HoldView, 'toolkit' | 'entry'>): boolean => !!v.toolkit && !/assurance/i.test(v.entry ?? '');

/** gate-check's PASS note for a ✋ stage passed on an auto-mode row (check_stage_3 / check_stage_4 under Interview mode: auto). */
const AUTO_ASSUMED = /\bASSUMED by auto-mode\b/i;

/**
 * Whether a PASS rests only on a Decisions row ASSUMED by auto-mode: gate-check's note says so, or (the dashboard reader
 * clips long notes) the register has an ASSUMED row for the stage and no CONFIRMED one. Agents can write that row, and
 * `--adopt` writes one itself, so it never clears Build on its own.
 */
function autoAssumed(v: { detail?: string }, decisions: HoldView['decisions'], id: string): boolean {
  if (AUTO_ASSUMED.test(v.detail ?? '')) return true;
  const rows = (decisions ?? []).filter((r) => norm(r.stage) === id);
  return rows.some((r) => /^assumed\b/i.test(r.status.trim())) && !rows.some((r) => /^confirmed\b/i.test(r.status.trim()) && !waiverRow(r));
}

/**
 * The stages Build still waits for (empty: Build may go; undefined: not a pipeline project, nothing is held). A stage is
 * clear when gate-check says WAIVED (an agent's waiver the Project Manager hasn't approved reads as what was found under
 * it already), PASS on a CONFIRMED decision (a PASS on an auto-mode ASSUMED row only when the Project Manager approved
 * the waiver that wrote it), when the Project Manager signed it off in the office, or when the register has its sign-off
 * row and gate-check hasn't looked again yet (PENDING or MANUAL: a FAIL is something gate-check examined and found wrong,
 * which no register line clears). A stage the dashboard doesn't list (a mode that never runs it) doesn't hold Build; no
 * verdicts at all hold it, as UNKNOWN.
 */
export function buildMissing(view: HoldView): MissingStage[] | undefined {
  if (!pipeline(view)) return undefined;
  const verdicts = (view.verdicts ?? []).filter((v) => stageRow(v.id));
  return HOLD_STAGES.flatMap((id): MissingStage[] => {
    const title = STAGE_TITLES[id];
    if (!verdicts.length) return [{ id, title, status: 'UNKNOWN', detail: 'gate-check has no stage verdicts for the project yet' }];
    const v = verdicts.find((x) => norm(x.id) === id);
    if (!v) return [];
    const status = v.status.toUpperCase();
    if (status === 'WAIVED' || view.signoffs?.some((s) => norm(s.stage) === id)) return [];
    if (status === 'PASS') {
      if (!autoAssumed(v, view.decisions, id) || view.approved?.some((s) => norm(s) === id)) return [];
      return [{ id, title: v.title || title, status: 'ASSUMED', detail: 'gate-check passes it on a Decisions row ASSUMED by auto-mode, which no person has confirmed' }];
    }
    if ((status === 'PENDING' || status === 'MANUAL') && signedOff(view.decisions, id)) return [];
    return [{ id, title: v.title || title, status, ...(v.detail ? { detail: v.detail.replace(/\s+/g, ' ').slice(0, 200) } : {}) }];
  });
}

/** Whether Build is held now: a stage missing, and no allowance from the Project Manager running. */
export const holdNow = (missing: readonly MissingStage[] | undefined, allow: HoldAllow | undefined, now: number): boolean => !!missing?.length && !(allow && allow.until > now);

/** "Stage 3 (Architecture & Design) is PENDING and Stage 4 (Build Plan) is FAIL"; with no verdicts, says gate-check has none. */
export function missingText(missing: readonly MissingStage[]): string {
  if (missing.every((m) => m.status === 'UNKNOWN')) return `the office can't see ${missing.map((m) => `Stage ${m.id} (${m.title})`).join(' and ')}: gate-check has no stage verdicts for the project`;
  const parts = missing.map((m) => `Stage ${m.id} (${m.title}) is ${m.status === 'MANUAL' ? 'not signed off' : m.status === 'ASSUMED' ? 'only ASSUMED by auto-mode, not confirmed by a person' : m.status}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
}

/** What a held agent is told (the guard's denial): what is missing, what still works, and who can allow Build. */
export function holdReason(missing: readonly MissingStage[]): string {
  return [
    `Build is held: ${missingText(missing)}.`,
    'The office lets model writes (mxcli exec, the toolkit’s exec.sh …) and Build dispatches through once Stage 3 (Architecture & Design) and Stage 4 (Build Plan) have passed, or the Project Manager approves a waiver of them.',
    'Work on the architecture and the build plan meanwhile: architecture/ files, build-plan.md, module briefs, mxcli check and every read still work.',
    'The Project Manager has a card to allow Build for a few hours. Don’t adopt or waive the stages to get past this (gate-check --adopt / --waive); if Build is truly needed now, escalate.',
  ].join(' ');
}

export const DEFAULT_ALLOW_HOURS = 4;
export const MAX_ALLOW_HOURS = 72;
export const ALLOW_OPTIONS = ['Allow Build for 4 hours', 'Allow Build for 24 hours'] as const;
export const KEEP_OPTION = 'Keep holding: the architecture and the build plan first';

/** The card for a held Build: what is missing, who was held doing what, and the Project Manager's choices. */
export function holdCard(missing: readonly MissingStage[], who: string, why: string): { title: string; details: string; options: string[]; recommendation: string } {
  const short = missing.map((m) => `Stage ${m.id}`).join(' and ');
  return {
    title: `Build held: ${short} not clear yet`,
    details: [
      `${who} tried ${why}, and the office held it: ${missingText(missing)}.`,
      ...missing.filter((m) => m.detail).map((m) => `Stage ${m.id} (${m.title}): ${m.detail}`),
      'You asked for Build to wait until the build plan and the architecture are clear. Until then the office holds every model write (mxcli exec, the toolkit’s exec.sh) and Build dispatches to the developer subagents. Architecture and build plan work goes on.',
      `Allow Build for N hours (reply “Allow Build for 8 hours”, say) and the office lets Build through until then, audited; it holds again afterwards while the stages still aren’t clear. Keep holding, and ${who} is told to finish the architecture and the build plan first.`,
    ].join('\n\n'),
    options: [...ALLOW_OPTIONS, KEEP_OPTION],
    recommendation: KEEP_OPTION,
  };
}

/**
 * The hours the Project Manager's answer allows Build for, or undefined (keep holding): "Allow Build for 8 hours", "allow
 * 2 days", an option, or ✅ Approve / a reply starting yes / allow with no number (DEFAULT_ALLOW_HOURS). At most MAX_ALLOW_HOURS.
 * When the words say keep holding, they win over the button: picking ⭐ Keep holding and pressing ✅ Approve approves
 * the recommendation (the PM panel's options only fill the reply box), so Build stays held.
 */
export function allowHours(verdict: string, text: string | undefined): number | undefined {
  if (verdict === 'reject' || verdict === 'dismiss') return undefined;
  const t = (text ?? '').trim().replace(/^go with:\s*/i, '');
  if (/^(keep|no\b|don'?t|do not|reject|hold)/i.test(t)) return undefined;
  const m = /\ballow\b[^\d\n]{0,40}?(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?|d|days?)?\b/i.exec(t);
  let hours: number | undefined;
  if (m) hours = Number(m[1].replace(',', '.')) * (/^d/i.test(m[2] ?? '') ? 24 : 1);
  else if (verdict === 'approve' || /^(allow|yes|ok(ay)?|approve[ds]?|go ahead)\b/i.test(t)) hours = DEFAULT_ALLOW_HOURS;
  if (hours === undefined || !Number.isFinite(hours) || hours <= 0) return undefined;
  return Math.min(MAX_ALLOW_HOURS, Math.max(0.25, hours));
}

/** What the agents held are told once Build may go again. */
export function clearText(why: 'clear' | 'allowed', allow?: HoldAllow): string {
  if (why === 'allowed' && allow) return `The Project Manager (${allow.by}) allowed Build for ${allow.hours} hour${allow.hours === 1 ? '' : 's'}, until ${new Date(allow.until).toISOString().slice(0, 16).replace('T', ' ')} UTC: model writes and Build dispatches go through. Keep finishing the architecture and the build plan; the office holds Build again afterwards while they aren’t clear.`;
  return 'Build is no longer held: Stage 3 (Architecture & Design) and Stage 4 (Build Plan) are clear. Model writes and Build dispatches go through again.';
}

/** How long the office can't tell the stage before it raises a card. */
export const STAGE_UNKNOWN_MS = 20 * 60_000;

/** The first line of an error, short. */
const firstLine = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.slice(0, 160) ?? s.slice(0, 160);

/**
 * Why the office can't tell a pipeline project's stage, or undefined when it can: gate-check gave no verdicts at all,
 * its latest try failed with only an older commit's verdicts (or none) to show, or the budget (`budget`: its stage for the
 * project) still books spend to no stage. `gate` says whether gate-check is the cause (the card's title names it).
 */
export function stageUnknown(view: HoldView, budget?: string): { why: string; gate: boolean } | undefined {
  if (!pipeline(view)) return undefined;
  const c = view.stage?.check;
  const rows = (view.verdicts ?? []).some((v) => stageRow(v.id));
  const err = c?.error ? firstLine(c.error) : undefined;
  if (c?.source === 'office') {
    if (c.stale && err) return { why: err, gate: true };
  } else if (!rows || err) return { why: err ?? 'it has given no stage verdicts yet', gate: true };
  if (budget === '—') return { why: 'the budget still finds no stage for the project', gate: false };
  return undefined;
}

export const RECHECK_OPTION = 'Checked the machine: run gate-check again';
export const LATER_OPTION = 'Leave it for now (ask again in 4 hours)';

/** What is true meanwhile, for the stage-unknown card: Build held or not, verdicts to show, spend booked to no stage. */
export interface UnknownFacts {
  /** The Build hold is on now (holdNow). */
  held: boolean;
  /** The office still has stage verdicts (an older commit's) for the strip and the Build hold. */
  verdicts: boolean;
  /** The budget books spend to no stage ('—'). */
  budgetUnknown: boolean;
}

/** "Meanwhile …": only what is actually so (a stale PASS keeps Build going, older verdicts keep a stage on the strip). */
function meanwhile(f: UnknownFacts): string {
  const strip = f.verdicts ? 'Meanwhile the stage strip shows the stage from the last verdicts gate-check gave, which may be out of date.' : 'Meanwhile the stage strip shows no stage.';
  const budget = f.budgetUnknown ? 'The budget books spend to “Setup / stage unknown”.' : '';
  const build = f.held
    ? 'Build is held (the office can’t see the architecture and the build plan clear).'
    : 'Build is not held: the last verdicts the office has say the architecture and the build plan are clear, so the agents keep building on them.';
  return [strip, budget, build].filter(Boolean).join(' ');
}

/** The card for a stage the office can't tell: why, what it costs, and where to look. */
export function unknownCard(u: { why: string; gate: boolean }, since: number, facts: UnknownFacts, machine?: string): { title: string; details: string; options: string[]; recommendation: string } {
  return {
    title: u.gate ? `Stage unknown: gate-check can't run (${u.why})` : 'Stage unknown: spend is booked to Setup / stage unknown',
    details: [
      `Since ${new Date(since).toISOString().slice(0, 16).replace('T', ' ')} UTC the office can't tell which stage the project is in: ${u.gate ? `gate-check can't run (${u.why})` : u.why}.`,
      meanwhile(facts),
      'Usually it is the machine: bash, Java, Python 3 or the toolkit missing or broken on this computer. The machine check on the project’s board (🧰 Project setup › 🩺 Machine check, 🔄 Re-check, shown there while the stage is unknown even after the setup is done) says which, with 🔧 Fix where first-run setup has one; answering “run gate-check again” runs it too.',
      ...(machine ? [machine] : []),
    ].join('\n\n'),
    options: [RECHECK_OPTION, LATER_OPTION],
    recommendation: RECHECK_OPTION,
  };
}

/** Whether the answer to the stage-unknown card puts it off (Leave it for now). */
export const answerLater = (verdict: string, text: string | undefined): boolean => verdict === 'dismiss' || /^(go with:\s*)?leave\b/i.test((text ?? '').trim());
