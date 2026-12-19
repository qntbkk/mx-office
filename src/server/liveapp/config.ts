// How the office runs floors' live apps: which mxcli, which ports it may hand out, and the PostgreSQL
// the apps keep their data in. Environment variables win over <data dir>/live-app.json, which wins
// over the defaults, so a laptop needs nothing set and a server can be told everything once. The database
// password a person saves in 🔌 Connections › PostgreSQL (live apps) beats them all (`useSavedDb`), and the config says
// where its password came from and what was wrong with live-app.json, so a failed login can say so instead
// of the office quietly using the built-in default (app-instance/db-diagnose.ts, first-run's postgres row).

import os from 'node:os';
import path from 'node:path';
import { officeSettings } from '../connections/store.js';
import { handEditedObject } from '../durable/hand-edited.js';
import { officeMxcli } from '../wizard/config.js';

export interface LiveAppConfig {
  /** The mxcli to run (a name on PATH, or a path): the one picked in 🔌 Connections › Folders › mxcli (or first-run setup), else AGENT_OFFICE_LIVE_MXCLI, live-app.json, else the rest of the office's own (wizard/config.ts officeMxcli: AGENT_OFFICE_MXCLI, the workspace's), else `mxcli` on PATH. */
  mxcli: string;
  /** The ports apps may take, both ends included. Each app needs three: the app's, its admin API's and mxbuild's. */
  ports: { from: number; to: number };
  db: { host: string; port: number; user: string; password: string };
  /** Where db.password came from (undefined in a config a test makes up: as 'default'). */
  dbSource?: DbPasswordSource;
  /** What was wrong with live-app.json, when it is there but couldn't be used (never its text): its settings were all ignored. */
  fileProblem?: string;
  /** How often (ms) a running app's branch is asked about on GitHub (git ls-remote). 0 turns auto-refresh off. */
  pollMs: number;
  /** How long (ms) a start may take before it counts as failed: a cold start bundles the web client. */
  readyTimeoutMs: number;
  /** Whether projects' live apps may use hot reload: on by default, each project can turn it off (liveapp/prefs.ts); false (AGENT_OFFICE_LIVE_HOT_RELOAD=0, live-app.json "hotReload": false) turns it off for every project. */
  hotReload: boolean;
}

/** Where the live apps' database password came from: 🔌 Connections › PostgreSQL (live apps), AGENT_OFFICE_LIVE_DB_PASSWORD, live-app.json, or the built-in default. */
export type DbPasswordSource = 'connections' | 'env' | 'file' | 'default';

export const LIVE_APP_DEFAULTS: LiveAppConfig = {
  mxcli: 'mxcli',
  ports: { from: 8110, to: 8199 },
  db: { host: '127.0.0.1', port: 5432, user: 'postgres', password: 'postgres' },
  dbSource: 'default',
  pollMs: 60_000,
  readyTimeoutMs: 8 * 60_000,
  hotReload: true,
};

