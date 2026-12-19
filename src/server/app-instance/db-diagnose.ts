// What the office says when an app start fails at the database (./index.ts), and the login test first-run's
// postgres row runs (first-run/checks.ts). mxcli's own words for a refused login are "no local PostgreSQL
// superuser available … (or set PGPASSWORD)", but the office gives every app start its own password as
// PGPASSWORD and on mxcli's command line, so a PGPASSWORD of the person's, a pgpass.conf or psql on PATH
// never count. Agents who were handed mxcli's hint changed the machine (PATH, pgpass.conf, a psql shim),
// logged in as the superuser themselves and asked for office restarts, for hours, while the office's own
// password was wrong. So a start that fails at the database runs one psql login with the office's
// credential (the password in psql's environment only, a short connect timeout) and, when that login is
// the trouble, says it in the office's words: where it tried, as whom, where the password came from, that
// the machine's settings are ignored, and that only the Project Manager can fix it in 🔌 Connections ›
// PostgreSQL. The words never hold the password.

import type { DbPasswordSource } from '../liveapp/config.js';
import { psqlRunner, type DbConn, type Psql } from './db.js';

/** What one login with the office's credential found. */
export type DbLogin =
  | { state: 'ok'; superuser: boolean; createdb: boolean; createrole: boolean }
  /** The server answered and refused the user or the password. */
  | { state: 'refused'; said: string }
  /** Nothing answered on host:port (or not in time). */
  | { state: 'unreachable'; said: string }
  /** psql isn't on this machine, so nothing could be tested. */
  | { state: 'no-psql'; said: string }
  | { state: 'other'; said: string };

/** mxcli's or psql's words for a PostgreSQL login that failed, or a role that can't make databases. */
export const DB_LOGIN_TROUBLE = /no local PostgreSQL superuser|password authentication failed|no password supplied|fe_sendauth|role "[^"]*" does not exist|permission denied to create (database|role)|must be superuser|pg_hba\.conf|ensuring database:/i;

/** One login, with a short wait for the server: never long enough to hold up a start that failed anyway. */
export const quickPsql: Psql = psqlRunner(5, 15_000);

const ROLE_SQL = 'SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user';

/** Logs in with `db` once and asks what the role may do. */
export async function testDbLogin(db: DbConn, psql: Psql = quickPsql): Promise<DbLogin> {
  try {
    const out = (await psql(ROLE_SQL, db)).trim().split(/\r?\n/)[0]?.trim() ?? '';
    const m = /^([tf])\|([tf])\|([tf])$/.exec(out);
    if (!m) return { state: 'other', said: 'psql logged in but gave no answer about the role' };
    return { state: 'ok', superuser: m[1] === 't', createdb: m[2] === 't', createrole: m[3] === 't' };
  } catch (err) {
    const said = (err as Error).message.replace(/^psql:\s*/, '').trim() || 'psql failed';
    if (/ENOENT|not recognized|command not found|no such file/i.test(said)) return { state: 'no-psql', said };
    if (/password authentication failed|no password supplied|fe_sendauth|role "[^"]*" does not exist|authentication failed|pg_hba\.conf/i.test(said)) return { state: 'refused', said };
    if (/could not connect|connection refused|timeout expired|could not translate host|server closed the connection|Is the server running|ETIMEDOUT|timed out/i.test(said)) return { state: 'unreachable', said };
    return { state: 'other', said };
  }
}

/** Whether a role that logs in can make the apps' roles and databases (mxcli --ensure-db). */
export const canMakeDatabases = (r: DbLogin): boolean => r.state === 'ok' && (r.superuser || (r.createdb && r.createrole));

/** Where the password came from, in words. */
export function sourceWords(source: DbPasswordSource | undefined): string {
  switch (source) {
    case 'connections':
      return 'saved in 🔌 Connections › PostgreSQL (live apps)';
    case 'env':
      return 'AGENT_OFFICE_LIVE_DB_PASSWORD in the office’s environment';
    case 'file':
      return 'live-app.json in the office’s data folder';
    default:
      return 'the built-in default, as nothing else is set';
  }
}

export interface DbCredential extends DbConn {
  source?: DbPasswordSource;
  /** What was wrong with live-app.json (liveAppConfig's fileProblem). */
  fileProblem?: string;
}

const where = (db: DbConn) => `${db.host.includes(':') ? `[${db.host}]` : db.host}:${db.port}`;

/** Why the machine's own settings never help: said with every credential failure, and on first-run's postgres row. */
export const MACHINE_IGNORED = 'PGPASSWORD, pgpass.conf and PATH don’t count: the office passes its own password to every app start';

/** The office's rule, said with every credential failure, straight after what failed: never cut off (see fit). */
export const ONLY_THE_PM = 'Only the Project Manager can fix it, in 🔌 Connections › PostgreSQL (live apps). Say this once and wait: don’t change the machine, log in to the database yourself or retry on a timer.';

/** How long an agent's app record keeps a start's error (agent-app/service.ts `why`). */
export const WORDS_MAX = 600;

/**
 * `head` (what failed and the rule) whole, then as much of `tail` (where the password comes from, the server's own
 * words) as fits in WORDS_MAX: an agent's record cuts a longer text, and a cut inside the rule once read as "log in to
 * the database".
 */
function fit(head: string, tail: string): string {
  const room = WORDS_MAX - head.length - 1;
  if (room <= 1) return head.slice(0, WORDS_MAX);
  return `${head} ${tail.length <= room ? tail : `${tail.slice(0, room - 1)}…`}`;
}

