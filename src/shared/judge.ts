// Jeff, the office's quick judge (server/judge/): typed questions about a piece of text, answered by
// Jev (TypeSafe AI's "System One" model) or, when Jev is unavailable, by Claude Haiku. Before he acts on
// "it's waiting on you", a second look on the judgement model (Sonnet at high effort unless the project
// chose another) reads it with the floor's context (server/judge/judgement.ts). What the server logs of
// each judgement, and what GET /api/judge sends the Analysis tab. Pure: the browser imports it too.

import { isAgentEffort, type AgentEffort } from './providers.js';

/** Off: never asked. Shadow: asked and logged next to the office's own rule, never acted on. On: acts. */
export type JeffMode = 'off' | 'shadow' | 'on';
export const JEFF_MODES: readonly JeffMode[] = ['off', 'shadow', 'on'];
export const isJeffMode = (v: unknown): v is JeffMode => typeof v === 'string' && (JEFF_MODES as readonly string[]).includes(v);

export interface JeffSettings {
  /** Is an agent that just ended its turn waiting on the Project Manager? */
  waiting: JeffMode;
  /** Which team does a new issue belong to? */
  triage: JeffMode;
  /** Which escalation should the Project Manager resolve first? Advisory (a sort order), so no shadow. */
  priority: JeffPriorityMode;
  /** With waiting On, what it takes for him to raise an escalation the office's rule missed. */
  waitingPolicy: JeffWaitingPolicy;
  /**
   * Waiting on you, for whoever covers Management (the Coordinator, the Chief Analyst on a Startup team, the
   * Solo Lead): On by default, so an ask in its chat becomes an escalation "from the chat" (roster/jeff.ts).
   * Missing (a roster saved before it): On.
   */
  waitingLead?: JeffMode;
  /**
   * The judgement model: the second look, with the floor's context, before he raises or routes an ask the
   * cheap first look (Jev, or Haiku) found. Sonnet unless the project chose another; a roster saved before
   * it existed gets Sonnet too.
   */
  model: JeffModel;
  /** How hard the judgement model thinks (Claude Code's `--effort`): high unless the project chose another. Not for Haiku. */
  effort: AgentEffort;
}
/** The models his second look may run on (the `claude` CLI's aliases). */
export type JeffModel = 'haiku' | 'sonnet' | 'opus';
export const JEFF_MODELS: readonly JeffModel[] = ['haiku', 'sonnet', 'opus'];
export const isJeffModel = (v: unknown): v is JeffModel => v === 'haiku' || v === 'sonnet' || v === 'opus';
export const JEFF_MODEL_NAME: Record<JeffModel, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' };
/** Jeff's priority sort is on or off: it only orders lists, so there's nothing to watch first. */
export type JeffPriorityMode = 'off' | 'on';
export const isJeffPriorityMode = (v: unknown): v is JeffPriorityMode => v === 'off' || v === 'on';
/**
 * agree: he says it's waiting and the end of its message really asks you something (a question, a
 * request or approval, an AWAITING-PM line); his say-so alone is logged as a disagreement, not raised.
 * model: his say-so is enough (how he started out: progress reports got escalated too).
 */
export type JeffWaitingPolicy = 'agree' | 'model';
export const JEFF_WAITING_POLICIES: readonly JeffWaitingPolicy[] = ['agree', 'model'];
export const isJeffWaitingPolicy = (v: unknown): v is JeffWaitingPolicy => v === 'agree' || v === 'model';
export const DEFAULT_JEFF: JeffSettings = { waiting: 'shadow', triage: 'shadow', priority: 'on', waitingPolicy: 'agree', waitingLead: 'on', model: 'sonnet', effort: 'high' };

