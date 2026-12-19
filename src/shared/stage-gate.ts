// The stage gate: an agent's own waiver of toolkit stages needs the Project Manager. gate-check's `--adopt <S>
// --reason` marks every stage before S (never P) WAIVED, and `--waive <N> --reason` one stage; the toolkit itself
// prints the adoption as the remedy when its plan rule holds Build (project-bin/exec.sh). In a real build a Lead
// adopted Stage 5 at night ("TOOLKIT-ADOPTED-AT 5", human-pending), the derived stage jumped to Build and the team
// built for hours on an unsigned Stage 3. So the office reads the waivers itself (PROJECT.md's register lines, the
// build log's lines for when and whether the toolkit marked it human-pending), and one an agent added after the
// project's first version of PROJECT.md, or one marked human-pending, is an urgent card to approve or reject;
// until it is approved, the stages it waives don't count as done (gate-play.ts holdWaivers). The register's mode lines
// count too: `Build type: poc` or an `Entry mode:` that skips stages makes gate-check report them "not owed (mode)",
// so one changed after intake is a waiver like any other. Pure: the server
// (server/stage-gate/) reads git and raises the card, the tests read it here.

import { STAGE_ORDER } from './gate-play.js';

/** adopt: `Adopted at stage`; waive: `Waived stage(s)`; mode: a `Build type:` or `Entry mode:` line that makes stages not owed. */
export type WaiverKind = 'adopt' | 'waive' | 'mode';

/** A waiver line in PROJECT.md's register, as gate-check reads it. */
export interface RegisterWaiver {
  kind: WaiverKind;
  /** adopt: the stage the project joined at; waive: the stage (or stages, "1, 2") waived; mode: the line's label ("Build type"). */
  target: string;
  /** The stages it marks WAIVED (an adoption never waives P). */
  stages: string[];
  /** mode: the mode as gate-check reads it ("poc", "a-la-carte"), so rewording the line isn't a new waiver. */
  reason: string;
  /** The line as written (to find the commit that added it). */
  line: string;
}

/** A waiver line in docs/BUILD-LOG.md (gate-check's build_log_append). */
export interface LogWaiver {
  kind: WaiverKind;
  target: string;
  at?: number;
  reason?: string;
  /** "TOOLKIT-ADOPTED-AT 5 human-pending (Interview mode: auto)": the toolkit itself says a person still owes it. */
  humanPending?: boolean;
}

/** One waiver as the office tracks it (<data>/stage-gate/<project>.json). */
export interface StageWaiver {
  key: string;
  kind: WaiverKind;
  target: string;
  stages: string[];
  reason: string;
  /** Who added it (the commit's author, without "(Mx Office …)"), when known. */
  by?: string;
  /** When it was added: the build log's time, else the commit's. */
  at: number;
  humanPending: boolean;
  /** In the project's first version of PROJECT.md: the project joined the toolkit that way (no card unless human-pending). */
  atStart: boolean;
  /** On the default branch now (what main's gate-check reads), and the team branches it is on. */
  onMain: boolean;
  branches: string[];
  state: 'pending' | 'approved' | 'rejected';
  /** The card raised for it (an escalation id), and the roster role it was raised for (told the decision). */
  escalation?: string;
  role?: string;
  decidedBy?: string;
  decidedAt?: number;
  /** When it was last seen gone from main and the team's branches. */
  goneAt?: number;
  /** The commit that added it, when found. */
  sha?: string;
}

const STAGE = /^[P0-7]$/;
const up = (s: string) => s.trim().toUpperCase();
const rank = (s: string) => (STAGE_ORDER as readonly string[]).indexOf(up(s));

/** The stages an adoption at `at` waives: every stage before it except P (gate-check's stage_waiver). */
export const adoptedStages = (at: string): string[] => (rank(at) > 0 ? STAGE_ORDER.slice(1, rank(at)).slice() : []);

/** "everything before the first dash separator", "after it" (gate-check's split_head / split_reason). */
function splitDash(t: string): [string, string] {
  for (const sep of ['—', '–', ' - ']) {
    const i = t.indexOf(sep);
    if (i >= 0) return [t.slice(0, i).trim(), t.slice(i + sep.length).trim()];
  }
  return [t.trim(), ''];
}

/** The register's `label: value` lines outside HTML comments, as gate-check's reg_field reads them: [key (lower case), value, line]. */
function fields(projectMd: string): [string, string, string][] {
  const out: [string, string, string][] = [];
  let comment = false;
  for (const raw of projectMd.replace(/\r/g, '').split('\n')) {
    if (raw.includes('<!--')) comment = true;
    if (comment) {
      if (raw.includes('-->')) comment = false;
      continue;
    }
    const line = raw.replace(/^[ \t>*_-]+/, '');
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).replace(/\*\*/g, '').trim().toLowerCase();
    const value = line.slice(i + 1).replace(/\*/g, '').trim();
    if (value) out.push([key, value, raw.trim()]);
  }
  return out;
}