/**
 * The office's words for a login that is the trouble, or undefined when it logged in and may make databases, or when
 * its test couldn't tell (no psql, an answer it doesn't know): then mxcli's own words stand (diagnoseDbLogin adds a
 * sentence). What failed and the rule come first, the details last, and the whole fits an agent's app record (600).
 */
export function dbLoginWords(r: DbLogin, db: DbCredential): string | undefined {
  if (canMakeDatabases(r)) return undefined;
  const file = db.fileProblem ? ` (${db.fileProblem.replace(/ \(in [^)]*\)/, '')})` : '';
  const details = (said?: string) => `${MACHINE_IGNORED}. The password is ${sourceWords(db.source)}${file}.${said ? ` PostgreSQL said: ${said}` : ''}`;
  switch (r.state) {
    case 'ok':
      return fit(`The office logs in to PostgreSQL at ${where(db)} as ${db.user}, but that role can’t create the app’s database and role (it needs superuser, or CREATEDB and CREATEROLE). ${ONLY_THE_PM}`, details());
    case 'refused':
      return fit(`The office can’t log in to PostgreSQL at ${where(db)} as ${db.user}: the server refused it. ${ONLY_THE_PM}`, details(r.said.slice(0, 160)));
    case 'unreachable':
      return fit(`The office can’t reach PostgreSQL at ${where(db)}: is it running there? ${ONLY_THE_PM}`, details(r.said.slice(0, 160)));
    default:
      return undefined;
  }
}

/**
 * After a failed start: when it failed at the database or said a login trouble, one test login and the
 * office's words for it; undefined when the login is fine or the failure has nothing to do with the database.
 */
export async function diagnoseDbFailure(o: { db: DbCredential; atDatabase: boolean; said: string; psql?: Psql }): Promise<string | undefined> {
  return (await diagnoseDbLogin(o))?.words;
}

/**
 * diagnoseDbFailure, with what the test login found. When the office couldn't test its login (no psql here, PostgreSQL
 * in a container, an answer it doesn't know) mxcli's own first line stays, with one sentence that the office couldn't
 * test and that the machine's settings don't count: no "only the Project Manager" for a failure that may be something
 * else entirely (a database in use), and no blocker card (loginError).
 */
export async function diagnoseDbLogin(o: { db: DbCredential; atDatabase: boolean; said: string; psql?: Psql }): Promise<{ words: string; login: DbLogin } | undefined> {
  if (!o.atDatabase && !DB_LOGIN_TROUBLE.test(o.said)) return undefined;
  const login = await testDbLogin(o.db, o.psql ?? quickPsql).catch((err: Error): DbLogin => ({ state: 'other', said: err.message }));
  const words = dbLoginWords(login, o.db);
  if (words) return { words, login };
  if (login.state !== 'no-psql' && login.state !== 'other') return undefined;
  const first = o.said.split(/\r?\n/)[0]?.trim() || 'the app start failed at the database';
  const note = `(The office couldn’t test its own login to PostgreSQL at ${where(o.db)} as ${o.db.user}: ${login.said.slice(0, 80)}. ${MACHINE_IGNORED}.)`;
  const room = Math.max(40, WORDS_MAX - note.length - 1);
  return { words: `${first.length <= room ? first : `${first.slice(0, room - 1)}…`} ${note}`, login };
}

/**
 * A start's error that carries the office's words for its own login failing, as its own test found it: refused,
 * nothing answering, or a role that can't make databases. What raises the office-owned db-login blocker (blockers/);
 * not when psql is missing or the test couldn't tell, since the office's own re-test couldn't pass then either.
 */
export class DbLoginError extends Error {
  readonly dbLogin = true;
  /** Whether `db` is the login this start tried (a closure, so the password is never a property anyone prints). */
  readonly sameLogin: (db: DbConn) => boolean;
  constructor(
    words: string,
    readonly state: DbLogin['state'],
    tried?: DbConn,
  ) {
    super(words);
    this.sameLogin = (db) => !tried || (db.host === tried.host && db.port === tried.port && db.user === tried.user && db.password === tried.password);
  }
}

export const isDbLoginFailure = (err: unknown): err is DbLoginError => !!err && (err as { dbLogin?: unknown }).dbLogin === true;

/** The error a failed start throws once the office's words replace mxcli's; `tried` is the login it used. */
export const loginError = (words: string, login: DbLogin, tried?: DbConn): Error => (login.state === 'refused' || login.state === 'unreachable' || login.state === 'ok' ? new DbLoginError(words, login.state, tried) : new Error(words));

/** What an agent hears when its start failed with a login that was changed while it built. */
export const LOGIN_CHANGED = 'The office’s PostgreSQL login was changed while this start was building (in 🔌 Connections, live-app.json or the environment), and the start used the old one. Start the app again (office-app start): it uses the new login.';

/**
 * A start's login failure checked against the login in use `now`: a start that was building when the Project Manager
 * saved a new login fails with the old one, and that must not raise the blocker card again ("fixed, but it says it
 * failed again"). Such a failure becomes a plain error that says to start again; anything else is returned as it was.
 */
export const staleLoginError = (err: unknown, now: DbConn): unknown => (isDbLoginFailure(err) && !err.sameLogin(now) ? new Error(LOGIN_CHANGED) : err);