/** Jeff's settings from what was saved or sent: a missing or bad field is what it was (`base`), else the default. */
export function cleanJeff(v: unknown, base?: Partial<JeffSettings>): JeffSettings {
  const j = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof JeffSettings, unknown>>;
  return {
    // A roster saved before Jeff has him in shadow mode on both.
    waiting: isJeffMode(j.waiting) ? j.waiting : (base?.waiting ?? DEFAULT_JEFF.waiting),
    triage: isJeffMode(j.triage) ? j.triage : (base?.triage ?? DEFAULT_JEFF.triage),
    // His priority sort only orders lists: on unless it was turned off.
    priority: isJeffPriorityMode(j.priority) ? j.priority : (base?.priority ?? DEFAULT_JEFF.priority),
    // A roster saved before the policy existed gets the careful one: a real ask, not his say-so alone.
    waitingPolicy: isJeffWaitingPolicy(j.waitingPolicy) ? j.waitingPolicy : (base?.waitingPolicy ?? DEFAULT_JEFF.waitingPolicy),
    // A roster saved before it existed acts on the lead's chat asks, like a fresh one.
    waitingLead: isJeffMode(j.waitingLead) ? j.waitingLead : (base?.waitingLead ?? DEFAULT_JEFF.waitingLead),
    // A roster saved before the second look existed gets Sonnet at high effort, like a fresh one.
    model: isJeffModel(j.model) ? j.model : isJeffModel(base?.model) ? base.model : DEFAULT_JEFF.model,
    effort: isAgentEffort(j.effort) ? j.effort : isAgentEffort(base?.effort) ? base.effort : DEFAULT_JEFF.effort,
  };
}

export type JudgeKind = 'waiting' | 'triage' | 'priority';
export const JUDGE_KINDS: readonly JudgeKind[] = ['waiting', 'triage', 'priority'];
export const isJudgeKind = (v: unknown): v is JudgeKind => typeof v === 'string' && (JUDGE_KINDS as readonly string[]).includes(v);
export type JudgeBy = 'jev' | 'haiku';

/** One judgement, as logged (judge/<floor>.jsonl in the office's data dir). Text is redacted and clipped. */
export interface JudgeRow {
  at: number;
  kind: JudgeKind;
  /** What was judged: "Ada (w3)" or "#12 Fix the login page". */
  subject: string;
  by: JudgeBy;
  model: string;
  ms: number;
  /** Jeff's verdict in a word ("waiting", "not waiting", "development"), and the detail behind it. */
  jeff: string;
  detail: string;
  /** The office's own rule's verdict in the same words, or "none" when it has no opinion. */
  rule: string;
  /** Whether they said the same; null when the rule had no opinion. */
  agree: boolean | null;
  /** Whether Jeff's verdict was acted on (an escalation raised, a label put on). */
  acted: boolean;
  /**
   * He said it's waiting and the rule didn't, but he held back: no real ask at the end of its message
   * ('no-ask', under the 'agree' policy, or the second look found none), the same ask is open or was answered
   * ('duplicate'), or the second look wasn't sure enough to act ('unsure').
   */
  held?: 'no-ask' | 'duplicate' | 'unsure';
  /** The judged text, clipped. */
  text?: string;
  /** What the judgement cost in dollars (both looks), when the office could price it (Jev isn't). */
  cost?: number;
  /** The second look on the judgement model, when he was about to act on the first. */
  second?: SecondLookRow;
}

/** The second look, as logged: what the judgement model said and how sure it was. */
export interface SecondLookRow {
  model: string;
  /** new | open | answered | none: a new ask, one already open or answered, or no ask at all. */
  ask: string;
  /** The escalation it named as the same ask (its id). */
  same?: string;
  /** Whether the team could answer it at the floor's level, and who should. */
  team: boolean;
  answerer: string;
  priority: string;
  confidence: number;
  ms: number;
  /** What came of it: raised to the Project Manager, routed to a member of the team, or held. */
  call: 'raise' | 'route' | 'hold';
  /** The member a routed ask went to. */
  to?: string;
  why?: string;
}

