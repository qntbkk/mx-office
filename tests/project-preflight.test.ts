// 🩺 The project machine check (server/project-preflight/, shared/project-preflight.ts): what a Mendix project's agents
// need on this computer, run for real before the team is hired. In a real migration the office's first-run check was
// green while Java wasn't where JAVA_HOME said, only the Microsoft Store's python stub was on PATH, the Playwright
// browser was the wrong build and PostgreSQL refused the office's own login for hours. Now each is executed, the
// toolkit's doctor.sh is run and read, a red row holds "Hire the project team" with one card (Fix buttons where
// first-run has them), and the stage-unknown card quotes the last check. Every check here runs against fakes or faked
// executables; nothing secret ever reaches a row, the card or the audit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { hireRefusal, isStoreStub, javaVersion, machineCard, machineLater, machineLine, machineRed, MACHINE_LATER_OPTION, MACHINE_RECHECK_OPTION, parseDoctor, python3Version, type MachineCheck, type MachineRow } from '../src/shared/project-preflight.js';
import { checkChromium, checkDoctor, checkJava, checkPostgres, checkProjectMachine, checkPython, type PreflightDeps } from '../src/server/project-preflight/checks.js';
import { runProgram, scriptedPreflightDeps } from '../src/server/project-preflight/machine.js';
import { hireGate, lookCard, machineView, projectFacts, runMachineCheck, LATER_MS, type PreflightServiceDeps } from '../src/server/project-preflight/index.js';
import { clearPreflightRecords, preflightRecordOf } from '../src/server/project-preflight/store.js';
import { withPreflight } from '../src/server/project-preflight/wizard-step.js';
import { projectPreflightRoutes } from '../src/server/http/routes/project-preflight.js';
import { findOnPath } from '../src/server/first-run/checks.js';
import { unknownCard } from '../src/shared/build-hold.js';
import type { CardAnswer } from '../src/server/stage-gate/reconcile.js';
import type { EscalationAsk } from '../src/shared/roster/escalation.js';
import type { StepImpl } from '../src/server/wizard/job.js';
import type { StepId } from '../src/shared/wizard.js';
import { AuditLog, useAudit } from '../src/server/audit/index.js';
import type { AuditEvent } from '../src/shared/audit.js';
import type { Ctx } from '../src/server/office/context.js';
import type { Floor } from '../src/server/floor.js';

const SECRET = 'not-the-real-pw-4711';

/** doctor.sh --quick as it prints (head_ titles at column 0, two-space rows, eight-space notes, the Verdict). */
const DOCTOR_OUT = [
  'doctor.sh — probing this machine',
  '',
  'Platform',
  '  ok    MINGW64_NT-10.0  (treating this as: windows)',
  '  ok    shell: 5.2.37(1)-release',
  '',
  'Build toolchain (mxbuild model verification)',
  '  FAIL  java: <none> (JAVA_HOME= overrides)',
  '        set JAVA_HOME in .claude/toolkit.env to a JDK 21',
  '        then run bin/doctor.sh --quick again',
  '  WARN  mxbuild found but not executed (no model)',
  '',
  'Verdict',
  '        orphaned deno (mxbuild helper) processes over 10 min old: 0',
  '  1 thing(s) to sort out before the first model write (FAIL lines), 1 note(s) worth reading (WARN).',
  '  Analysis and planning stages run fine meanwhile; each FAIL line says what fixes it.',
].join('\n');

test('doctor.sh output reads into rows: WARN and FAIL with their notes, one summary from the Verdict and the exit code', () => {
  const rows = parseDoctor(DOCTOR_OUT, 2);
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [['doctor', 'fail'], ['doctor:1', 'fail'], ['doctor:2', 'warn']]);
  assert.equal(rows[1].text, 'java: <none> (JAVA_HOME= overrides)');
  assert.equal(rows[1].section, 'Build toolchain (mxbuild model verification)');
  assert.equal(rows[1].fix, 'set JAVA_HOME in .claude/toolkit.env to a JDK 21 then run bin/doctor.sh --quick again');
  assert.equal(rows[2].fix, undefined, 'the Verdict section’s note is not a row’s');
  assert.match(rows[0].text, /^1 thing\(s\) to sort out .* \(2 ok, 1 warning, 1 to sort out\)$/);
  // The summary isn't counted twice when doctor's own FAIL rows say it.
  assert.deepEqual(machineRed(rows).map((r) => r.id), ['doctor:1']);
  assert.deepEqual(parseDoctor('Platform\n  ok    x\n\nVerdict\n  Ready.', 0).map((r) => [r.id, r.status, r.text]), [['doctor', 'ok', 'Ready. (1 ok, 0 warnings, 0 to sort out)']]);
  assert.equal(parseDoctor('Verdict\n  Ready. 2 warning(s) above', 1)[0].status, 'warn');
  const broken = parseDoctor('/usr/bin/env: bash: No such file or directory', 127);
  assert.deepEqual(broken.map((r) => [r.id, r.status]), [['doctor', 'warn']]);
  assert.match(broken[0].text, /couldn’t run \(exit 127: \/usr\/bin\/env: bash/);
  // Colour codes don't get in the way.
  assert.deepEqual(parseDoctor('X\n  \x1b[31mFAIL\x1b[0m  red', 2).map((r) => [r.id, r.status, r.text]).slice(1), [['doctor:1', 'fail', 'red']], 'a coloured row is still a row');
});

