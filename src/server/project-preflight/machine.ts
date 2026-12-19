// The project machine check's deps on the real machine (PreflightDeps for ./checks.ts): programs found with
// fs/promises and run off the event loop, the floor's toolkit.env laid over the office's environment (JAVA_HOME,
// PYTHON, MXTK_ROOT), the Playwright cache read, psql with the Live app's login (its password in psql's environment
// only), Git Bash as the wizard runs it, and first-run's own rows. A test office never probes the machine: it gets
// a scripted one, all green, or with AGENT_OFFICE_FAKE_SETUP=1 the same fresh laptop first-run's fakes show (a
// Store python stub, PostgreSQL refusing the login), so its page can be photographed.

import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { Ctx } from '../office/context.js';
import type { PrereqResult } from '../../shared/first-run.js';
import { execFileOffP, type OffError } from '../offloop/exec.js';
import { checkOne, exists, findOnPath, reachable } from '../first-run/checks.js';
import { prereqDeps } from '../first-run/index.js';
import { realPsql } from '../app-instance/db.js';
import { liveAppConfig } from '../liveapp/config.js';
import { wizardConfig } from '../wizard/config.js';
import { withFloorToolkitEnv } from '../toolkit-env.js';
import { toolkitDirFor } from '../toolkit-pin/index.js';
import { testModeOf } from '../testmode.js';
import type { PreflightDeps } from './checks.js';

let pw: { build?: string; version?: string } | undefined;

/** The chromium-headless-shell build the office's playwright-core expects (its browsers.json), read once. */
export function officePlaywright(): { build?: string; version?: string } {
  if (pw) return pw;
  try {
    const req = createRequire(import.meta.url);
    const pkg = req.resolve('playwright-core/package.json');
    const version = (JSON.parse(readFileSync(pkg, 'utf8')) as { version?: string }).version;
    const list = (JSON.parse(readFileSync(path.join(path.dirname(pkg), 'browsers.json'), 'utf8')) as { browsers?: { name: string; revision: string }[] }).browsers ?? [];
    pw = { build: list.find((b) => b.name === 'chromium-headless-shell')?.revision ?? list.find((b) => b.name === 'chromium')?.revision, version };
  } catch {
    pw = {};
  }
  return pw;
}

/** The Playwright cache's browser folders: PLAYWRIGHT_BROWSERS_PATH, else where Playwright puts them on this platform. */
export async function playwrightBrowsers(env: NodeJS.ProcessEnv = process.env, platform = process.platform): Promise<{ root?: string; builds: string[] }> {
  const home = env.HOME ?? env.USERPROFILE ?? os.homedir();
  const roots = [env.PLAYWRIGHT_BROWSERS_PATH, platform === 'win32' && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'ms-playwright') : undefined, platform === 'darwin' ? path.join(home, 'Library', 'Caches', 'ms-playwright') : path.join(home, '.cache', 'ms-playwright')].filter((x): x is string => !!x && x !== '0');
  for (const root of roots) {
    const names = await readdir(root).catch(() => undefined);
    if (names) return { root, builds: names.filter((n) => /^[a-z_-]+-\d+$/.test(n)).sort() };
  }
  return { root: roots[0], builds: [] };
}

/** Runs `file` off the event loop, its output and exit code (a .cmd through cmd.exe, as first-run's runOff). */
export async function runProgram(file: string, args: string[], o: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}) {
  const shim = /\.(cmd|bat)$/i.test(file);
  const quote = (a: string) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a);
  const [cmd, argv, verbatim] = shim ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[quote(file), ...args.map(quote)].join(' ')}"`], true] : [file, args, false];
  try {
    const r = await execFileOffP(cmd, argv, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs ?? 20_000, windowsHide: true, windowsVerbatimArguments: verbatim, maxBuffer: 4 * 1024 * 1024 });
    return { code: 0, out: `${r.stdout}${r.stderr}`.trim() };
  } catch (err) {
    const e = err as OffError;
    if (e.code === 'ENOENT') return { code: 127, out: '' };
    return { code: typeof e.code === 'number' ? e.code : 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || e.message };
  }
}

