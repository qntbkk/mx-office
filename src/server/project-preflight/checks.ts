// The project machine check's rows (shared/project-preflight.ts says what each is for): Java and Python 3 executed,
// the Playwright browser build looked for in its cache, PostgreSQL logged in to with the Live app's own login, Git
// Bash, jq and mxcli as first-run setup checks them (so their 🔧 Fix is first-run's), and the toolkit's
// `bin/doctor.sh --quick <project>` run and read. Everything it touches comes in through PreflightDeps, so the tests
// run it against fakes and faked executables. Nothing secret is ever put in a row: the database password goes to psql
// in its environment only, and what psql says back is redacted.

import path from 'node:path';
import { FIX_FOR } from '../../shared/first-run-fix.js';
import type { PrereqId, PrereqResult } from '../../shared/first-run.js';
import { isStoreStub, javaVersion, MACHINE_LABEL, parseDoctor, python3Version, type MachineRow } from '../../shared/project-preflight.js';
import type { Ran } from '../first-run/checks.js';
import { redactor } from '../wizard/admin-token.js';

export interface DbLogin {
  host: string;
  port: number;
  user: string;
  password: string;
}

export interface PreflightDeps {
  platform: NodeJS.Platform;
  /** The office's environment with the floor's toolkit.env laid over it (JAVA_HOME, PYTHON, MXTK_ROOT…). */
  env: NodeJS.ProcessEnv;
  /** A program on PATH (or in `dirs` only, when given), with PATHEXT on Windows; undefined when it isn't there. */
  find(cmd: string, dirs?: string[]): Promise<string | undefined>;
  /** Runs a program and gives back its exit code and output (stdout and stderr). */
  run(file: string, args: string[], o?: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv }): Promise<Ran>;
  exists(p: string): Promise<boolean>;
  /** The Playwright browser builds in the cache (folder names like chromium_headless_shell-1243) and the cache's folder. */
  browsers(): Promise<{ root?: string; builds: string[] }>;
  /** The build the office's playwright-core expects, and its version (for the install command). */
  playwright(): { build?: string; version?: string };
  /** The Live app's database login. */
  db(): DbLogin;
  reach(host: string, port: number, ms: number): Promise<boolean>;
  /** Runs one statement with psql as `db` (PGPASSWORD in its environment only); rejects with what psql said. */
  psql(sql: string, db: DbLogin): Promise<string>;
  /** Git Bash (or bash), as the wizard runs the toolkit's scripts. */
  bash(): string;
  /** The toolkit the project runs on (its pin, or the office's), undefined when there is none. */
  toolkitDir(): Promise<string | undefined>;
  /** First-run setup's own check of a row (gitbash, jq, mxcli), so its 🔧 Fix applies. */
  prereq(id: PrereqId): Promise<PrereqResult>;
}

export interface ProjectFacts {
  dir: string;
  /** PROJECT.md with a Decisions register. */
  toolkit: boolean;
  /** An .mpr somewhere in the checkout (a Mendix app), or a toolkit project. */
  mendix: boolean;
}

const firstLine = (s: string) => s.split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';
const pathFor = (d: Pick<PreflightDeps, 'platform'>) => (d.platform === 'win32' ? path.win32 : path.posix);
const row = (id: string, status: MachineRow['status'], text: string, more: Partial<MachineRow> = {}): MachineRow => ({ id, label: MACHINE_LABEL[id] ?? id, status, text, ...more });

/** Java, executed: the toolkit's JAVA_HOME (toolkit.env), the office's, else java on PATH. */
export async function checkJava(d: PreflightDeps): Promise<MachineRow> {
  const home = d.env.JAVA_HOME?.trim();
  const where = home ? `JAVA_HOME=${home}` : 'PATH';
  const exe = home ? await d.find('java', [pathFor(d).join(home, 'bin')]) : await d.find('java');
  const fix = 'Install a JDK 21 (Eclipse Temurin, or the one Studio Pro ships) and set JAVA_HOME to it in the project’s .claude/toolkit.env (or the office’s environment).';
  if (!exe) return row('java', 'fail', home ? `No java in JAVA_HOME’s bin folder (JAVA_HOME=${home})` : 'No java on PATH and no JAVA_HOME', { fix });
  const r = await d.run(exe, ['-version']);
  const v = javaVersion(r.out);
  if (r.code !== 0 || !v) return row('java', 'fail', `${exe} didn’t run (${firstLine(r.out).slice(0, 160) || `exit ${r.code}`})`, { fix });
  return row('java', 'ok', `${v.line} (${where})`);
}

/**
 * Python 3, executed, as the toolkit's scripts find it (project-bin/_common.sh and exec.sh try `$PYTHON python3 python
 * py` in turn): PYTHON first, then the names on PATH; the Store's stubs never count. A PYTHON that doesn't work while a
 * name on PATH does is a warning naming it, not a red row: the toolkit falls back the same way.
 */
