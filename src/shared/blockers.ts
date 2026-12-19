// Office-owned blockers (server/blockers/): something only the Project Manager can fix that stops every agent the
// same way, kept by the office as ONE record per project and kind instead of a new escalation from each agent at
// each retry. The first kind is `db-login`: the office can't log in to PostgreSQL with its own credential, so no
// app start can work (a real office raised about 20 reworded cards over 10 hours for it). While one is open:
//   * it is one Needs-you card with Re-check now and Set it in Connections (shared/decisions/blocker.ts);
//   * the office tests it itself, after that button, after a Connections save and on a timer, and closes it only
//     when the test passes (pressing a button proves nothing);
//   * an agent's office-app start answers at once with BLOCKED_ANSWER, without building or logging in;
//   * an agent's new escalation that names the failure (BLOCKER_RULE: fixed keyword lists, no model) joins it;
//   * when it clears, every agent that was blocked or joined is told once.
// Pure, no Node imports.

export const BLOCKER_KINDS = ['db-login'] as const;
export type BlockerKind = (typeof BLOCKER_KINDS)[number];
export const isBlockerKind = (v: unknown): v is BlockerKind => BLOCKER_KINDS.includes(v as BlockerKind);

/**
 * The words an agent's escalation must have to join an open blocker of that kind (title and details, any case): words
 * that name the failure on their own, or a word for the database together with a word for logging in. "Database" or
 * "credential" alone isn't enough: a migration's ordinary questions mention the database ("stored in the database or
 * computed?") or a credential ("which credentials should the SFTP integration use?"), and those must still reach the
 * Project Manager while the blocker is open, which can be hours.
 */
export const BLOCKER_RULE: Record<BlockerKind, { alone: RegExp; about: RegExp; login: RegExp }> = {
  'db-login': {
    alone: /\b(PGPASSWORD|pgpass(?:\.conf)?|no local postgres(?:ql)? superuser)\b|can[’']t log in to postgres/i,
    about: /\b(postgres(?:ql)?|psql|databases?|db)\b/i,
    login: /\b(passwords?|passwd|log(?:ging)?[ -]?in|login|logon|authenticat\w*|superuser|credentials?|refused)\b/i,
  },
};

/** Whether `text` is about a blocker of `kind` (the deterministic rule above). */
export function matchesBlocker(kind: BlockerKind, text: string): boolean {
  const r = BLOCKER_RULE[kind];
  return r.alone.test(text) || (r.about.test(text) && r.login.test(text));
}

/** Whether a card is about the database login: it gets a "Set it in Connections" button (the same rule). */
export const isCredentialCard = (text: string): boolean => matchesBlocker('db-login', text);

export const BLOCKER_TITLE: Record<BlockerKind, string> = {
  'db-login': 'The office can’t log in to PostgreSQL',
};

/** What an agent's office-app start answers while the blocker is open: at once, nothing built, no login tried. */
export const BLOCKED_ANSWER: Record<BlockerKind, string> = {
  'db-login': 'blocked: the office can’t log in to PostgreSQL; the Project Manager has been asked; you’ll be told when it’s fixed. Carry on with work that doesn’t need a running app; don’t change the machine, log in to the database yourself or retry on a timer.',
};

/** What an agent whose escalation joined the blocker is told. */
export const JOINED_NOTE: Record<BlockerKind, string> = {
  'db-login': 'Already open as the office’s own card “The office can’t log in to PostgreSQL”: the Project Manager has been asked to fix it in 🔌 Connections › PostgreSQL (live apps), and the office re-tests it by itself. Nothing new was raised. Don’t change the machine, log in to the database yourself or retry on a timer; carry on with other work: you’ll be told once when it’s fixed.',
};

/** What every agent that was blocked or joined hears once the office's own test passes. */
export const CLEARED_NOTE: Record<BlockerKind, string> = {
  'db-login': 'Fixed: the office can log in to PostgreSQL again (its own login test passed). Start your app again (office-app start) and carry on with what it blocked.',
};

/** One agent the blocker held back. */
export interface BlockedAgent {
  id: string;
  name: string;
  at: number;
}

/** An agent's escalation that joined it instead of being raised. */
export interface JoinedAsk {
  by: string;
  workerId: string;
  title: string;
  at: number;
}

export interface BlockerView {
  floor: string;
  kind: BlockerKind;
  title: string;
  /** The office's own words for what failed (never a password). */
  text: string;
  since: number;
  /** The agents held back, each once (told once when it clears). */
  blocked: BlockedAgent[];
  joined: JoinedAsk[];
  /** The office's last own test. */
  lastCheck?: { at: number; ok: boolean; text: string };
}

/** GET /api/blockers?floor=: the project's open blockers. */
export interface BlockersView {
  floor: string;
  blockers: BlockerView[];
  admin: boolean;
}