test('Python 3, Java and the Store stub are recognised from what they print', () => {
  assert.equal(python3Version('3.12.7\n'), '3.12.7');
  assert.equal(python3Version('2.7.18'), undefined);
  assert.equal(python3Version('Python was not found; run without arguments to install from the Microsoft Store'), undefined);
  assert.ok(isStoreStub('C:\\Users\\pat\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe'));
  assert.ok(!isStoreStub('C:\\Users\\pat\\AppData\\Local\\Programs\\Python\\Python312\\python.exe'));
  assert.deepEqual(javaVersion('Picked up JAVA_TOOL_OPTIONS: -Xmx2g\nopenjdk version "21.0.5" 2024-10-15 LTS\nOpenJDK Runtime'), { line: 'openjdk version "21.0.5" 2024-10-15 LTS', version: '21.0.5' });
  assert.equal(javaVersion('Error: could not find java.dll'), undefined);
});

/** A machine as fakes: `programs` maps a full path to what it prints; `find` looks a name up in `onPath`. */
function fakeMachine(over: Partial<PreflightDeps> = {}, onPath: Record<string, string> = {}, programs: Record<string, (args: string[]) => { code: number; out: string }> = {}) {
  const ran: string[][] = [];
  const d: PreflightDeps = {
    platform: 'win32',
    env: {},
    async find(cmd, dirs) {
      if (dirs) return dirs.map((dir) => `${dir}\\${cmd}.exe`).find((p) => programs[p]);
      return onPath[cmd];
    },
    async run(file, args) {
      ran.push([file, ...args]);
      const p = programs[file];
      return p ? p(args) : { code: 127, out: '' };
    },
    exists: async () => true,
    browsers: async () => ({ root: 'C:\\Users\\pat\\AppData\\Local\\ms-playwright', builds: ['chromium_headless_shell-1243', 'ffmpeg-1011'] }),
    playwright: () => ({ build: '1243', version: '1.63.0' }),
    db: () => ({ host: '127.0.0.1', port: 5432, user: 'postgres', password: SECRET }),
    reach: async () => true,
    psql: async () => '1\n',
    bash: () => 'C:\\Program Files\\Git\\bin\\bash.exe',
    toolkitDir: async () => 'C:\\tools\\mendix-toolkit',
    prereq: async (id) => ({ id, status: 'ok', text: `${id} ok` }),
    ...over,
  };
  return { d, ran };
}

const JAVA = (code = 0) => () => ({ code, out: code ? 'Error: could not open jvm.cfg' : 'openjdk version "21.0.5" 2024-10-15 LTS' });

test('Java is executed from toolkit.env’s JAVA_HOME, else PATH; a JAVA_HOME without a java, or a java that won’t run, is red', async () => {
  const ok = fakeMachine({ env: { JAVA_HOME: 'C:\\jdk-21' } }, {}, { 'C:\\jdk-21\\bin\\java.exe': JAVA() });
  const r = await checkJava(ok.d);
  assert.equal(r.status, 'ok');
  assert.equal(r.text, 'openjdk version "21.0.5" 2024-10-15 LTS (JAVA_HOME=C:\\jdk-21)');
  assert.deepEqual(ok.ran, [['C:\\jdk-21\\bin\\java.exe', '-version']]);
  const gone = await checkJava(fakeMachine({ env: { JAVA_HOME: 'C:\\jdk-old' } }, { java: 'C:\\Windows\\java.exe' }, { 'C:\\Windows\\java.exe': JAVA() }).d);
  assert.equal(gone.status, 'fail', 'JAVA_HOME wins over PATH, as the toolkit has it');
  assert.match(gone.text, /No java in JAVA_HOME’s bin folder \(JAVA_HOME=C:\\jdk-old\)/);
  assert.match(gone.fix!, /JDK 21/);
  assert.equal((await checkJava(fakeMachine({}, { java: 'C:\\jdk\\bin\\java.exe' }, { 'C:\\jdk\\bin\\java.exe': JAVA(1) }).d)).status, 'fail');
  assert.match((await checkJava(fakeMachine().d)).text, /No java on PATH and no JAVA_HOME/);
  assert.match((await checkJava(fakeMachine({}, { java: 'C:\\jdk\\bin\\java.exe' }, { 'C:\\jdk\\bin\\java.exe': JAVA() }).d)).text, /\(PATH\)$/);
});

