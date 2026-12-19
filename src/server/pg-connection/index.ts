// 🐘 PostgreSQL (live apps), a section of 🔌 Connections (shared/pg-connection.ts, the page's ui/pg-connection/): the
// login the live apps and every app instance the office starts for itself or its agents use. The host, port and user
// are office settings (`liveDb`, none of it secret); the password is the vault's `postgres` credential, encrypted like
// the others (connections/vault.ts) and never sent back out. `installPgConnection` hands liveAppConfig what is saved
// (`useSavedDb`), read at every call, so a save counts at the next start without a restart: Connections beats
// AGENT_OFFICE_LIVE_DB_*, which beats live-app.json, which beats the default. Test login is one psql login with the
// login in use now (app-instance/db-diagnose.ts testDbLogin), kept in memory with a keyed fingerprint of that login so
// a changed one shows as untested (never on disk: see CHECK_KEY); the office-owned blocker (blockers/) uses the same test. Saves are audited without the value.

import { createHmac, randomBytes } from 'node:crypto';
import { audit, human } from '../audit/index.js';
import { canMakeDatabases, testDbLogin, type DbLogin } from '../app-instance/db-diagnose.js';
import { maskPassword, type Psql } from '../app-instance/db.js';
import { connectionsVault, officeSettings, storedSecret, updateOfficeSettings } from '../connections/store.js';
import { liveAppConfig, useSavedDb, type LiveAppConfig } from '../liveapp/config.js';
import { cleanPgHost, cleanPgPort, cleanPgUser, PG_DEFAULT, PG_SOURCE_TEXT, pgWhere, type PgConnectionView, type PgLoginCheck } from '../../shared/pg-connection.js';

const target = { kind: 'setting', id: 'credential:postgres', label: 'PostgreSQL (live apps)' } as const;

/** What is saved, for liveAppConfig: host ("host:port"), user and password, each only when saved. */
export function savedLogin(): { host?: string; user?: string; password?: string } | undefined {
  const s = officeSettings().liveDb;
  const password = storedSecret('postgres');
  if (!s?.host && !s?.user && !password) return undefined;
  return { ...(s?.host ? { host: pgWhere(s.host, s.port ?? PG_DEFAULT.port) } : {}), ...(s?.user ? { user: s.user } : {}), ...(password ? { password } : {}) };
}

/** At start (connections/index.ts startConnections): liveAppConfig reads what is saved here first. */
export function installPgConnection(): void {
  useSavedDb(savedLogin);
}

/** The login in use, as one string to fingerprint: a Test login is shown only while host, port, user and password are the same. */
const loginKey = (c: LiveAppConfig) => `${c.db.host}:${c.db.port}|${c.db.user}|${c.db.password}`;

// The last Test login is kept in memory only, never in credentials.json beside the token checks: a database password is
// often short, and a plain hash of host, port, user and password on disk would give it away in a few guesses (an offline
// oracle that undoes the vault's encryption, and one that would put an env-only password on disk). The fingerprint is an
// HMAC under a key made at start and never written anywhere, so even this process's memory holds nothing to guess
// against without it. A restart shows "Not tested" until the next test, which is cheap.
const CHECK_KEY = randomBytes(32);
const checkFp = (c: LiveAppConfig) => createHmac('sha256', CHECK_KEY).update(loginKey(c)).digest('hex');
let memo: (PgLoginCheck & { fp: string }) | undefined;

function lastCheck(c: LiveAppConfig): PgLoginCheck | undefined {
  if (!memo || memo.fp !== checkFp(c)) return undefined;
  const { fp: _fp, ...check } = memo;
  return check;
}

function keepCheck(c: LiveAppConfig, check: PgLoginCheck) {
  memo = { ...check, fp: checkFp(c) };
}

/** A Test login's sentence for the Project Manager (never the password: psql's own words are masked too). */
export function checkWords(r: DbLogin, c: LiveAppConfig, now = Date.now()): PgLoginCheck {
  const where = pgWhere(c.db.host, c.db.port);
  const said = r.state === 'ok' ? '' : maskPassword(r.said, c.db.password).slice(0, 160);
  const from = `The password is ${PG_SOURCE_TEXT[c.dbSource ?? 'default']}${c.fileProblem ? ` (${c.fileProblem})` : ''}.`;
  if (r.state === 'ok') {
    const ok = canMakeDatabases(r);
    const role = r.superuser ? 'a superuser' : r.createdb && r.createrole ? 'CREATEDB and CREATEROLE' : 'no right to create databases and roles';
    return ok
      ? { at: now, ok, state: 'ok', text: `Logged in to ${where} as ${c.db.user} (${role}): app starts can make their databases.` }
      : { at: now, ok, state: 'weak', text: `Logged in to ${where} as ${c.db.user}, but that role has ${role}: app starts need a superuser, or CREATEDB and CREATEROLE.` };
  }
  if (r.state === 'refused') return { at: now, ok: false, state: 'refused', text: `PostgreSQL at ${where} refused ${c.db.user} (${said}). ${from}` };
  if (r.state === 'unreachable') return { at: now, ok: false, state: 'unreachable', text: `Nothing answered at ${where} (${said}): is PostgreSQL running there?` };
  if (r.state === 'no-psql') return { at: now, ok: false, state: 'no-psql', text: `The office has no psql to test with (${said}): install PostgreSQL’s command-line tools, or set AGENT_OFFICE_LIVE_PG_BIN.` };
  return { at: now, ok: false, state: 'other', text: `The test couldn’t tell (${said}). ${from}` };
}