const POC_STAGES = ['0', '1', '2', '3', '4', '6', '7'];
const namesFull = (v: string) => /(^|[^a-z])full([^a-z]|$)/i.test(v);

/** gate-check's entry_mode_token, short: the mode an `Entry mode:` value names (project-bin/_position.sh). */
export function entryModeToken(value: string): string | undefined {
  let v = value.replace(/^[\s>*_-]*(answered|answer|a|decision|assumed)\s*(\([^)]*\))?\s*:\s*/i, '');
  v = v.split(/[(,;]/)[0].trim().replace(/^[\s>*_-]+/, '').replace(/[\s.*_-]+$/, '').toLowerCase();
  if (/change an existing app|existing[- ]app change/.test(v)) return 'existing-app-change';
  if (/^(a|à) la carte/.test(v)) return 'a-la-carte';
  const t = v.split(/[\s/]/)[0].replace(/^[*_]+/, '').replace(/[.:!*_-]+$/, '');
  if (/^requirements?(-driven)?$/.test(t)) return 'requirements-driven';
  if (/^existing(-app(-change)?)?$/.test(t)) return 'existing-app-change';
  if (/^(a|à)-la-carte$|^alacarte$|^ala-carte$/.test(t)) return 'a-la-carte';
  if (t === 'poc') return 'poc';
  return undefined;
}

/**
 * The stages the register's mode lines make "not owed (mode: …)" in gate-check's stage_waiver: `Build type: poc` (and
 * `Entry mode: poc` unless the Build type names full) 0–4, 6 and 7; requirements-driven and existing-app 7; a-la-carte
 * 0–7. Agents edit these lines like any other, so a change to one mid-project is a waiver like `--waive`.
 */
function modeWaivers(build: [string, string] | undefined, entry: [string, string] | undefined): RegisterWaiver[] {
  const out: RegisterWaiver[] = [];
  const bt = build?.[0] ?? '';
  const btPoc = /^poc([^a-z]|$)/i.test(bt) && !namesFull(bt);
  if (build && btPoc) out.push({ kind: 'mode', target: 'Build type', stages: POC_STAGES, reason: 'poc', line: build[1] });
  const tok = entry ? entryModeToken(entry[0]) : undefined;
  if (entry && tok) {
    const stages = tok === 'poc' ? (namesFull(bt) ? [] : POC_STAGES) : tok === 'a-la-carte' ? ['0', '1', '2', '3', '4', '5', '6', '7'] : ['7'];
    if (stages.length) out.push({ kind: 'mode', target: 'Entry mode', stages, reason: tok, line: entry[1] });
  }
  return out;
}

/**
 * The stage waivers in PROJECT.md's register: `Adopted at stage: 5 — why`, `Waived stage 4: why`, `Waived stages: 1, 2 — why`,
 * and the mode lines that make stages not owed (`Build type: poc`, `Entry mode: requirements-driven` …, the first of each).
 */
export function registerWaivers(projectMd: string | undefined): RegisterWaiver[] {
  const out: RegisterWaiver[] = [];
  let build: [string, string] | undefined;
  let entry: [string, string] | undefined;
  for (const [key, value, line] of fields(projectMd ?? '')) {
    if (key === 'build type') {
      build ??= [value, line];
      continue;
    }
    if (key === 'entry mode') {
      entry ??= [value, line];
      continue;
    }
    if (key === 'adopted at stage') {
      if (out.some((w) => w.kind === 'adopt')) continue;
      const at = up(value.split(/\s+/)[0].replace(/[.,;]/g, ''));
      if (!STAGE.test(at)) continue;
      const reason = value.slice(value.split(/\s+/)[0].length).trim().replace(/^[—–:-]\s*/, '');
      out.push({ kind: 'adopt', target: at, stages: adoptedStages(at), reason, line });
      continue;
    }
    const one = /^waived stage\s+([p0-7])$/.exec(key);
    if (one) {
      out.push({ kind: 'waive', target: up(one[1]), stages: [up(one[1])], reason: value, line });
      continue;
    }
    if (key === 'waived stages') {
      const [head, reason] = splitDash(value);
      const stages = [...new Set(head.split(/[\s,;]+/).map(up).filter((s) => STAGE.test(s)))];
      if (stages.length) out.push({ kind: 'waive', target: stages.join(', '), stages, reason, line });
    }
  }
  return [...out, ...modeWaivers(build, entry)];
}