test('Python 3 is executed as the toolkit finds it; the Microsoft Store stubs never count and a Python 2 is not a Python 3', async () => {
  const STUB = 'C:\\Users\\pat\\AppData\\Local\\Microsoft\\WindowsApps';
  const py = (out: string, code = 0) => () => ({ code, out });
  const stubbed = fakeMachine({}, { python3: `${STUB}\\python3.exe`, python: `${STUB}\\python.exe`, py: 'C:\\Windows\\py.exe' }, { 'C:\\Windows\\py.exe': py('3.12.7') });
  const r = await checkPython(stubbed.d);
  assert.deepEqual([r.status, r.text], ['ok', 'Python 3.12.7 (C:\\Windows\\py.exe)']);
  assert.ok(!stubbed.ran.some((c) => isStoreStub(c[0])), 'a stub is never run (it opens the Store)');
  const onlyStubs = await checkPython(fakeMachine({}, { python3: `${STUB}\\python3.exe`, python: `${STUB}\\python.exe` }).d);
  assert.equal(onlyStubs.status, 'fail');
  assert.match(onlyStubs.text, /python3 is the Microsoft Store stub .*python is the Microsoft Store stub/);
  assert.match(onlyStubs.fix!, /App execution aliases/);
  const two = await checkPython(fakeMachine({}, { python: 'C:\\Python27\\python.exe' }, { 'C:\\Python27\\python.exe': py('2.7.18') }).d);
  assert.equal(two.status, 'fail');
  assert.match(two.text, /isn’t Python 3/);
  // PYTHON is tried first, then the names on PATH, as the toolkit's _common.sh and exec.sh do.
  const named = fakeMachine({ env: { PYTHON: 'D:\\py\\python.exe' } }, { python3: 'C:\\other\\python3.exe' }, { 'D:\\py\\python.exe': py('3.11.9'), 'C:\\other\\python3.exe': py('3.13.0') });
  assert.equal((await checkPython(named.d)).text, 'Python 3.11.9 (D:\\py\\python.exe)');
  const gone = await checkPython(fakeMachine({ env: { PYTHON: 'D:\\gone\\python.exe' }, exists: async () => false }).d);
  assert.deepEqual([gone.status, gone.text], ['fail', 'No working Python 3: PYTHON=D:\\gone\\python.exe isn’t there']);
  // A stale PYTHON (node-gyp's Python 2, or an upgraded-away 3.12) while a real Python 3 is on PATH: a warning naming it, never red.
  const stale = await checkPython(fakeMachine({ env: { PYTHON: 'C:\\Python27\\python.exe' } }, { python3: 'C:\\Python313\\python3.exe' }, { 'C:\\Python27\\python.exe': py('2.7.18'), 'C:\\Python313\\python3.exe': py('3.13.1') }).d);
  assert.equal(stale.status, 'warn');
  assert.match(stale.text, /^Python 3\.13\.1 \(C:\\Python313\\python3\.exe\), but PYTHON=C:\\Python27\\python\.exe doesn’t work \(.*isn’t Python 3.*\): the toolkit falls back to python3 too$/);
  assert.match(stale.fix!, /Correct or remove PYTHON/);
  const missingNamed = await checkPython(fakeMachine({ env: { PYTHON: 'D:\\gone\\python.exe' }, exists: async (p) => !p.startsWith('D:') }, { python: 'C:\\Py\\python.exe' }, { 'C:\\Py\\python.exe': py('3.12.0') }).d);
  assert.equal(missingNamed.status, 'warn');
  assert.match(missingNamed.text, /PYTHON=D:\\gone\\python\.exe doesn’t work \(PYTHON=D:\\gone\\python\.exe isn’t there\): the toolkit falls back to python too$/);
});