export async function checkPython(d: PreflightDeps): Promise<MachineRow> {
  const fix = d.platform === 'win32' ? 'Install Python 3 from python.org (tick “Add to PATH”) and put it before …\\Microsoft\\WindowsApps on the user PATH, or turn off the python App execution aliases in Windows Settings; or set PYTHON in the project’s .claude/toolkit.env.' : 'Install Python 3 (brew install python, or your package manager), or set PYTHON in the project’s .claude/toolkit.env.';
  const named = d.env.PYTHON?.trim();
  const tried: string[] = [];
  let namedFailed = false;
  for (const cmd of [...new Set([...(named ? [named] : []), 'python3', 'python', 'py'])]) {
    const isNamed = cmd === named;
    const exe = /[\\/]/.test(cmd) ? ((await d.exists(cmd)) ? cmd : undefined) : await d.find(cmd);
    if (!exe) {
      if (isNamed) {
        namedFailed = true;
        tried.push(`PYTHON=${named} isn’t there`);
      }
      continue;
    }
    if (isStoreStub(exe)) {
      namedFailed ||= isNamed;
      tried.push(`${cmd} is the Microsoft Store stub (${exe})`);
      continue;
    }
    const r = await d.run(exe, ['-c', 'import sys; print(sys.version.split()[0])']);
    const v = r.code === 0 ? python3Version(r.out) : undefined;
    if (v && namedFailed) return row('python3', 'warn', `Python ${v} (${exe}), but PYTHON=${named} doesn’t work (${tried[0]}): the toolkit falls back to ${cmd} too`, { fix: 'Correct or remove PYTHON (the project’s .claude/toolkit.env, or the office’s environment), so every script uses the same Python.' });
    if (v) return row('python3', 'ok', `Python ${v} (${exe})`);
    namedFailed ||= isNamed;
    tried.push(`${cmd} at ${exe} ${r.code === 0 ? `isn’t Python 3 (${firstLine(r.out).slice(0, 60)})` : `didn’t run (${firstLine(r.out).slice(0, 80) || `exit ${r.code}`})`}`);
  }
  return row('python3', 'fail', tried.length ? `No working Python 3: ${tried.join('; ')}` : 'No Python 3 on PATH (python3, python or py)', { fix });
}

/** The Playwright browser the office's playwright-core expects, in the cache agents' tests use. */
export async function checkChromium(d: PreflightDeps): Promise<MachineRow> {
  const { build, version } = d.playwright();
  const { root, builds } = await d.browsers();
  const command = `npx playwright-core@${version ?? 'latest'} install chromium-headless-shell`;
  const fix = 'Install it from an empty folder (the plain “playwright install chromium” can fetch a different build); once it is in the cache every project reuses it.';
  const ours = builds.filter((b) => /^chromium(_headless_shell)?-\d+$/.test(b));
  if (!ours.length) return row('chromium', 'fail', `No Playwright Chromium in ${root ?? 'the Playwright cache'}`, { fix, command });
  if (!build || ours.some((b) => b.endsWith(`-${build}`))) return row('chromium', 'ok', `${ours.filter((b) => !build || b.endsWith(`-${build}`)).join(', ')} in ${root ?? 'the Playwright cache'}`);
  return row('chromium', 'warn', `Has ${ours.join(', ')} but not build ${build}, the one playwright-core ${version ?? ''} expects`.replace(/\s+,/g, ','), { fix, command });
}

/** PostgreSQL for the Live app: a real `select 1` with the office's own login (a port that answers isn't a login that works). */
export async function checkPostgres(d: PreflightDeps): Promise<MachineRow> {
  const db = d.db();
  const at = `${db.host}:${db.port}`;
  if (!(await d.reach(db.host, db.port, 1500))) return row('postgres', 'warn', `Nothing answers on ${at}: the 🌐 Live app can’t run here (everything else works without it)`, { fix: 'Install PostgreSQL (user postgres), or point AGENT_OFFICE_LIVE_DB_HOST at one.' });
  const hide = redactor([db.password]);
  try {
    const out = await d.psql('select 1', db);
    if (out.trim() === '1') return row('postgres', 'ok', `Logged in as ${db.user} on ${at}`);
    return row('postgres', 'fail', `psql logged in as ${db.user} on ${at} but select 1 said ${hide(firstLine(out)).slice(0, 80) || 'nothing'}`);
  } catch (err) {
    const msg = hide((err as Error).message);
    const said = db.password.length >= 4 ? msg.split(db.password).join('***') : msg;
    if (/ENOENT|not recognized|not found/i.test(said)) return row('postgres', 'warn', `Something answers on ${at}, but there’s no psql to try the login with`, { fix: 'Install PostgreSQL’s command line tools, or set AGENT_OFFICE_LIVE_PG_BIN to its bin folder.' });
    const refused = /password authentication failed|authentication failed|no password supplied|role .* does not exist/i.test(said);
    return row('postgres', 'fail', `PostgreSQL on ${at} refused the office’s login as ${db.user}: ${said.replace(/^psql:\s*/, '').slice(0, 200)}`, {
      fix: refused
        ? 'Give the office the right login for the Live app (AGENT_OFFICE_LIVE_DB_USER / AGENT_OFFICE_LIVE_DB_PASSWORD, or dbUser / dbPassword in live-app.json in the office’s data folder). The office passes it to psql and mxcli itself, and it wins over pgpass.conf, so a pgpass.conf or a psql shim doesn’t fix this.'
        : 'Check that PostgreSQL is running and takes logins from this computer.',
    });
  }
}

