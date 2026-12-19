// The hands-on policy: one table of the actions a person's hands are asked for (merge a pull request, sign
// in, paste a key, install a tool, restart a preview…) and who may take each at which autonomy level. Some
// are a person's at every level (credentials and sign-ins, contact with the client, money, anything
// machine-wide or needing admin rights, restarting the office itself, deleting data); the others the team
// may take itself from a given level (merging after a recorded Lead review, a tool the project needs in
// the user profile, user-scope config files, its own processes and preview). The Playbook and prompt
// wording (handsOnBrief, handsOnWords), isHandsOn and the audit of a team action taken
// (server/hands-on/) all read this table, so they can't disagree. An action still a person's at the
// floor's level is an escalation (`--trigger needs-human`, a `human-action` proposal); one the team may
// take is taken, then posted as FYI and audited.
// Conservative on purpose: "build the login page" or "add an API key field" is the team's work, so each
// rule wants the verb and its object together. Pure: the browser imports it too.

import type { AutonomyLevel, DecisionKind } from './autonomy.js';

export type HandsOnId = 'credentials' | 'client' | 'money' | 'admin' | 'allow' | 'restart-office' | 'delete-data' | 'merge' | 'install' | 'user-config' | 'restart-own';

export interface HandsOnAction {
  id: HandsOnId;
  /** The action in the agent-facing words, infinitive ("merge a pull request"). */
  label: string;
  /** `person`: only the Project Manager, at every level. `team`: the team may take it itself from level `from`. */
  tier: 'person' | 'team';
  from?: AutonomyLevel;
  /** How the team takes it, when that matters (said in the Playbook beside the label). */
  how?: string;
  /** The standup proposal kind it is when the level lets the team take it (a person's is `human-action`). */
  kind: DecisionKind;
  /** The words that ask for it: the verb and its object together. */
  rule: RegExp;
}

// A key-like word that's a field to build, not a secret to hand over, is followed by one of these.
const FIELD = String.raw`(?!\s+(?:field|column|attribute|entity|input))`;
/**
 * A key-like word, also inside a name: `_` and camelCase count as a break, so GITHUB_TOKEN, MENDIX_PAT,
 * AWS_SECRET_ACCESS_KEY and `_authToken` are secrets (`\b` would miss them, `_` being a word character).
 * shared/auto-decide.ts reads it too.
 */
export const KEY_WORD = String.raw`(?<![a-z0-9])(?:api[ _-]?keys?|licen[cs]e keys?|keys?|(?:auth|access|refresh|bearer|npm|gh)?tokens?|secrets?|passwords?|pat|credentials?|connection strings?)(?![a-z0-9])`;
const SECRET = String.raw`${KEY_WORD}${FIELD}`;
const USER_FILE = String.raw`(?:\.env\b|\b(?:config(?:uration)? file|settings file|environment variable|env var|user[- ](?:scope|level)(?: config(?:uration)?)? file|user profile)\b)`;

/**
 * The table, a person's rows first: words that name both (a user-scope file holding a secret, an install
 * that needs admin rights) are the person's.
 */