test('the Playwright browser: the build playwright-core expects is green, another build is a warning, none is red, with the command', async () => {
  const ok = await checkChromium(fakeMachine().d);
  assert.deepEqual([ok.status, ok.text], ['ok', 'chromium_headless_shell-1243 in C:\\Users\\pat\\AppData\\Local\\ms-playwright']);
  const other = await checkChromium(fakeMachine({ browsers: async () => ({ root: 'C:\\pw', builds: ['chromium_headless_shell-1259', 'chromium-1260'] }) }).d);
  assert.equal(other.status, 'warn');
  assert.match(other.text, /Has chromium_headless_shell-1259, chromium-1260 but not build 1243, the one playwright-core 1.63.0 expects/);
  assert.equal(other.command, 'npx playwright-core@1.63.0 install chromium-headless-shell');
  const none = await checkChromium(fakeMachine({ browsers: async () => ({ root: 'C:\\pw', builds: ['ffmpeg-1011'] }) }).d);
  assert.equal(none.status, 'fail');
  assert.match(none.fix!, /empty folder/);
});

test('PostgreSQL: a real select 1 with the office’s own login; a refused login is red and never shows the password', async () => {
  const seen: { sql: string; user: string }[] = [];
  const ok = await checkPostgres(fakeMachine({ psql: async (sql, db) => (seen.push({ sql, user: db.user }), '1\n') }).d);
  assert.deepEqual([ok.status, ok.text], ['ok', 'Logged in as postgres on 127.0.0.1:5432']);
  assert.deepEqual(seen, [{ sql: 'select 1', user: 'postgres' }]);
  const refused = await checkPostgres(fakeMachine({ psql: async () => Promise.reject(new Error(`psql: FATAL:  password authentication failed for user "postgres" (tried ${SECRET})`)) }).d);
  assert.equal(refused.status, 'fail');
  assert.match(refused.text, /refused the office’s login as postgres: FATAL: {2}password authentication failed/);
  assert.match(refused.fix!, /wins over pgpass.conf/);
  assert.ok(!JSON.stringify(refused).includes(SECRET), 'the password never reaches a row');
  const noPort = await checkPostgres(fakeMachine({ reach: async () => false }).d);
  assert.equal(noPort.status, 'warn', 'no PostgreSQL at all: the Live app is optional');
  const noPsql = await checkPostgres(fakeMachine({ psql: async () => Promise.reject(new Error('psql: spawn psql ENOENT')) }).d);
  assert.deepEqual([noPsql.status, /no psql/.test(noPsql.text)], ['warn', true]);
});

test('doctor.sh --quick runs through Git Bash on the project; without bash or a toolkit, one row says so (and Git Bash has first-run’s Fix)', async () => {
  const m = fakeMachine({}, {}, { 'C:\\Program Files\\Git\\bin\\bash.exe': () => ({ code: 2, out: DOCTOR_OUT }) });
  const rows = await checkDoctor(m.d, 'C:\\projects\\shop');
  assert.deepEqual(m.ran, [['C:\\Program Files\\Git\\bin\\bash.exe', '/c/tools/mendix-toolkit/bin/doctor.sh', '--quick', '/c/projects/shop']]);
  assert.deepEqual(rows.map((r) => `${r.id}:${r.status}`), ['bash:ok', 'doctor:fail', 'doctor:1:fail', 'doctor:2:warn']);
  const noBash = await checkDoctor(fakeMachine({ exists: async () => false }).d, 'C:\\projects\\shop');
  assert.deepEqual(noBash.map((r) => [r.id, r.status, r.fixId]), [['bash', 'fail', 'git'], ['doctor', 'warn', undefined]]);
  assert.match(noBash[1].text, /needs bash, and there is none here/);
  const noToolkit = await checkDoctor(fakeMachine({ toolkitDir: async () => undefined }).d, 'C:\\projects\\shop');
  assert.deepEqual(noToolkit.map((r) => [r.id, r.status]), [['bash', 'ok'], ['doctor', 'warn']]);
  // Linux, or a Mac without Homebrew's bash: the wizard runs a bare "bash" through PATH, so the check looks it up there too.
  const linux = fakeMachine({ platform: 'linux', bash: () => 'bash', exists: async (p) => p !== 'bash' }, { bash: '/bin/bash' }, { '/bin/bash': () => ({ code: 0, out: 'Verdict\n  Ready.' }) });
  const onPath = await checkDoctor(linux.d, '/srv/shop');
  assert.deepEqual(onPath.map((r) => `${r.id}:${r.status}`), ['bash:ok', 'doctor:ok']);
  assert.equal(onPath[0].text, 'bash at /bin/bash');
  assert.equal(linux.ran[0][0], '/bin/bash', 'doctor.sh runs with the bash found on PATH');
  const none = await checkDoctor(fakeMachine({ platform: 'linux', bash: () => 'bash' }).d, '/srv/shop');
  assert.deepEqual([none[0].status, none[0].text], ['fail', 'No bash on PATH']);
});

