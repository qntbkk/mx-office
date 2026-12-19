// Team decides, the Project Manager may veto (server/auto-decide/): at a level whose TEAM_DECIDES list
// (roster/autonomy.ts) covers an agent's escalation and the agent gave a recommendation, the office doesn't
// turn it into a decision the Project Manager owns. It's filed as *team decides*: an FYI card with a veto
// window and a countdown, and when the window ends without a veto the office answers the agent with its
// recommendation (the normal durable escalation answer), audited as escalation.auto-decided. At Autonomous a
// `question` goes first to whoever covers Management (or the Lead named) instead (mode `route`). Never a
// critical trigger, money, the client, credentials, security, data loss, a sign-off or consent, the Project
// Manager's own instructions, or a hands-on action only a person can take at the level (roster/hands-on.ts).
// The rule is here, pure, so the roster (which files it) and the page (which draws it) can't disagree.

import { CRITICAL_TRIGGERS, teamDecidesTrigger, type AutonomyLevel } from './roster/autonomy.js';
import { HANDS_ON, handsOnAction, KEY_WORD, teamMay } from './roster/hands-on.js';
import type { RoleId } from './roster/roles.js';
import type { Escalation } from './roster/escalation.js';

/** An escalation the team decides: what happens when its window ends, and what became of it. */
export interface TeamDecides {
  /** `decide`: the office answers with the recommendation. `route`: a question sent to the member in `to`, closed when the window ends once they answered (else the Project Manager's). */
  mode: 'decide' | 'route';
  /** `pending` until the window ends; `decided` once the office answered (or closed a routed one); `vetoed` by the Project Manager. */
  state: 'pending' | 'decided' | 'vetoed';
  /** When the window ends (ms since the epoch); set when the office heard it raised. Kept on the roster, so a restart keeps it. */
  until?: number;
  /** The window it was given, in minutes (0: the Project Manager was away, so it went at once). */
  minutes?: number;
  /** The member a routed question went to. */
  to?: { role: RoleId; name: string };
  /** A routed question: when that member answered the raiser (an `office-workers tell` naming ESC-<id>). Closed only then. */
  answered?: { at: number; by: string };
  decidedAt?: number;
  /** The veto: before the window ended (it became the Project Manager's decision), or after (the agent told to undo or change it). */
  vetoed?: { at: number; by: string; after: boolean; text?: string };
}

/** A floor's team-decides settings (Team settings): the veto window, and whether the Project Manager is away. */
export interface AutoDecideSettings {
  /** Minutes the Project Manager has to veto before the team's recommendation goes ahead. */
  vetoMinutes: number;
  /** The Project Manager marked away: the team decides at once (each still audited and vetoable after). */
  away: boolean;
  by?: string;
  at?: number;
}

export const DEFAULT_VETO_MINUTES = 30;
export const MAX_VETO_MINUTES = 24 * 60;
export const defaultAutoDecide = (): AutoDecideSettings => ({ vetoMinutes: DEFAULT_VETO_MINUTES, away: false });

/** Settings read from disk or a request: a bad field its default. */
export function cleanAutoDecide(v: unknown): AutoDecideSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const m = typeof o.vetoMinutes === 'number' && Number.isFinite(o.vetoMinutes) ? Math.round(o.vetoMinutes) : DEFAULT_VETO_MINUTES;
  return {
    vetoMinutes: Math.min(MAX_VETO_MINUTES, Math.max(1, m)),
    away: o.away === true,
    ...(typeof o.by === 'string' && o.by ? { by: o.by.slice(0, 80) } : {}),
    ...(typeof o.at === 'number' ? { at: o.at } : {}),
  };
}

/** Words that say it could lose data: a delete, drop, reset or overwrite of a store, a force-push, `rm -rf`, a migration that deletes. */
const DATA_LOSS = /\bdata loss\b|\blos(?:e|ing) (?:the |any |all |some )?(?:data|records|rows|history)\b|\b(?:wipe|purge|truncate)\b|\bforce[- ]?push|\bpush\s+(?:-f|--force)\b|\brm\s+-(?:rf|fr)\b|\b(?:delet(?:e|es|ed|ing)|drop(?:s|ped|ping)?|remov(?:e|es|ed|ing)|reset(?:s|ting)?|overwrit(?:e|es|ing)|eras(?:e|es|ed|ing))\b[^.\n]{0,40}\b(?:data(?:base)?|db|records?|rows?|tables?|backups?|production|prod|entit(?:y|ies)|columns?|schema|history)\b|\bmigrations?\b[^.\n]{0,30}\b(?:deletes?|drops?|removes?)\b/i;

