// 🐘 PostgreSQL (live apps) in 🔌 Connections (server/pg-connection/, ui/pg-connection/): the host, port and user the
// live apps and every app instance the office starts for itself or its agents log in with, the password kept in the
// office's encrypted vault (credential `postgres`), Test login (one psql login asking what the role may do) and which
// source the office uses now. What is saved here beats AGENT_OFFICE_LIVE_DB_*, which beats live-app.json, which beats
// the built-in default. Pure, no Node imports: the page and the server both use it. Nothing here ever holds a password.

/** Where the password the office uses now comes from (liveapp/config.ts `dbSource`). */
export type PgSource = 'connections' | 'env' | 'file' | 'default';

/** What a Test login found: logged in and may make the apps' databases, logged in without that right, or not logged in. */
export type PgCheckState = 'ok' | 'weak' | 'refused' | 'unreachable' | 'no-psql' | 'other';

export interface PgLoginCheck {
  at: number;
  ok: boolean;
  state: PgCheckState;
  /** One sentence for the Project Manager: never the password. */
  text: string;
}

export interface PgConnectionView {
  /** What the office logs in with now, whatever its source (never the password). */
  host: string;
  port: number;
  user: string;
  source: PgSource;
  /** "saved here in Connections", "AGENT_OFFICE_LIVE_DB_PASSWORD in the office's environment", … */
  sourceText: string;
  /** What was wrong with live-app.json, when it is there but couldn't be used (its settings are all ignored). */
  fileProblem?: string;
  /** What is saved here: each field only when saved, and whether a password is (never which). */
  saved: { host?: string; port?: number; user?: string; password: boolean; at?: number; by?: string };
  /** The saved password can't be decrypted here (another Windows user's, another machine's): save it again. */
  unreadable?: boolean;
  /** The last Test login of the login in use now; absent when it changed since. */
  check?: PgLoginCheck;
}

export const PG_SOURCE_TEXT: Record<PgSource, string> = {
  connections: 'saved here in Connections',
  env: 'AGENT_OFFICE_LIVE_DB_PASSWORD in the office’s environment',
  file: 'live-app.json in the office’s data folder',
  default: 'the built-in default (postgres), as nothing else is set',
};

export const PG_DEFAULT = { host: '127.0.0.1', port: 5432, user: 'postgres' } as const;

/** A host name or address as typed ("db.example", "127.0.0.1", "[::1]"): its brackets off; undefined when it isn't one (a port after one colon belongs in the port field). */
export function cleanPgHost(v: unknown): string | undefined {
  const s = typeof v === 'string' ? v.trim().replace(/^\[(.*)\]$/, '$1') : '';
  return s && s.length <= 253 && /^[A-Za-z0-9._:-]+$/.test(s) && !/^[.-]/.test(s) && (!s.includes(':') || /:.*:/.test(s)) ? s : undefined;
}

/** A TCP port, 1–65535. */
export function cleanPgPort(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : undefined;
}

/** A role name: no spaces or quotes, at most 63 characters (PostgreSQL's limit). */
export function cleanPgUser(v: unknown): string | undefined {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && s.length <= 63 && /^[A-Za-z0-9_.@$-]+$/.test(s) ? s : undefined;
}

/** "host:port", with brackets round an IPv6 address. */
export const pgWhere = (host: string, port: number) => `${host.includes(':') ? `[${host}]` : host}:${port}`;