test('which rows a project gets: none for a non-Mendix project, no Python, jq or doctor without the toolkit; a check that throws is a red row', async () => {
  const all = fakeMachine({ env: { JAVA_HOME: 'C:\\jdk' } }, { python3: 'C:\\Py\\python3.exe' }, {
    'C:\\jdk\\bin\\java.exe': JAVA(),
    'C:\\Py\\python3.exe': () => ({ code: 0, out: '3.12.7' }),
    'C:\\Program Files\\Git\\bin\\bash.exe': () => ({ code: 0, out: 'Verdict\n  Ready.' }),
  });
  assert.deepEqual(await checkProjectMachine(all.d, { dir: 'C:\\p', toolkit: false, mendix: false }), []);
  assert.deepEqual((await checkProjectMachine(all.d, { dir: 'C:\\p', toolkit: false, mendix: true })).map((r) => r.id), ['java', 'chromium', 'postgres', 'mxcli']);
  const full = await checkProjectMachine(all.d, { dir: 'C:\\p', toolkit: true, mendix: true });
  assert.deepEqual(full.map((r) => `${r.id}:${r.status}`), ['java:ok', 'python3:ok', 'chromium:ok', 'postgres:ok', 'jq:ok', 'mxcli:ok', 'bash:ok', 'doctor:ok']);
  const missingJq = await checkProjectMachine(fakeMachine({ prereq: async (id) => ({ id, status: 'missing', text: 'No jq found', fix: 'Fix installs it with winget' }), browsers: async () => { throw new Error('EACCES'); } }).d, { dir: 'C:\\p', toolkit: true, mendix: true });
  const jq = missingJq.find((r) => r.id === 'jq')!;
  assert.deepEqual([jq.status, jq.fixId], ['fail', 'jq'], 'first-run’s row keeps first-run’s 🔧 Fix');
  assert.deepEqual(missingJq.find((r) => r.id === 'chromium'), { id: 'chromium', label: 'Playwright browser', status: 'fail', text: 'The check failed: EACCES' });
});

/** A faked executable on disk: a .cmd on Windows, a shell script elsewhere, printing `out` (to stderr when `err`). */
function fakeExe(dir: string, name: string, out: string, err = false) {
  mkdirSync(dir, { recursive: true });
  if (process.platform === 'win32') writeFileSync(path.join(dir, `${name}.cmd`), `@echo off\r\necho ${out}${err ? ' 1>&2' : ''}\r\n`);
  else writeFileSync(path.join(dir, name), `#!/bin/sh\necho '${out}'${err ? ' 1>&2' : ''}\n`, { mode: 0o755 });
}