/** What only the Project Manager decides, whatever the level: the words that say so, and why. */
const PM_OWNS: readonly { why: string; re: RegExp }[] = [
  { why: 'it involves the client', re: /\b(?:client|customer)s?\b(?![- ](?:side|app|code|library|component|id\b|secret))|\b(?:the )?(?:stakeholders?|business owners?|sponsors?)\b[^.\n]{0,20}\b(?:demo|link|email|meeting|call|sign[- ]?off|approv\w*)\b|\b(?:send|show|email|share)\b[^.\n]{0,20}\b(?:the )?(?:stakeholders?|business owners?|sponsors?)\b/i },
  { why: 'it involves money', re: /\b(?:budget|cost cap|spend(?:ing)?|money|invoice|licen[cs]es?|subscriptions?|credits|payment)\b|\$\d/i },
  // A key-like word also inside a name (GITHUB_TOKEN, MENDIX_PAT, AWS_SECRET_ACCESS_KEY, _authToken): roster/hands-on.ts KEY_WORD.
  { why: 'it involves credentials', re: new RegExp(String.raw`\b(?:passphrase|personal access token)\b|(?<!design )${KEY_WORD.replace('|keys?|', '|')}`, 'i') },
  { why: 'it is about security', re: /\b(?:security|vulnerab\w*|exploit\w*|CVE-\d+)/i },
  { why: 'it could lose data', re: DATA_LOSS },
  { why: 'it asks for a sign-off or consent', re: /\bsign[- ]?off\b|\bconsent\b|\bauto[- ]mode\b|\bpermissions?\b|(?<![\w-])CAC-\d+/i },
  { why: "it is about the Project Manager's own instructions", re: /\binstructions?\b[^.\n]{0,20}\bconflict|\bconflicting (?:instructions|deadlines?|answers)\b|\byour (?:instructions?|deadline|answer)\b|\bwhich (?:instruction|deadline)\b/i },
  // The raiser's own word (the Management blocker sweep titles what only the Project Manager can clear "PM only:").
  { why: 'the raiser says only the Project Manager can resolve it', re: /\bPM[- ]only\b|\bonly (?:the )?(?:Project Manager|PM)\b/i },
];

/** The escalation as the rule reads it. */
type Ask = Pick<Escalation, 'urgency' | 'trigger' | 'title' | 'details' | 'options'> & { recommendation?: string; permission?: unknown };

/** The option the recommendation points to ("option B", "b)", "2", or its words): its text, when there is one. */
export function recommendedOption(e: Pick<Ask, 'options' | 'recommendation'>): string | undefined {
  const r = e.recommendation?.trim();
  if (!r || !e.options?.length) return undefined;
  const m = /^(?:option\s+)?([a-z]|\d{1,2})\b(?:[):.]|\s|$)/i.exec(r) ?? /\boption\s+([a-z]|\d{1,2})\b/i.exec(r);
  if (m) {
    const k = m[1].toLowerCase();
    const i = /\d/.test(k) ? Number(k) - 1 : k.charCodeAt(0) - 97;
    const byLabel = e.options.find((o) => new RegExp(String.raw`^\s*(?:option\s+)?${k}\b\s*[):.\-]`, 'i').test(o));
    if (byLabel) return byLabel;
    if (i >= 0 && i < e.options.length) return e.options[i];
  }
  const low = r.toLowerCase();
  return e.options.find((o) => o.trim() && (low.includes(o.trim().toLowerCase()) || o.toLowerCase().includes(low)));
}

/** What is asked and what the team would do: the title, the recommendation and the option it points to. */
const askedText = (e: Ask) => [e.title, e.recommendation ?? '', recommendedOption(e) ?? ''].join('\n');

/** A secret named the way env vars and code name it (GITHUB_TOKEN, MENDIX_PAT, npmAuthToken): read in the details too. */
const SECRET_NAME = /[A-Z0-9]_(?:TOKEN|PAT|SECRET|PASSWORD|API_?KEY|ACCESS_KEY)S?\b|\b_?[a-z]+(?:Token|Secret|Password|ApiKey)\b/;

/**
 * Why the details keep it with the Project Manager: only the narrow checks, as a whole project's context or a
 * log line in there would otherwise keep nearly everything. A hands-on action only a person can take, data
 * loss, or a secret named in full.
 */
function detailsKeep(details: string): string | undefined {
  if (!details.trim()) return undefined;
  const a = HANDS_ON.find((x) => x.tier === 'person' && x.rule.test(details));
  if (a) return `its details ask to ${a.label.split(' (')[0]}, which only the Project Manager can do`;
  if (DATA_LOSS.test(details)) return 'its details say it could lose data';
  if (SECRET_NAME.test(details)) return 'its details name a credential';
  return undefined;
}