/** The psql Test login runs (tests hand in a fake; undefined is the real one, app-instance/db-diagnose.ts quickPsql). */
let psqlFor: Psql | undefined;
export function usePgPsql(p: Psql | undefined): void {
  psqlFor = p;
}

/** Test login: one psql login with the login in use now, kept with it. */
export async function testPgLogin(dataDir: string, psql: Psql | undefined = psqlFor): Promise<PgLoginCheck> {
  const c = liveAppConfig(dataDir);
  const r = await testDbLogin(c.db, psql).catch((err: Error): DbLogin => ({ state: 'other', said: err.message }));
  const check = checkWords(r, c);
  keepCheck(c, check);
  return check;
}

/** What the section shows: the login in use, where its password comes from, what is saved here (never a password). */
export function pgConnectionView(dataDir: string): PgConnectionView {
  const c = liveAppConfig(dataDir);
  const s = officeSettings().liveDb;
  const entry = connectionsVault()?.entry('postgres');
  const source = c.dbSource ?? 'default';
  const check = lastCheck(c);
  return {
    host: c.db.host,
    port: c.db.port,
    user: c.db.user,
    source,
    sourceText: PG_SOURCE_TEXT[source],
    ...(c.fileProblem ? { fileProblem: c.fileProblem } : {}),
    saved: { ...(s?.host ? { host: s.host } : {}), ...(s?.port ? { port: s.port } : {}), ...(s?.user ? { user: s.user } : {}), password: !!entry && !entry.unreadable, ...(s?.at || entry ? { at: Math.max(s?.at ?? 0, entry?.savedAt ?? 0) } : {}), ...(s?.by || entry ? { by: s?.by ?? entry?.savedBy } : {}) },
    ...(entry?.unreadable ? { unreadable: true } : {}),
    ...(check ? { check } : {}),
  };
}

export interface PgChange {
  host?: unknown;
  port?: unknown;
  user?: unknown;
  /** A new password; empty or absent keeps the saved one. */
  password?: unknown;
}

type Who = { name: string; id?: string };

/** An admin's save (the route checked who): host, port and user as settings, a new password into the vault. Returns why it couldn't. */
export async function savePgConnection(change: PgChange, who: Who): Promise<string | undefined> {
  const host = cleanPgHost(change.host);
  if (!host) return 'The host: a name or an address (127.0.0.1, db.example.com), with no user, password or port in it';
  const port = cleanPgPort(change.port ?? PG_DEFAULT.port);
  if (!port) return 'The port: a number from 1 to 65535 (PostgreSQL’s is usually 5432)';
  const user = cleanPgUser(change.user);
  if (!user) return 'The user: a PostgreSQL role name, with no spaces or quotes';
  const password = typeof change.password === 'string' ? change.password : '';
  if (/[\r\n]/.test(password)) return 'The password has a line break in it: paste just the password';
  if (password.length > 1024) return 'That password is too long';
  if (password && password.trim() !== password) return 'The password starts or ends with a space, which the vault can’t keep: change it in PostgreSQL, or ask the office’s maintainer';
  const vault = connectionsVault();
  const had = !!storedSecret('postgres');
  if (password) {
    if (!vault) return 'Connections isn’t open in this office';
    try {
      await vault.set('postgres', password, who.name);
    } catch (err) {
      return (err as Error).message;
    }
  }
  const before = officeSettings().liveDb;
  updateOfficeSettings({ liveDb: { host, port, user, at: Date.now(), by: who.name } });
  const change_ = password ? (had ? 'replaced' : 'added') : had ? 'kept' : 'none';
  audit.record({
    actor: human(who.name, who.id),
    action: 'connections.change',
    target,
    summary: `${who.name} saved the live apps’ PostgreSQL login: ${pgWhere(host, port)} as ${user}${password ? (had ? ', with a new password' : ', with a password') : had ? ' (the saved password kept)' : ' (no password saved here)'}`,
    details: { credential: 'postgres', change: change_, before: before ? { host: before.host, port: before.port, user: before.user } : undefined, after: { host, port, user } },
    severity: 'notice',
  });
  return undefined;
}

/** Forget what is saved here: the office goes back to AGENT_OFFICE_LIVE_DB_*, live-app.json or the default. */
export function removePgConnection(who: Who): string | undefined {
  const had = !!officeSettings().liveDb || !!connectionsVault()?.entry('postgres');
  if (!had) return 'Nothing saved to remove';
  connectionsVault()?.remove('postgres');
  memo = undefined;
  updateOfficeSettings({ liveDb: undefined });
  audit.record({ actor: human(who.name, who.id), action: 'connections.change', target, summary: `${who.name} removed the live apps’ PostgreSQL login from Connections: the office uses AGENT_OFFICE_LIVE_DB_*, live-app.json or the default again`, details: { credential: 'postgres', change: 'removed' }, severity: 'notice' });
  return undefined;
}