test('faked executables on disk: java from JAVA_HOME, the stubs on PATH skipped for a real py, and a fake doctor.sh through the real bash', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'preflight-exe-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const win = process.platform === 'win32';
  fakeExe(path.join(root, 'jdk', 'bin'), 'java', 'openjdk version "21.0.5" 2024-10-15 LTS', true);
  const stubs = path.join(root, 'Microsoft', 'WindowsApps');
  fakeExe(stubs, 'python3', 'Python was not found');
  fakeExe(stubs, 'python', 'Python was not found');
  fakeExe(path.join(root, 'bin'), 'py', '3.12.7');
  const sep = win ? ';' : ':';
  const pathVar = [stubs, path.join(root, 'bin')].join(sep);
  const bash = [process.env.AGENT_OFFICE_BASH, 'C:\\Program Files\\Git\\bin\\bash.exe', '/bin/bash', '/usr/bin/bash'].find((b) => !!b && existsSync(b));
  const toolkit = path.join(root, 'toolkit');
  mkdirSync(path.join(toolkit, 'bin'), { recursive: true });
  writeFileSync(path.join(toolkit, 'bin', 'doctor.sh'), `#!/usr/bin/env bash\nprintf 'Platform\\n  ok    fake platform\\n\\nPython 3\\n  WARN  python is a Store stub\\n        install Python 3 from python.org\\n\\nVerdict\\n  Ready. 1 warning(s) above\\n'\n[ "$1" = "--quick" ] || exit 9\nexit 1\n`);
  const d: PreflightDeps = {
    ...fakeMachine().d,
    platform: process.platform,
    env: { JAVA_HOME: path.join(root, 'jdk') },
    find: (cmd, dirs) => findOnPath(cmd, { PATH: dirs ? dirs.join(sep) : pathVar, PATHEXT: '.COM;.EXE;.BAT;.CMD' }),
    run: (file, args, o) => runProgram(file, args, o),
    exists: async (p) => existsSync(p),
    bash: () => bash ?? path.join(root, 'no-bash'),
    toolkitDir: async () => toolkit,
  };
  const java = await checkJava(d);
  assert.equal(java.status, 'ok', java.text);
  assert.match(java.text, /^openjdk version "21.0.5"/);
  const python = await checkPython(d);
  assert.equal(python.status, 'ok', python.text);
  assert.match(python.text, /^Python 3.12.7 \(.*py(\.cmd)?\)$/);
  const doctor = await checkDoctor(d, root);
  if (!bash) {
    assert.deepEqual(doctor.map((r) => `${r.id}:${r.status}`), ['bash:fail', 'doctor:warn'], 'no bash here: the row says so');
    return;
  }
  assert.deepEqual(doctor.map((r) => `${r.id}:${r.status}`), ['bash:ok', 'doctor:warn', 'doctor:1:warn']);
  assert.deepEqual([doctor[2].section, doctor[2].text, doctor[2].fix], ['Python 3', 'python is a Store stub', 'install Python 3 from python.org']);
});

test('the card and the hire refusal say what is red, what fixes it and where the Fix buttons are; the stage-unknown card quotes the last check', () => {
  const red: MachineRow[] = [
    { id: 'python3', label: 'Python 3', status: 'fail', text: 'No working Python 3: python3 is the Microsoft Store stub', fix: 'Install Python 3 from python.org' },
    { id: 'bash', label: 'Git Bash', status: 'fail', text: 'Git Bash isn’t at C:\\Program Files\\Git\\bin\\bash.exe', fixId: 'git' },
  ];
  const card = machineCard(red, 'acme/shop');
  assert.equal(card.title, 'Machine check: 2 things to fix before the team is hired');
  assert.match(card.details, /- Python 3: No working Python 3: .* → Install Python 3 from python.org/);
  assert.match(card.details, /Git Bash has a 🔧 Fix button on the project's setup panel \(🧰 Project setup › 🩺 Machine check\)/);
  assert.deepEqual(card.options, [MACHINE_RECHECK_OPTION, MACHINE_LATER_OPTION]);
  assert.equal(machineCard(red.slice(0, 1), 'x').title, 'Machine check: Python 3 to fix before the team is hired');
  assert.ok(machineLater('dismiss', undefined));
  assert.ok(machineLater('option', 'Go with: Leave it for now'));
  assert.ok(!machineLater('option', MACHINE_RECHECK_OPTION));
  assert.match(hireRefusal(red), /^The machine check found 2 things to fix before the team is hired: Python 3 \(No working Python 3.*\); Git Bash .* then Retry$/);
  const check: MachineCheck = { at: Date.UTC(2026, 11, 18, 22, 40), ms: 1, why: 'hire', toolkit: true, rows: red };
  assert.equal(machineLine(check), 'The last machine check (2026-12-18 22:40 UTC) found: Python 3: No working Python 3: python3 is the Microsoft Store stub; Git Bash: Git Bash isn’t at C:\\Program Files\\Git\\bin\\bash.exe.');
  const facts = { held: true, verdicts: false, budgetUnknown: true };
  const u = unknownCard({ why: 'bash: not found', gate: true }, 0, facts, machineLine(check));
  assert.match(u.details, /🩺 Machine check/);
  assert.match(u.details, /The last machine check .* found: Python 3/);
  assert.doesNotMatch(unknownCard({ why: 'x', gate: true }, 0, facts).details, /last machine check/);
});

/** A project folder: a toolkit project (PROJECT.md with Decisions), and the service's deps as fakes. */
function service(t: { after(fn: () => void): void }, machine: () => PreflightDeps) {
  const root = mkdtempSync(path.join(tmpdir(), 'preflight-svc-'));
  const dir = path.join(root, 'shop');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'PROJECT.md'), '# Shop\n\n## Decisions\n\n| Stage | Decision | Status | Notes |\n');
  clearPreflightRecords();
  const seen: AuditEvent[] = [];
  useAudit(new AuditLog(path.join(root, 'audit')), (e) => seen.push(e));
  t.after(() => {
    useAudit(undefined);
    clearPreflightRecords();
    rmSync(root, { recursive: true, force: true });
  });
  let now = Date.UTC(2026, 11, 18, 22, 0);
  const raised: EscalationAsk[] = [];
  const settled: string[] = [];
  const cards = new Map<string, CardAnswer>();
  const sd: PreflightServiceDeps = {
    dataDir: path.join(root, 'data'),
    now: () => now,
    machine,
    raise(_f, ask) {
      raised.push(ask);
      const id = `esc${raised.length}`;
      cards.set(id, { status: 'open' });
      return id;
    },
    card: (_f, id) => cards.get(id),
    settle: (_f, id) => void settled.push(id),
    changed: () => {},
  };
  const f = { id: 'shop', dir, name: 'acme/shop' };
  return { sd, f, raised, settled, cards, seen, tick: (ms: number) => (now += ms) };
}