/** First-run setup's row as a machine row, with first-run's 🔧 Fix. */
async function fromPrereq(d: PreflightDeps, id: 'jq' | 'mxcli'): Promise<MachineRow> {
  const r = await d.prereq(id);
  const fixId = FIX_FOR[id];
  return row(id, r.status === 'ok' ? 'ok' : r.status === 'warn' ? 'warn' : 'fail', r.text, r.status === 'ok' ? {} : { ...(r.fix ? { fix: r.fix } : {}), ...(fixId ? { fixId } : {}) });
}

/** Git Bash, then the toolkit's doctor.sh --quick on the project, read into rows; without bash or a toolkit, one row that says so. */
export async function checkDoctor(d: PreflightDeps, dir: string): Promise<MachineRow[]> {
  const named = d.bash();
  const win = d.platform === 'win32';
  // A bare name ("bash", the wizard's choice on Linux and on a Mac without Homebrew's) is looked up on PATH, as the wizard runs it.
  const bash = /[\\/]/.test(named) ? ((await d.exists(named)) ? named : undefined) : await d.find(named);
  if (!bash) {
    const gitFix = FIX_FOR.gitbash;
    return [
      row('bash', 'fail', /[\\/]/.test(named) ? `${win ? 'Git Bash' : 'bash'} isn’t at ${named}` : `No ${named} on PATH`, { fix: win ? 'It comes with Git for Windows (🔧 Fix installs Git.Git with winget); set AGENT_OFFICE_BASH if it’s somewhere else.' : 'Install bash, or set AGENT_OFFICE_BASH.', ...(win && gitFix ? { fixId: gitFix } : {}) }),
      row('doctor', 'warn', 'Not run: the toolkit’s doctor.sh needs bash, and there is none here'),
    ];
  }
  const out: MachineRow[] = [row('bash', 'ok', `${win ? 'Git Bash' : 'bash'} at ${bash}`)];
  const toolkit = await d.toolkitDir();
  const doctor = toolkit ? pathFor(d).join(toolkit, 'bin', 'doctor.sh') : undefined;
  if (!doctor || !(await d.exists(doctor))) return [...out, row('doctor', 'warn', toolkit ? `No bin/doctor.sh in the toolkit at ${toolkit}` : 'Not run: the project has no toolkit on this machine', { fix: 'Pick or clone the toolkit in first-run setup (🔧 Fix on its row).' })];
  const r = await d.run(bash, [toPosix(doctor, win), '--quick', toPosix(dir, win)], { cwd: dir, timeoutMs: 3 * 60_000 });
  return [...out, ...parseDoctor(r.out, r.code)];
}

/** C:\a\b → /c/a/b, as Git Bash takes a script's path. */
const toPosix = (p: string, win: boolean) => (win ? p.replace(/^([A-Za-z]):[\\/]/, (_, l: string) => `/${l.toLowerCase()}/`).replace(/\\/g, '/') : p);

/** Every row for one project, at once; a check that throws is a failed row with what it said, never a failed check. */
export async function checkProjectMachine(d: PreflightDeps, p: ProjectFacts): Promise<MachineRow[]> {
  if (!p.mendix && !p.toolkit) return [];
  const safe = async (id: string, fn: () => Promise<MachineRow | MachineRow[]>): Promise<MachineRow[]> => {
    try {
      const r = await fn();
      return Array.isArray(r) ? r : [r];
    } catch (err) {
      return [row(id, 'fail', `The check failed: ${(err as Error).message.slice(0, 200)}`)];
    }
  };
  const parts = await Promise.all([
    safe('java', () => checkJava(d)),
    p.toolkit ? safe('python3', () => checkPython(d)) : Promise.resolve([]),
    safe('chromium', () => checkChromium(d)),
    safe('postgres', () => checkPostgres(d)),
    p.toolkit ? safe('jq', () => fromPrereq(d, 'jq')) : Promise.resolve([]),
    safe('mxcli', () => fromPrereq(d, 'mxcli')),
    p.toolkit ? safe('doctor', () => checkDoctor(d, p.dir)) : Promise.resolve([]),
  ]);
  return parts.flat();
}