/** gate-check's own waiver lines in the build log: TOOLKIT-ADOPTED-AT and STAGE-WAIVED (the obligation, artifact, source and marketplace ones change no stage). */
export function logWaivers(buildLog: string | undefined): LogWaiver[] {
  const out: LogWaiver[] = [];
  for (const m of (buildLog ?? '').replace(/\r/g, '').matchAll(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)?\s*(TOOLKIT-ADOPTED-AT|STAGE-WAIVED)\s+([Pp0-7])\b(.*)$/gm)) {
    const at = m[1] ? Date.parse(m[1]) : NaN;
    const rest = m[4].trim();
    const reason = /^reason:\s*(.*)$/i.exec(rest)?.[1].trim();
    out.push({ kind: m[2] === 'STAGE-WAIVED' ? 'waive' : 'adopt', target: up(m[3]), ...(Number.isFinite(at) ? { at } : {}), ...(reason ? { reason } : {}), ...(/^human-pending\b/i.test(rest) ? { humanPending: true } : {}) });
  }
  return out;
}

/** Whether the register's Decisions mark an adoption at `target` human-pending (the ✋ ASSUMED row `--adopt` writes under Interview mode: auto). */
export function registerHumanPending(projectMd: string | undefined, target: string): boolean {
  const re = new RegExp(`^\\|[^|]*\\|\\s*Adopted at stage ${target.replace(/[^\w]/g, '')}\\b[^\\n]*human-pending`, 'im');
  return re.test((projectMd ?? '').replace(/\r/g, ''));
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

/** A waiver's identity: the same kind, stage and reason is the same waiver, wherever it is seen. */
export const waiverKey = (w: Pick<RegisterWaiver, 'kind' | 'target' | 'reason'>) => `${w.kind}:${w.target.replace(/\s+/g, '')}:${hash(w.reason.replace(/\s+/g, ' ').trim())}`;

/** What the build log says about a register waiver: when it was written, and whether the toolkit marked it human-pending. */
export function logFacts(w: Pick<RegisterWaiver, 'kind' | 'target' | 'reason'>, log: readonly LogWaiver[]): { at?: number; humanPending: boolean } {
  const same = log.filter((l) => l.kind === w.kind && l.target === w.target.split(',')[0].trim());
  const written = [...same].reverse().find((l) => l.reason !== undefined && l.reason.replace(/\s+/g, ' ').trim() === w.reason.replace(/\s+/g, ' ').trim()) ?? [...same].reverse().find((l) => l.reason !== undefined);
  const pending = same.some((l) => l.humanPending && (written?.at === undefined || l.at === undefined || l.at >= written.at));
  return { ...(written?.at !== undefined ? { at: written.at } : {}), humanPending: pending };
}

/** Whether a waiver needs the Project Manager: added after the project began, or marked human-pending by the toolkit. */
export const needsApproval = (w: Pick<StageWaiver, 'atStart' | 'humanPending'>) => !w.atStart || w.humanPending;

/**
 * The stages whose WAIVED doesn't count as done now: those of every waiver on the default branch that needs the
 * Project Manager and that they haven't approved (gate-play.ts holdWaivers turns them back to what gate-check found under the waiver).
 */
export function heldStages(waivers: readonly StageWaiver[], kind: 'line' | 'mode' = 'line'): string[] {
  const held = new Set<string>();
  for (const w of waivers) if ((w.kind === 'mode') === (kind === 'mode') && w.onMain && w.goneAt === undefined && needsApproval(w) && w.state !== 'approved') for (const s of w.stages) held.add(s);
  return STAGE_ORDER.filter((s) => held.has(s));
}

/** The stages whose "not owed (mode: …)" WAIVED doesn't count as done: a mode line changed mid-project, not approved yet. */
export const heldModeStages = (waivers: readonly StageWaiver[]): string[] => heldStages(waivers, 'mode');

/**
 * The stages an adoption or waiver line approved by the Project Manager (or there from the project's start) covers: the
 * Build hold then takes the ✋ ASSUMED row `--adopt` wrote for them as approved too. A mode line says nothing about such a row.
 */
export function approvedStages(waivers: readonly StageWaiver[]): string[] {
  const ok = new Set<string>();
  for (const w of waivers) if (w.kind !== 'mode' && w.onMain && w.goneAt === undefined && (w.state === 'approved' || !needsApproval(w))) for (const s of w.stages) ok.add(s);
  return STAGE_ORDER.filter((s) => ok.has(s));
}

/** "Stages 0–4", "Stage 3", "Stages 1, 3 and 4". */
export function stagesText(stages: readonly string[]): string {
  if (!stages.length) return 'no stage';
  if (stages.length === 1) return `Stage ${stages[0]}`;
  const r = stages.map(rank);
  if (r.every((x, i) => i === 0 || x === r[i - 1] + 1)) return `Stages ${stages[0]}–${stages[stages.length - 1]}`;
  return `Stages ${stages.slice(0, -1).join(', ')} and ${stages[stages.length - 1]}`;
}

/** The card's two answers: Approve keeps the waiver; anything else leaves the stages not done. */
export const APPROVE_OPTION = 'Approve: the waiver stands, the stages count as done';
export const REJECT_OPTION = 'Reject: take the waiver out and finish the stages first';

/** How a waiver was made, in a few words: "adopted at Stage 5", "Waived stage 4", "Build type: poc". */
export const waiverHow = (w: Pick<StageWaiver, 'kind' | 'target' | 'reason'>): string => (w.kind === 'adopt' ? `adopted at Stage ${w.target}` : w.kind === 'mode' ? `${w.target}: ${w.reason}` : `Waived stage ${w.target}`);

/** The card for a waiver: who waived what, the reason, and what the answer does. */
export function waiverCard(w: Pick<StageWaiver, 'kind' | 'target' | 'stages' | 'reason' | 'by' | 'humanPending' | 'onMain' | 'branches' | 'at' | 'sha'>, branch = 'main'): { title: string; details: string; options: string[]; recommendation: string } {
  const who = w.by || 'An agent';
  const what = stagesText(w.stages);
  const how =
    w.kind === 'adopt'
      ? `\`gate-check --adopt ${w.target} --reason …\` (PROJECT.md: \`Adopted at stage: ${w.target}\`)`
      : w.kind === 'mode'
        ? `a change to PROJECT.md's \`${w.target}:\` line, now \`${w.target}: ${w.reason}\` (gate-check then reports them “not owed (mode: …)” while they are empty)`
        : `\`gate-check --waive ${w.target.replace(/\s+/g, '')} --reason …\` (PROJECT.md: \`Waived stage …\`)`;
  const where = [w.onMain ? `on ${branch}` : '', ...w.branches.map((b) => `on the branch ${b}`)].filter(Boolean).join(', ');
  const undo = w.kind === 'mode' ? `put the \`${w.target}:\` line back` : 'take the waiver line out of PROJECT.md';
  return {
    title: `${who} waived ${what}: approve / reject`,
    details: [
      `${who} marked ${what} WAIVED with ${how}${where ? `, ${where}` : ''}${w.sha ? ` (commit ${w.sha.slice(0, 7)})` : ''}, at ${new Date(w.at).toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
      w.kind === 'mode' ? 'A mode line carries no reason: ask in your reply if it isn’t clear why the project’s shape changed.' : `Reason given: ${w.reason || '(none)'}`,
      ...(w.humanPending ? ['The toolkit marked this human-pending itself: it skips the design or build plan stage under Interview mode: auto, and Stage 6 fails until a person confirms it.'] : []),
      `Until you approve, the office doesn't count ${what} as done: the stage it shows is what gate-check found under the waiver, and the setup panel stays up. Approve only if the work those stages stand for was done elsewhere or truly isn't needed. Reject, and ${who} is asked to ${undo} and finish the stages.`,
    ].join('\n\n'),
    options: [APPROVE_OPTION, REJECT_OPTION],
    recommendation: REJECT_OPTION,
  };
}

/**
 * Whether the Project Manager's answer to the card approves the waiver: ✅ Approve, the Approve option, or a reply that
 * starts with yes/approve. Words that say Reject win over the button: the PM panel's options only fill the reply box, so
 * picking ⭐ Reject and pressing ✅ Approve approves the recommendation, which is to reject.
 */
export function answerApproves(verdict: string, text: string | undefined): boolean {
  const t = (text ?? '').trim().replace(/^go with:\s*/i, '');
  if (verdict === 'approve') return !/^(reject|no\b|don'?t|do not|not approved?\b)/i.test(t);
  if (verdict !== 'reply') return false;
  return /^(approve[ds]?|yes|ok(ay)?)\b/i.test(t);
}

/** What the agent is told once the Project Manager decided (with the escalation's own answer). */
export function decisionText(w: Pick<StageWaiver, 'kind' | 'target' | 'stages' | 'reason'>, approved: boolean, by: string): string {
  const what = stagesText(w.stages);
  if (approved) return `The Project Manager (${by}) approved your waiver of ${what} (${waiverHow(w)}): the office counts ${what} as done. Record it in PROJECT.md's Decisions, citing the escalation.`;
  const undo =
    w.kind === 'mode'
      ? `put PROJECT.md's \`${w.target}:\` line back to what it was`
      : w.kind === 'adopt'
        ? `take the \`Adopted at stage: ${w.target}\` line out of PROJECT.md, and the ✋ ASSUMED Decisions row(s) \`--adopt\` wrote with it (stamped consentBy: auto-mode, for the stages before ${w.target}), which the office doesn't count as a sign-off either,`
        : 'take the waiver line out of PROJECT.md';
  return `The Project Manager (${by}) did not approve your waiver of ${what}: ${undo} in your next docs pull request and finish ${what} before Build. The office doesn't count ${what} as done meanwhile.`;
}