test('a red check raises one card (not two), a hire is refused with what to fix, and a green check closes the card', async (t) => {
  let fresh = true;
  const s = service(t, () => scriptedPreflightDeps(fresh));
  assert.ok(projectFacts(s.f.dir).toolkit);
  const why = await hireGate(s.sd, s.f, 'Pat');
  assert.match(why!, /^The machine check found 2 things to fix before the team is hired: Python 3 .*; PostgreSQL login \(Live app\) .*then Retry$/);
  assert.equal(s.raised.length, 1);
  assert.equal(s.raised[0].urgency, 'important');
  assert.equal(s.raised[0].title, 'Machine check: 2 things to fix before the team is hired');
  assert.ok(!JSON.stringify(s.raised).includes('scripted-only'), 'the database password is never on the card');
  // Two checks at once are one run; a second red check raises nothing new.
  const [a, b] = [runMachineCheck(s.sd, s.f, 'recheck', 'Pat'), runMachineCheck(s.sd, s.f, 'recheck', 'Pat')];
  assert.equal(a, b);
  assert.equal(machineView(s.sd, s.f).running, true);
  await a;
  assert.equal(s.raised.length, 1);
  const audited = s.seen.filter((e) => e.action === 'project-preflight.checked');
  assert.equal(audited.length, 2);
  assert.equal(audited[0].severity, 'warning');
  assert.match(audited[0].summary, /Machine check \(hire\): 2 to fix: Python 3, PostgreSQL login/);
  assert.ok(!JSON.stringify(s.seen).includes('scripted-only'), 'nor in the audit');
  const v = machineView(s.sd, s.f);
  assert.deepEqual([v.running, v.card, v.last?.why, v.last?.toolkit], [false, 'esc1', 'recheck', true]);
  // Fixed: green closes the card, and the hire goes ahead.
  fresh = false;
  assert.equal(await hireGate(s.sd, s.f, 'Pat'), undefined);
  assert.deepEqual(s.settled, ['esc1']);
  assert.equal(preflightRecordOf(s.sd.dataDir, s.f.id).card, undefined);
  assert.ok(s.seen.some((e) => e.action === 'project-preflight.cleared'));
  // Kept across a restart.
  clearPreflightRecords();
  assert.equal(machineView(s.sd, s.f).last?.rows.every((r) => r.status === 'ok'), true);
});

test('the card’s answer: check again runs the check (still red: a new card); Leave it for now puts the card off, never the hold on hiring', async (t) => {
  const s = service(t, () => scriptedPreflightDeps(true));
  await runMachineCheck(s.sd, s.f, 'recheck');
  assert.equal(await lookCard(s.sd, s.f), false, 'open: nothing to do');
  s.cards.set('esc1', { status: 'resolved', resolution: { verdict: 'option', text: `Go with: ${MACHINE_RECHECK_OPTION}`, by: 'Pat', at: 1 } });
  assert.equal(await lookCard(s.sd, s.f), true);
  assert.equal(s.raised.length, 2, 'checked again, still red: a new card');
  assert.equal(s.seen.filter((e) => e.action === 'project-preflight.checked').at(-1)?.details?.why, 'card');
  s.cards.set('esc2', { status: 'resolved', resolution: { verdict: 'option', text: `Go with: ${MACHINE_LATER_OPTION}`, by: 'Pat', at: 2 } });
  assert.equal(await lookCard(s.sd, s.f), true);
  assert.ok(s.seen.some((e) => e.action === 'project-preflight.later'));
  assert.match((await hireGate(s.sd, s.f, 'Pat'))!, /machine check found/, 'hiring still waits');
  assert.equal(s.raised.length, 2, 'but no new card for four hours');
  s.tick(LATER_MS + 1);
  await runMachineCheck(s.sd, s.f, 'recheck');
  assert.equal(s.raised.length, 3);
});