/** Sent to the floor as a judgement is made, so Jeff's room in the 2D view can react. */
export interface JudgeMade {
  kind: JudgeKind;
  by: JudgeBy;
  /** His verdict in a few words, for his speech bubble ("→ PM", "→ Development"). */
  verdict: string;
  agree: boolean | null;
  acted: boolean;
  at: number;
}

export interface JudgeDay {
  day: string;
  n: number;
  compared: number;
  agreed: number;
}

export interface JudgeKindSummary {
  kind: JudgeKind;
  mode: JeffMode;
  total: number;
  /** Judgements the rule had an opinion on, and how many of those Jeff agreed with. */
  compared: number;
  agreed: number;
  byJev: number;
  byHaiku: number;
  acted: number;
  avgMs: number;
  /** The last 14 days, oldest first. */
  days: JudgeDay[];
}

/** Where Jeff answers from right now: Jev, the Haiku fallback, or nowhere; and his second look's model. */
export interface JeffStatus {
  /** The first look (is there an ask at all?): Jev, Claude Haiku, or neither. */
  state: 'jev' | 'haiku' | 'unavailable';
  detail: string;
  /** Whether the second look can run (the `claude` CLI is there and not paused). */
  judging?: boolean;
  /** The floor's judgement model and effort (its settings), for the pill and his name. */
  model?: JeffModel;
  effort?: AgentEffort;
}

/** What he cost a floor: today and over the last 14 days, in dollars; and how many second looks today. */
export interface JeffCost {
  today: number;
  days14: number;
  secondToday: number;
}

export interface JudgeSummary {
  floor: string;
  status: JeffStatus;
  kinds: JudgeKindSummary[];
  /** The latest 50, disagreements first, newest first within each. */
  rows: JudgeRow[];
  cost: JeffCost;
  /** Whether the viewer may change his settings (an admin), for the Router card's model picker. */
  admin?: boolean;
}

const DAY_MS = 86_400_000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The Analysis tab's numbers from the logged rows. */
export function summarize(floor: string, rows: readonly JudgeRow[], modes: JeffSettings, status: JeffStatus, now: number): JudgeSummary {
  const kinds = JUDGE_KINDS.map((kind): JudgeKindSummary => {
    const list = rows.filter((r) => r.kind === kind);
    const compared = list.filter((r) => r.agree !== null);
    const days: JudgeDay[] = [];
    for (let i = 13; i >= 0; i--) {
      const day = dayOf(now - i * DAY_MS);
      const on = list.filter((r) => dayOf(r.at) === day);
      const c = on.filter((r) => r.agree !== null);
      days.push({ day, n: on.length, compared: c.length, agreed: c.filter((r) => r.agree).length });
    }
    return {
      kind,
      mode: modes[kind],
      total: list.length,
      compared: compared.length,
      agreed: compared.filter((r) => r.agree).length,
      byJev: list.filter((r) => r.by === 'jev').length,
      byHaiku: list.filter((r) => r.by === 'haiku').length,
      acted: list.filter((r) => r.acted).length,
      avgMs: list.length ? Math.round(list.reduce((n, r) => n + r.ms, 0) / list.length) : 0,
      days,
    };
  });
  const latest = rows.slice(-50).reverse();
  const shown = [...latest.filter((r) => r.agree === false), ...latest.filter((r) => r.agree !== false)];
  const today = dayOf(now);
  const cost: JeffCost = { today: 0, days14: 0, secondToday: 0 };
  for (const r of rows) {
    if (now - r.at >= 14 * DAY_MS) continue;
    const c = typeof r.cost === 'number' && Number.isFinite(r.cost) ? r.cost : 0;
    cost.days14 += c;
    if (dayOf(r.at) === today) ((cost.today += c), r.second && cost.secondToday++);
  }
  return { floor, status: { ...status, model: modes.model ?? DEFAULT_JEFF.model, effort: modes.effort ?? DEFAULT_JEFF.effort }, kinds, rows: shown, cost };
}