/** "8110-8199" (or "8110") as a range; undefined when it isn't one. */
export function parseRange(s: string | undefined): { from: number; to: number } | undefined {
  const m = /^\s*(\d{2,5})\s*(?:-\s*(\d{2,5}))?\s*$/.exec(s ?? '');
  if (!m) return undefined;
  const from = Number(m[1]);
  const to = Number(m[2] ?? m[1]);
  return from >= 1024 && to <= 65535 && from <= to ? { from, to } : undefined;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const flag = (v: string | undefined): boolean | undefined => (v === undefined || v === '' ? undefined : /^(1|true|yes|on)$/i.test(v.trim()));
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** What 🔌 Connections › PostgreSQL (live apps) has saved: host ("host:port"), user and password, each only when set. */
export type SavedDb = () => { host?: string; user?: string; password?: string } | undefined;
let savedDb: SavedDb | undefined;
/** Registers where Connections keeps the database login (its card's module does, once); undefined forgets it (tests). */
export function useSavedDb(fn: SavedDb | undefined): void {
  savedDb = fn;
}

/** live-app.json problems already said on the office's console (each once, not at every read). */
const said = new Set<string>();

/**
 * The live apps' settings: AGENT_OFFICE_LIVE_* from `env`, then `live-app.json` in the office's data
 * folder ({ "mxcli", "ports": "8110-8199", "dbHost": "127.0.0.1:5432", "dbUser", "dbPassword", "pollSeconds", "hotReload" }),
 * with the database login saved in 🔌 Connections › PostgreSQL (live apps) (`useSavedDb`) before both. The file may start with a byte order
 * mark (Windows PowerShell 5.1 writes one); one that can't be used is `fileProblem`, said once on the console, and `dbSource`
 * says which of Connections, the environment, the file or the default the password is.
 * mxcli is the one picked in 🔌 Connections › Folders › mxcli first (the office's one setting for it); with none there, AGENT_OFFICE_LIVE_MXCLI,
 * live-app.json, then the office's own (AGENT_OFFICE_MXCLI, the workspace's under `home`)
 * before a bare `mxcli` on PATH, so how the office was started never changes which mxcli runs the apps.
 */
export function liveAppConfig(dataDir: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): LiveAppConfig {
  // No file is the usual case; one that is there but won't parse (a byte order mark is skipped) is said, never quietly the defaults.
  const read = handEditedObject(path.join(dataDir, 'live-app.json'));
  const file = read.value;
  const fileProblem = read.problem ? `${read.problem} (in ${dataDir}): its settings are ignored` : undefined;
  if (fileProblem && !said.has(fileProblem)) {
    said.add(fileProblem);
    console.warn(`agent-office: ${fileProblem}`);
  }
  let saved: ReturnType<SavedDb>;
  try {
    saved = savedDb?.();
  } catch {
    saved = undefined;
  }
  const d = LIVE_APP_DEFAULTS;
  const hostPort = text(saved?.host) ?? text(env.AGENT_OFFICE_LIVE_DB_HOST) ?? text(file.dbHost) ?? `${d.db.host}:${d.db.port}`;
  const [host, port] = splitHost(hostPort, d.db.port);
  const pollS = num(env.AGENT_OFFICE_LIVE_POLL_SECONDS) ?? num(file.pollSeconds);
  // The password's sources in order; an empty AGENT_OFFICE_LIVE_DB_PASSWORD counts as not set.
  const passwords: [DbPasswordSource, string | undefined][] = [
    ['connections', text(saved?.password)],
    ['env', text(env.AGENT_OFFICE_LIVE_DB_PASSWORD)],
    ['file', text(file.dbPassword)],
  ];
  const [dbSource, password] = (passwords.find(([, v]) => v !== undefined) as [DbPasswordSource, string] | undefined) ?? (['default', d.db.password] as const);
  return {
    // The saved setting first, as officeMxcli has it: what an admin picks in Connections is what runs, whatever the office was started with.
    mxcli: text(officeSettings().mxcliPath) ?? text(env.AGENT_OFFICE_LIVE_MXCLI) ?? text(file.mxcli) ?? officeMxcli(env, home)?.path ?? d.mxcli,
    ports: parseRange(env.AGENT_OFFICE_LIVE_PORTS) ?? parseRange(text(file.ports)) ?? d.ports,
    db: {
      host,
      port,
      user: text(saved?.user) ?? text(env.AGENT_OFFICE_LIVE_DB_USER) ?? text(file.dbUser) ?? d.db.user,
      password,
    },
    dbSource,
    ...(fileProblem ? { fileProblem } : {}),
    pollMs: pollS === undefined ? d.pollMs : pollS * 1000,
    hotReload: flag(env.AGENT_OFFICE_LIVE_HOT_RELOAD) ?? (typeof file.hotReload === 'boolean' ? file.hotReload : d.hotReload),
    readyTimeoutMs: (num(env.AGENT_OFFICE_LIVE_READY_SECONDS) ?? num(file.readySeconds) ?? d.readyTimeoutMs / 1000) * 1000,
  };
}

/** "db.example:5433" → ["db.example", 5433]; "[::1]:5432" keeps its brackets off; no port → `fallback`. */
export function splitHost(s: string, fallback: number): [string, number] {
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(s) ?? /^([^:]+)(?::(\d+))?$/.exec(s);
  if (!m) return [s, fallback];
  return [m[1], m[2] ? Number(m[2]) : fallback];
}

/** The database a floor's app keeps its data in: its id, made safe for PostgreSQL, and "_live". */
export function databaseName(floorId: string): string {
  const base = floorId.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'floor';
  return `${/^[a-z_]/.test(base) ? base : `f_${base}`}_live`.slice(0, 63);
}