/** Why the Project Manager keeps it at `level` whatever the table says; undefined when nothing does. */
export function pmKeeps(level: AutonomyLevel, e: Ask): string | undefined {
  if (e.urgency === 'critical') return 'it is critical';
  if (e.trigger && CRITICAL_TRIGGERS.includes(e.trigger)) return 'its trigger is critical';
  if (e.trigger === 'budget-risk' || e.trigger === 'budget-overrun') return 'it involves money';
  if (e.permission) return 'it is a permission block';
  // What is asked and what the team would do: the title, the recommendation and the option it points to, read in full.
  const text = askedText(e);
  const a = handsOnAction(text);
  if (a && !teamMay(a, level)) return `only the Project Manager can ${a.label.split(' (')[0]} at this level`;
  // A merge goes through the office's merge path, which checks the recorded Lead review: a timer never answers one.
  if (a?.id === 'merge') return "a merge goes through the office's merge path after a recorded Lead review, not a team decision";
  return PM_OWNS.find((p) => p.re.test(text))?.why ?? detailsKeep(e.details ?? '');
}

/**
 * Whether the team decides an agent's escalation at `level`: `decide` (it carries a recommendation), `route`
 * (an Autonomous `question`, when `routeTo` says a member who covers Management, or the Lead named, can take it
 * and isn't the raiser), or undefined (the Project Manager's, as before).
 */
export function teamDecidesMode(level: AutonomyLevel, e: Ask, o: { routeTo?: boolean } = {}): TeamDecides['mode'] | undefined {
  if (!teamDecidesTrigger(level, e.trigger) || pmKeeps(level, e)) return undefined;
  // A hands-on ask counts only for an action the team may take at the level (pmKeeps refused a person's).
  if (e.trigger === 'needs-human' && !handsOnAction(askedText(e))) return undefined;
  // An Autonomous question goes to whoever covers Management (or the Lead named) first, with or without a
  // recommendation (theirs to weigh, never approved by a timer); nobody to send it to: the Project Manager's.
  if (e.trigger === 'question') return level >= 4 && o.routeTo ? 'route' : undefined;
  return e.recommendation?.trim() ? 'decide' : undefined;
}

const norm = (s: string | undefined) => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The same ask again (a +1 folded into a pending team-decides card, roster/escalations.ts join): why it hands the
 * card back to the Project Manager, or undefined when it stays the team's. A +1 the team wouldn't decide itself
 * (something the Project Manager keeps, options with no recommendation), or one recommending something else, is
 * never approved under the card's recommendation by the timer. An FYI +1 with nothing to choose asks nothing.
 */
export function joinHandsBack(level: AutonomyLevel, card: Pick<Escalation, 'recommendation'> & { teamDecides?: TeamDecides }, ask: Ask, askIsFyi: boolean): string | undefined {
  const t = card.teamDecides;
  // An FYI +1 with nothing to choose (no recommendation, no options) asks nothing; one with a recommendation is weighed like any.
  if (!t || t.state !== 'pending' || (askIsFyi && !ask.recommendation?.trim() && !ask.options?.length)) return undefined;
  const kept = pmKeeps(level, ask);
  if (kept) return `a +1 on it is the Project Manager's: ${kept}`;
  const mode = teamDecidesMode(level, ask, { routeTo: t.mode === 'route' });
  if (mode !== t.mode) return "a +1 on it asks for the Project Manager's decision";
  if (mode === 'decide' && norm(ask.recommendation) !== norm(card.recommendation)) return `a +1 on it recommends something else ("${(ask.recommendation ?? '').slice(0, 120)}")`;
  return undefined;
}

/** Whether `e` is a team-decides card still in its window. */
export const teamPending = (e: Pick<Escalation, 'status'> & { teamDecides?: TeamDecides }): boolean => e.status === 'open' && e.teamDecides?.state === 'pending';

/** "12 min left", "less than a minute left", "deciding now". */
export function leftWords(until: number | undefined, now: number): string {
  if (until === undefined) return 'starting';
  const ms = until - now;
  if (ms <= 0) return 'deciding now';
  const min = Math.ceil(ms / 60_000);
  if (min <= 1) return 'less than a minute left';
  if (min < 120) return `${min} min left`;
  return `${Math.round(min / 60)} h left`;
}

/** What the office types to the agent when the window ended without a veto. */
export function decidedText(e: Pick<Escalation, 'recommendation' | 'level'>, minutes: number | undefined): string {
  const waited = minutes ? `no veto from the Project Manager in ${minutes} min` : 'the Project Manager is away';
  return `Team decides (autonomy level ${e.level}): ${waited}, so go ahead with your recommendation: ${e.recommendation ?? ''}. The Project Manager may still veto it; you would then be told to undo or change it.`;
}

/** What the office types to the agent when the Project Manager vetoed after the team's decision went out. */
export function undoText(e: Pick<Escalation, 'id' | 'title' | 'recommendation'>, by: string, text: string | undefined): string {
  const said = text?.trim() ? `Instead: ${text.trim()}` : 'Stop acting on it, undo what you did for it where you can, and wait for their answer.';
  return `VETOED by ${by} (ESC-${e.id}, "${e.title}"): the team's decision to go ahead with "${e.recommendation ?? 'your recommendation'}" is overruled. ${said} Record it in your journal.`;
}