export const HANDS_ON: readonly HandsOnAction[] = [
  {
    id: 'credentials',
    label: 'sign in (`mxcli auth login`, `gh auth login`) or provide a key, token, password or other secret, also into a config file',
    tier: 'person',
    kind: 'human-action',
    rule: new RegExp(
      [
        String.raw`\b(?:mxcli|gh|az|npm|docker|cf|claude)\s+(?:auth\s+)?login\b|\b(?:sign|log)(?:\s|-)?in\s+(?:to|with|again)\b|\bre-?authenticat`,
        String.raw`\b(?:paste|provide|send|share|enter|supply|give us|set)\b[^.\n]{0,30}${SECRET}`,
        String.raw`${SECRET}[^.\n]{0,40}${USER_FILE}`,
        String.raw`${USER_FILE}[^.\n]{0,40}${SECRET}`,
      ].join('|'),
      'i',
    ),
  },
  {
    id: 'client',
    label: 'contact the client (an email, a call, a meeting, sending them anything)',
    tier: 'person',
    kind: 'human-action',
    // The client and those who speak for it: the stakeholders, the business owner, the sponsor.
    rule: /\b(?:contact|e-?mail|call|phone|message|ping|meet(?:\s+with)?|write to|reach out to|send|share with|forward to|show)\b[^.\n]{0,20}\bthe (?:client|customer|stakeholders?|business owners?|sponsors?)\b|\bsend\b[^.\n]{0,40}\bto the (?:client|customer|stakeholders?|business owners?|sponsors?)\b/i,
  },
  {
    id: 'money',
    label: 'spend money: raise the budget or the cost cap, buy a licence, a subscription or credits',
    tier: 'person',
    kind: 'human-action',
    rule: /\b(?:raise|increase|extend|lift|top up|approve)\b[^.\n]{0,30}\b(?:budget|cost cap|spend(?:ing)?(?: limit| cap)?|credits)\b|\b(?:buy|purchase|pay for|subscribe to)\b[^.\n]{0,30}\b(?:licen[cs]e|subscription|plan|seats?|credits|tier)\b/i,
  },
  {
    id: 'admin',
    label: 'anything machine-wide or needing admin rights (a system-wide or all-users install, winget or choco, Studio Pro, Docker, the registry, the firewall)',
    tier: 'person',
    kind: 'human-action',
    // Also the machine-wide installers (all-users, winget, choco, msiexec, a system package manager): ahead of the install row.
    rule: /\badmin(?:istrator)?\s+(?:rights|access|privileges|password|prompt|account)\b|\bas (?:an )?admin(?:istrator)?\b|\b(?:elevated|sudo|UAC)\b|\b(?:system|machine)[- ](?:wide|level|scope)\b|\ball[- ]users\b|\bProgram Files\b|\bthe registry\b|\bgroup policy\b|\b(?:winget|choco(?:latey)?|msiexec|apt(?:-get)?|yum|dnf)\b|\binstall(?:s|ed|ing)?\b[^.\n]{0,30}\b(?:studio pro|docker|on (?:the|this|your) (?:machine|computer|pc))\b/i,
  },
  {
    id: 'allow',
    label: 'allow something at the terminal, or grant access or rights',
    tier: 'person',
    kind: 'human-action',
    rule: /\b(?:allow|grant|approve|accept)\b[^.\n]{0,30}\b(?:permission|access|at the terminal|in the terminal|prompt|firewall)\b/i,
  },
  {
    id: 'restart-office',
    label: 'restart the office itself, Studio Pro, the machine, or anything shared, cloud or production',
    tier: 'person',
    kind: 'human-action',
    // Also quitting and starting it again, or an office process that has to go ("quit Agent Office completely", "the office server is still the old process"),
    // and restarting what isn't the agent's own (a production runtime, a shared database): ahead of restart-own.
    rule: /\brestart(?:s|ed|ing)?\b[^.\n]{0,40}\b(?:production|prod|acceptance|staging|cloud|shared|remote|database|db|cluster)\b|\brestart(?:s|ed|ing)?\b[^.\n]{0,30}\b(?:the office|agent office|mx office|office server|office process(?:es)?|studio pro|the machine|the computer|the pc|windows)\b|\breboot|\b(?:quit|close|exit|kill|end)\b[^.\n]{0,20}\b(?:agent office|mx office|the office server|office (?:server|process(?:es)?))\b|\boffice (?:server|process(?:es)?)\b[^.\n]{0,40}\b(?:still|older|stale)\b/i,
  },
  {
    id: 'delete-data',
    label: 'delete or overwrite data (records, a table, a database, a backup, a pushed history)',
    tier: 'person',
    kind: 'human-action',
    // "Remove the mock data" is the team's work, so the softer verbs want a store, not just data.
    rule: /\b(?:delet(?:e|es|ed|ing)|drop(?:s|ped|ping)?|wip(?:e|es|ed|ing)|purg(?:e|es|ed|ing)|truncat(?:e|es|ed|ing)|eras(?:e|es|ed|ing))\b[^.\n]{0,30}\b(?:data|database|db|records?|rows?|tables?|backups?|production|prod)\b|\b(?:remov(?:e|es|ed|ing)|reset(?:s|ting)?|overwrit(?:e|es|ing))\b[^.\n]{0,30}\b(?:database|db|records|rows|tables?|backups?|production|prod)\b|\bforce[- ]?push|\bpush\s+(?:-f|--force)\b|\brm\s+-(?:rf|fr)\b/i,
  },
  {
    id: 'merge',
    label: 'merge a pull request',
    tier: 'team',
    from: 4,
    // The office's merge path checks the recorded review; team decides never answers a merge ask (shared/auto-decide.ts).
    how: "only after a recorded Lead review, through the office's merge path, never `gh pr merge` yourself; where the office gives you no merge path, escalate it",
    kind: 'merge',
    rule: /\bmerg(?:e|es|ed|ing)\b[^.\n]{0,40}\b(?:PR|pull request|branch)\b|\bmerg(?:e|ed|ing)\s+#\d+|\b(?:PR|pull request)\s*#?\d+[^.\n]{0,30}\bmerg(?:e|ed|ing)\b/i,
  },
  {
    id: 'install',
    label: 'install a tool the project needs',
    tier: 'team',
    from: 4,
    how: 'into the user profile only, never machine-wide',
    kind: 'task',
    rule: /\binstall(?:s|ed|ing)?\b[^.\n]{0,30}\b(?:tool|cli|jdk|java|node(?:\.js)?|python|mxcli|gh|git|runtime|sdk|chromium|browser|playwright)\b/i,
  },
  {
    id: 'user-config',
    label: 'create a user-scope config file or a user PATH entry',
    tier: 'team',
    from: 4,
    how: 'never one holding a secret',
    kind: 'task',
    rule: /\b(?:create|add|write|set up|edit|update)\b[^.\n]{0,30}\b(?:user[- ](?:scope|level)|user profile|home (?:folder|directory)|%USERPROFILE%|%APPDATA%)[^.\n]{0,30}\b(?:config(?:uration)?|settings|file|rc)\b|\buser PATH\b/i,
  },
  {
    id: 'restart-own',
    label: 'restart your own processes or preview',
    tier: 'team',
    from: 3,
    how: 'your local preview or dev server, never a shared, cloud or production one',
    kind: 'task',
    // Only what is the agent's own: its preview, a local or dev server, "my" process. Never one named shared,
    // production, acceptance, cloud, remote or a database (no row then: the Project Manager's).
    rule: /\brestart(?:s|ed|ing)?\b(?![^.\n]{0,60}\b(?:production|prod|acceptance|staging|cloud|shared|remote|database|db|cluster|node)\b)[^.\n]{0,30}\b(?:preview|dev server|local (?:server|runtime|app|instance)|(?:my|your|its|our) (?:own )?(?:app|runtime|server|process(?:es)?|watcher))\b/i,
  },
];