test('"Hire the project team" waits for a green machine check; an offline office or an edit with nobody to add isn’t checked', async () => {
  const hired: string[] = [];
  const steps = { team: async () => (hired.push('team'), { status: 'done' as const, detail: 'hired' }) } as unknown as Record<StepId, StepImpl>;
  const io = { log: (l: string) => void logs.push(l) } as never;
  const logs: string[] = [];
  const job = (more: object = {}) => ({ floor: 'shop', by: 'Pat', plan: { roles: ['pm', 'lead-dev'] }, ...more }) as never;
  const red = withPreflight({ gate: async () => 'The machine check found one thing to fix' }, steps);
  await assert.rejects(red.team(job(), io), /machine check found one thing/);
  assert.deepEqual(hired, [], 'nobody hired');
  const green = withPreflight({ gate: async () => undefined }, steps);
  assert.deepEqual(await green.team(job(), io), { status: 'done', detail: 'hired' });
  assert.ok(logs.some((l) => /machine check: green/.test(l)));
  let asked = 0;
  const counting = { gate: async () => (asked++, 'red') };
  await withPreflight({ ...counting, offline: true }, steps).team(job(), io);
  await withPreflight(counting, steps).team(job({ addRoles: [] }), io);
  await withPreflight(counting, steps).team(job({ floor: undefined }), io);
  assert.equal(asked, 0);
});

test('GET /api/project-preflight is the last check; POST …/run is admins only, same origin, and runs (a test office’s scripted machine)', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'preflight-route-'));
  const dir = path.join(root, 'shop');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'PROJECT.md'), '# Shop\n\n## Decisions\n');
  const was = process.env.AGENT_OFFICE_TEST_MODE;
  process.env.AGENT_OFFICE_TEST_MODE = '1';
  clearPreflightRecords();
  useAudit(new AuditLog(path.join(root, 'audit')), () => {});
  t.after(() => {
    if (was === undefined) delete process.env.AGENT_OFFICE_TEST_MODE;
    else process.env.AGENT_OFFICE_TEST_MODE = was;
    useAudit(undefined);
    clearPreflightRecords();
    rmSync(root, { recursive: true, force: true });
  });
  let admin = false;
  const floor = { id: 'shop', dir, def: { repo: 'acme/shop' } } as unknown as Floor;
  const ctx = { cfg: { dataDir: path.join(root, 'data'), trustProxy: false }, floors: new Map([[floor.id, floor]]), meOf: () => ({ admin }), toFloor: () => {} } as unknown as Ctx;
  const call = async (method: 'GET' | 'POST', p: string, origin = 'http://office.test') => {
    const req = Object.assign(Readable.from([Buffer.from('{}')]), { method, headers: { host: 'office.test', origin } });
    let status = 0;
    let data: any;
    const res = { writeHead: (st: number) => ((status = st), res), end: (b: string) => void (data = JSON.parse(b)), headersSent: false };
    await projectPreflightRoutes.check.handle(ctx, { req, res, url: new URL(`http://office.test${p}`), path: p.split('?')[0], session: { account: { id: 'a1', name: 'Pat' } } } as never);
    return { status, data };
  };
  assert.deepEqual(await call('GET', '/api/project-preflight?floor=shop'), { status: 200, data: { running: false, admin: false } });
  assert.equal((await call('GET', '/api/project-preflight?floor=nope')).status, 404);
  assert.equal((await call('POST', '/api/project-preflight/run?floor=shop')).status, 403, 'not an admin');
  admin = true;
  assert.equal((await call('POST', '/api/project-preflight/run?floor=shop', 'http://elsewhere.test')).status, 403, 'another site');
  const started = await call('POST', '/api/project-preflight/run?floor=shop');
  assert.deepEqual([started.status, started.data.running], [202, true]);
  for (let i = 0; i < 50 && (await call('GET', '/api/project-preflight?floor=shop')).data.running; i++) await new Promise((r) => setTimeout(r, 20));
  const done = await call('GET', '/api/project-preflight?floor=shop');
  assert.equal(done.data.last.why, 'recheck');
  assert.deepEqual(machineRed(done.data.last.rows), [], 'the scripted machine is green');
  assert.equal(done.data.admin, true);
});