/** The real machine's deps for the project in `dir`. */
export function machinePreflightDeps(ctx: Ctx, dir: string): PreflightDeps {
  const env = withFloorToolkitEnv(dir, { ...process.env });
  const sep = process.platform === 'win32' ? ';' : ':';
  return {
    platform: process.platform,
    env,
    find: (cmd, dirs) => findOnPath(cmd, dirs ? { PATH: dirs.join(sep), PATHEXT: env.PATHEXT } : env),
    run: (file, args, o) => runProgram(file, args, { ...o, env: o?.env ?? env }),
    exists,
    browsers: () => playwrightBrowsers(env),
    playwright: officePlaywright,
    db: () => liveAppConfig(ctx.cfg.dataDir).db,
    reach: reachable,
    psql: realPsql,
    bash: () => wizardConfig().bash,
    async toolkitDir() {
      if (env.MXTK_ROOT && (await exists(env.MXTK_ROOT))) return env.MXTK_ROOT;
      return (await toolkitDirFor(dir).catch(() => undefined))?.dir;
    },
    prereq: (id) => checkOne(prereqDeps(ctx), id),
  };
}

const ok = (id: string, text: string): PrereqResult => ({ id: id as PrereqResult['id'], status: 'ok', text });

/** A test office's scripted machine: everything there, or (`fresh`) the laptop first-run's fakes show. */
export function scriptedPreflightDeps(fresh: boolean): PreflightDeps {
  const programs: Record<string, string> = { java: 'C:/jdk-21/bin/java.exe', python3: fresh ? 'C:/Users/pat/AppData/Local/Microsoft/WindowsApps/python3.exe' : 'C:/Python312/python3.exe', python: fresh ? 'C:/Users/pat/AppData/Local/Microsoft/WindowsApps/python.exe' : 'C:/Python312/python.exe' };
  return {
    platform: 'win32',
    env: { JAVA_HOME: 'C:/jdk-21' },
    find: async (cmd) => programs[cmd],
    async run(file, args) {
      if (/java/.test(file)) return { code: 0, out: 'openjdk version "21.0.5" 2024-10-15 LTS' };
      if (/python/.test(file)) return { code: 0, out: '3.12.7' };
      if (args[0]?.endsWith('doctor.sh')) return { code: 0, out: 'Platform\n  ok    Windows (Git Bash)\n\nVerdict\n  Ready.' };
      return { code: 127, out: '' };
    },
    exists: async () => true,
    browsers: async () => ({ root: 'C:/Users/pat/AppData/Local/ms-playwright', builds: ['chromium_headless_shell-1243'] }),
    playwright: () => ({ build: '1243', version: '1.63.0' }),
    db: () => ({ host: '127.0.0.1', port: 5432, user: 'postgres', password: 'scripted-only' }),
    reach: async () => true,
    psql: async () => {
      if (fresh) throw new Error('psql: FATAL:  password authentication failed for user "postgres"');
      return '1\n';
    },
    bash: () => 'C:/Program Files/Git/bin/bash.exe',
    toolkitDir: async () => 'C:/mx-office/mendix-toolkit',
    prereq: async (id) => ok(id, id === 'jq' ? 'jq at C:/tools/jq.exe' : 'mxcli v0.31.0'),
  };
}

const on = (v: string | undefined) => !!v && v !== '0';

/** The deps a check uses: a test office's scripted machine, or this one. */
export function preflightDepsFor(ctx: Ctx, dir: string): PreflightDeps {
  if (testModeOf(dir).on) return scriptedPreflightDeps(on(process.env.AGENT_OFFICE_FAKE_SETUP));
  return machinePreflightDeps(ctx, dir);
}