/** The action `text` asks for, a person's first; undefined when it names none. */
export function handsOnAction(text: string): HandsOnAction | undefined {
  return HANDS_ON.find((a) => a.rule.test(text));
}

/** Whether the team may take `a` itself at `level`. */
export const teamMay = (a: HandsOnAction, level: AutonomyLevel): boolean => a.tier === 'team' && a.from !== undefined && level >= a.from;

/**
 * Whether `text` asks for a hands-on action only a person can do. With `level`, by the table at that level
 * (a team action the level allows is the team's); without it, any hands-on action at all.
 */
export function isHandsOn(text: string, level?: AutonomyLevel): boolean {
  const a = handsOnAction(text);
  return !!a && (level === undefined || !teamMay(a, level));
}

/** The actions only a person can take at `level`: a person's at every level, then the team's not yet allowed. */
export const personActions = (level: AutonomyLevel): HandsOnAction[] => HANDS_ON.filter((a) => !teamMay(a, level));
/** The actions the team takes itself at `level`. */
export const teamActions = (level: AutonomyLevel): HandsOnAction[] => HANDS_ON.filter((a) => teamMay(a, level));

/** The proposal kind of a `task` that asks for a hands-on action: `human-action` when it's a person's at `level` (or no level is known), else the row's own. */
export function handsOnKind(text: string, level?: AutonomyLevel): DecisionKind | undefined {
  const a = handsOnAction(text);
  if (!a) return undefined;
  return level !== undefined && teamMay(a, level) ? a.kind : 'human-action';
}

const withHow = (a: HandsOnAction) => (a.how ? `${a.label} (${a.how})` : a.label);

/** The actions as one list in words: a person's at `level`, or (`team`) the team's, with how the team takes each (a person's list says only what). */
export function handsOnWords(level: AutonomyLevel, side: 'person' | 'team' = 'person'): string {
  return (side === 'person' ? personActions(level).map((a) => a.label) : teamActions(level).map(withHow)).join('; ');
}

/** How a team action taken is posted, so the office audits it (server/hands-on/). */
export const TEAM_ACTION_FYI = '`office-workers escalate --urgency info --title "Done: <what you did>"`, with no trigger and no options';

/** The Playbook and prompt lines: what only the Project Manager does at `level`, and what the team takes itself. */
export function handsOnBrief(level: AutonomyLevel): string {
  return [
    `Hands-on actions only the Project Manager can take at this level: ${handsOnWords(level)}. Escalate each with \`--trigger needs-human\`; never do it yourself or propose it as a task.`,
    teamActions(level).length
      ? `Hands-on actions the team takes itself at this level: ${handsOnWords(level, 'team')}. Don't ask for these: do it, then post it as FYI (${TEAM_ACTION_FYI}); the office audits it.`
      : 'At this level the team takes no hands-on action itself.',
  ].join('\n');
}
