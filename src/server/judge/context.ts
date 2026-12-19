// What Jeff's second look reads (judgement.ts): the end of the agent's message, and the floor around it. The
// first look (Jev, or Haiku) only says whether a turn ends waiting on the Project Manager; before he acts on
// that, the judgement model gets the context that decides it: the escalations still open and those answered in
// the last six hours (title and answer), the floor's autonomy level with what the team decides there and what
// stays the Project Manager's (the veto rules: roster/autonomy.ts, roster/hands-on.ts), the plan deadline when
// the office knows one, and the agent's own last answered card. Everything is redacted and clipped here, like
// all he reads; each escalation is numbered (open-1, answered-1) so his answer can name one. Pure.

import { AUTONOMY, TEAM_DECIDES, type AutonomyLevel } from '../../shared/roster/autonomy.js';
import { personActions, teamActions } from '../../shared/roster/hands-on.js';
import { ROLE_BY_ID, type RoleId } from '../../shared/roster/roles.js';
import type { Escalation } from '../../shared/roster/escalation.js';
import { clipState, redact } from './pure.js';

/** Answered this recently, an escalation still counts as "already asked". */
export const ANSWERED_WINDOW_MS = 6 * 3_600_000;
/** The most of each list he reads: the newest. */
export const OPEN_MAX = 12;
export const ANSWERED_MAX = 12;
/** How much of the agent's message (its end) and of each answer he reads. */
export const MESSAGE_MAX = 5000;
const TITLE_MAX = 160;
const ANSWER_MAX = 240;

/** What the Project Manager keeps at every level, whatever the table says (shared/auto-decide.ts PM_OWNS, in words). */
export const PM_KEEPS_WORDS = "the client, money or the budget, credentials or secrets, security, data loss, a sign-off or consent, and the Project Manager's own instructions or deadline";

export interface ContextInput {
  agent: { name: string; role?: RoleId };
  /** The end of its last message, as the first look read it. */
  text: string;
  level: AutonomyLevel;
  /** Every escalation on the floor; the open ones and those answered in the window are picked here. */
  escalations: readonly Escalation[];
  /** The agent's worker id: its own last answered card is shown. */
  workerId: string;
  /** The plan's deadline in words ("Friday 18:00 UTC"), when the office knows one. */
  deadline?: string;
  now: number;
}

export interface JudgementContext {
  /** What the judgement model reads. */
  text: string;
  /** Each numbered escalation's id: open-1 → its id. */
  refs: Record<string, string>;
}

const line = (s: string, max: number) => {
  const t = redact(s.replace(/\s+/g, ' ').trim());
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const ago = (ms: number) => (ms < 90_000 ? 'just now' : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min ago` : `${Math.round(ms / 3_600_000)} h ago`);

const roleWords = (role: RoleId | undefined) => (role ? ROLE_BY_ID.get(role)?.title ?? role : undefined);

/** An answered escalation's answer in a few words: its verdict and what was said. */
function answerOf(e: Escalation): string {
  const r = e.resolution;
  if (!r) return '';
  const said = r.text?.trim() ? `: ${line(r.text, ANSWER_MAX)}` : '';
  return `${r.outcome ?? r.verdict}${said}`;
}

/** The open escalations and those answered within the window, newest last; also the agent's last answered card. */
export function pickEscalations(escalations: readonly Escalation[], workerId: string, now: number): { open: Escalation[]; answered: Escalation[]; last?: Escalation } {
  const open = escalations.filter((e) => e.status === 'open').slice(-OPEN_MAX);
  const answered = escalations.filter((e) => e.status === 'resolved' && now - (e.resolution?.at ?? e.at) < ANSWERED_WINDOW_MS).sort((a, b) => (a.resolution?.at ?? a.at) - (b.resolution?.at ?? b.at)).slice(-ANSWERED_MAX);
  const mine = escalations.filter((e) => e.status === 'resolved' && (e.workerId === workerId || !!e.also?.some((a) => a.workerId === workerId)));
  const last = mine.sort((a, b) => (a.resolution?.at ?? a.at) - (b.resolution?.at ?? b.at))[mine.length - 1];
  return { open, answered, ...(last ? { last } : {}) };
}

/** The floor's rules at `level` in a few lines: what the team decides, the hands-on actions it may take, and what stays the Project Manager's. */
export function rulesLines(level: AutonomyLevel): string[] {
  const decides = TEAM_DECIDES[level].map((t) => (t === 'none' ? 'an escalation with no trigger' : t === 'needs-human' ? 'a hands-on action the team may take' : t));
  const team = teamActions(level).map((a) => a.label);
  const person = personActions(level).map((a) => a.label);
  return [
    `Autonomy level: ${level} (${AUTONOMY[level].name}).`,
    decides.length ? `The team decides itself at this level (the Project Manager sees it and may veto within a window): ${decides.join(', ')}. A question at level 4 goes first to whoever covers Management or the Lead of the team it is about.` : 'At this level the team decides nothing itself: every ask goes to the Project Manager.',
    team.length ? `Hands-on actions the team may take itself at this level: ${team.join('; ')}.` : 'The team takes no hands-on action itself at this level.',
    `Only the Project Manager, at any level: ${PM_KEEPS_WORDS}; and these hands-on actions: ${person.join('; ')}.`,
  ];
}

/** What the second look reads, and the numbered escalations' ids. */
export function judgementContext(i: ContextInput): JudgementContext {
  const { open, answered, last } = pickEscalations(i.escalations, i.workerId, i.now);
  const refs: Record<string, string> = {};
  const openLines = open.map((e, n) => {
    refs[`open-${n + 1}`] = e.id;
    const tags = [e.trigger, e.fyi ? 'FYI' : undefined, e.teamDecides ? 'team decides' : undefined].filter(Boolean).join(', ');
    return `open-${n + 1}: ${line(e.title, TITLE_MAX)} (raised by ${e.by}${tags ? `, ${tags}` : ''}, ${ago(i.now - e.at)})`;
  });
  const answeredLines = answered.map((e, n) => {
    refs[`answered-${n + 1}`] = e.id;
    return `answered-${n + 1}: ${line(e.title, TITLE_MAX)} (raised by ${e.by}, answered ${ago(i.now - (e.resolution?.at ?? e.at))}) → ${answerOf(e)}`;
  });
  const role = roleWords(i.agent.role);
  const text = [
    'THE FLOOR',
    ...rulesLines(i.level),
    `Plan deadline: ${i.deadline?.trim() ? line(i.deadline, 120) : 'none recorded'}.`,
    '',
    'THE AGENT',
    `${i.agent.name}${role ? ` (${role})` : ''}.`,
    last ? `Its last answered card: ${line(last.title, TITLE_MAX)} → ${answerOf(last)} (${ago(i.now - (last.resolution?.at ?? last.at))}).` : 'Its last answered card: none.',
    '',
    'ESCALATIONS OPEN NOW (newest last)',
    ...(openLines.length ? openLines : ['none']),
    '',
    'ESCALATIONS ANSWERED IN THE LAST 6 HOURS (newest last)',
    ...(answeredLines.length ? answeredLines : ['none']),
    '',
    "THE END OF THE AGENT'S LAST MESSAGE",
    '"""',
    clipState(i.text, MESSAGE_MAX, 'tail').replace(/"""/g, '"'),
    '"""',
  ].join('\n');
  return { text, refs };
}
