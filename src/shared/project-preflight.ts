// 🩺 A project's machine check (server/project-preflight/, the setup panel's Machine check section): what a
// Mendix project's agents need on this computer that the office's first-run check doesn't look at. In a real
// migration every one of these was found halfway through a stage: Java not where JAVA_HOME said, only the
// Microsoft Store's python stub on PATH, the wrong Playwright browser build, and PostgreSQL refusing the
// office's own login for hours while the agents tried shims. Each row here is run, never only looked for:
// Java and Python 3 are executed, the Playwright cache is read for the build the office's playwright-core
// expects, PostgreSQL gets a real `select 1` with the Live app's login, and the toolkit's own
// `bin/doctor.sh --quick` is run and its rows read. A red row holds "Hire the project team" with one card.
// Pure, no Node imports: the page, the server and the tests use it.

import type { FixId } from './first-run-fix.js';

/** ok: there and working. warn: worth a look, nothing held. fail: red, hiring the team waits for it. */
export type MachineStatus = 'ok' | 'warn' | 'fail';

export interface MachineRow {
  /** java, python3, chromium, postgres, bash, jq, mxcli, doctor, or doctor:<n> for one of doctor.sh's own rows. */
  id: string;
  label: string;
  status: MachineStatus;
  /** What was found: "openjdk version 21.0.5", "Python 3.12.7 (C:\…\python.exe)". Never a secret. */
  text: string;
  /** What to do about it, when it isn't ok. */
  fix?: string;
  /** A command to type for it (the Playwright browser). */
  command?: string;
  /** First-run setup's one-click Fix for it (shared/first-run-fix.ts), where there is one. */
  fixId?: FixId;
  /** doctor.sh's section the row came from ("Build toolchain (mxbuild model verification)"). */
  section?: string;
}

export interface MachineCheck {
  /** When it finished. */
  at: number;
  /** How long it took. */
  ms: number;
  /** Why it ran: before hiring the team, Re-check on the setup panel, the card's answer. */
  why: MachineWhy;
  /** A toolkit project (PROJECT.md with a Decisions register): Python 3, bash and doctor.sh were looked at too. */
  toolkit: boolean;
  rows: MachineRow[];
}

export type MachineWhy = 'hire' | 'recheck' | 'card' | 'stage-unknown';

/** What GET /api/project-preflight answers. */
export interface MachineView {
  last?: MachineCheck;
  running: boolean;
  /** An open card about it (the escalation's id). */
  card?: string;
  admin?: boolean;
}

export const MACHINE_LABEL: Record<string, string> = {
  java: 'Java',
  python3: 'Python 3',
  chromium: 'Playwright browser',
  postgres: 'PostgreSQL login (Live app)',
  bash: 'Git Bash',
  jq: 'jq',
  mxcli: 'mxcli',
  doctor: 'Toolkit doctor (bin/doctor.sh --quick)',
};

/** The red rows: hiring waits for each. doctor.sh's summary row is left out when its own FAIL rows say it. */
export function machineRed(rows: readonly MachineRow[]): MachineRow[] {
  const fails = rows.filter((r) => r.status === 'fail');
  const doctorRows = fails.some((r) => r.id.startsWith('doctor:'));
  return fails.filter((r) => !(doctorRows && r.id === 'doctor'));
}

/** The Microsoft Store's python stub (…\AppData\Local\Microsoft\WindowsApps\python3.exe): it opens the Store, it runs nothing. */
export const isStoreStub = (p: string): boolean => /[\\/]WindowsApps[\\/]/i.test(p);

/** "3.12.7" from what `python -c "import sys; print(sys.version.split()[0])"` printed; undefined when it isn't a Python 3. */
export function python3Version(out: string): string | undefined {
  const m = /^\s*(3\.\d+(?:\.\d+)?)\b/m.exec(out);
  return m?.[1];
}

/** `java -version`'s first line ("openjdk version "21.0.5" 2024-10-15"), and the version in it. */
export function javaVersion(out: string): { line: string; version?: string } | undefined {
  const line = out.split(/\r?\n/).find((l) => /version\s+"[^"]+"/i.test(l))?.trim();
  if (!line) return undefined;
  return { line, version: /version\s+"([^"]+)"/i.exec(line)?.[1] };
}

const DOCTOR_ROW = /^ {2}(ok|WARN|FAIL) {2,}(.*\S)\s*$/;
const DOCTOR_NOTE = /^ {8}(.*\S)\s*$/;

/**
 * doctor.sh's output read into rows: each WARN and FAIL line (with the notes under it as what to do), then one
 * summary row from its Verdict and exit code (0 ready, 1 warnings, 2 something required missing). ok lines are
 * counted, not shown. Anything else it exits with is a doctor that couldn't run.
 */
export function parseDoctor(out: string, code: number): MachineRow[] {
  const rows: MachineRow[] = [];
  let section: string | undefined;
  let last: MachineRow | undefined;
  let oks = 0;
  let verdict: string | undefined;
  let inVerdict = false;
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
    if (!line.trim()) continue;
    const row = DOCTOR_ROW.exec(line);
    if (row) {
      last = undefined;
      if (row[1] === 'ok') {
        oks++;
        continue;
      }
      last = { id: `doctor:${rows.length + 1}`, label: section ?? 'Toolkit doctor', status: row[1] === 'FAIL' ? 'fail' : 'warn', text: row[2], ...(section ? { section } : {}) };
      rows.push(last);
      continue;
    }
    const note = DOCTOR_NOTE.exec(line);
    if (note) {
      if (last) last.fix = last.fix ? `${last.fix} ${note[1]}`.slice(0, 600) : note[1];
      continue;
    }
    if (/^ {2}\S/.test(line)) {
      if (inVerdict && /thing\(s\) to sort out|^\s*Ready\b/.test(line)) verdict = line.trim();
      continue;
    }
    if (/^\S/.test(line)) {
      section = line.trim().slice(0, 80);
      inVerdict = /^Verdict\b/.test(section);
      last = undefined;
    }
  }
  const fails = rows.filter((r) => r.status === 'fail').length;
  const warns = rows.length - fails;
  if (code !== 0 && code !== 1 && code !== 2) {
    const said = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1);
    return [{ id: 'doctor', label: MACHINE_LABEL.doctor, status: 'warn', text: `doctor.sh couldn’t run (exit ${code}${said ? `: ${said.slice(0, 200)}` : ''})`, fix: 'Run bin/doctor.sh --quick <project> from the toolkit in Git Bash to see why.' }];
  }
  const counts = `${oks} ok, ${warns} warning${warns === 1 ? '' : 's'}, ${fails} to sort out`;
  const summary: MachineRow = {
    id: 'doctor',
    label: MACHINE_LABEL.doctor,
    status: code === 0 ? 'ok' : code === 1 ? 'warn' : 'fail',
    text: verdict ? `${verdict.slice(0, 200)} (${counts})` : code === 0 ? `Ready (${counts})` : counts,
  };
  return [summary, ...rows];
}

export const MACHINE_RECHECK_OPTION = 'I fixed it: check the machine again';
export const MACHINE_LATER_OPTION = 'Leave it for now';

const rowLine = (r: MachineRow) => `- ${r.label}: ${r.text}${r.fix ? ` → ${r.fix}` : ''}${r.command ? ` (run: ${r.command})` : ''}`;

/** The one card a red machine check raises: what is red, what to do, where the Fix buttons are. */
export function machineCard(red: readonly MachineRow[], project: string): { title: string; details: string; options: string[]; recommendation: string } {
  const names = red.map((r) => r.label);
  const fixable = red.filter((r) => r.fixId).map((r) => r.label);
  return {
    title: `Machine check: ${names.length === 1 ? names[0] : `${names.length} things`} to fix before the team is hired`,
    details: [
      `The office checked this computer for ${project} and found ${red.length === 1 ? 'one thing' : `${red.length} things`} the agents would trip over halfway through a stage:`,
      red.map(rowLine).join('\n'),
      `Hiring the project team waits until the machine check is green.${fixable.length ? ` ${fixable.join(', ')} ${fixable.length === 1 ? 'has' : 'have'} a 🔧 Fix button on the project's setup panel (🧰 Project setup › 🩺 Machine check), the same fix first-run setup runs.` : ''} Fix the rest by hand, then press 🔄 Re-check there (or answer “${MACHINE_RECHECK_OPTION}”) and Retry the setup.`,
    ].join('\n\n'),
    options: [MACHINE_RECHECK_OPTION, MACHINE_LATER_OPTION],
    recommendation: MACHINE_RECHECK_OPTION,
  };
}

/** Whether the card's answer puts it off (Leave it for now); anything else checks the machine again. */
export const machineLater = (verdict: string, text: string | undefined): boolean => verdict === 'dismiss' || /^(go with:\s*)?leave\b/i.test((text ?? '').trim());

/** What "Hire the project team" says when the machine check is red (the setup's Retry runs it again). */
export function hireRefusal(red: readonly MachineRow[]): string {
  return `The machine check found ${red.length === 1 ? 'one thing' : `${red.length} things`} to fix before the team is hired: ${red.map((r) => `${r.label} (${r.text.slice(0, 120)})`).join('; ')}. Fix ${red.length === 1 ? 'it' : 'them'} on the project's setup panel (🧰 Project setup › 🩺 Machine check, 🔧 Fix where there is one), then Retry`;
}

/** One line for the stage-unknown card: what the last machine check found red, or that it was green. */
export function machineLine(c: MachineCheck | undefined): string | undefined {
  if (!c) return undefined;
  const red = machineRed(c.rows);
  const when = new Date(c.at).toISOString().slice(0, 16).replace('T', ' ');
  return red.length ? `The last machine check (${when} UTC) found: ${red.map((r) => `${r.label}: ${r.text.slice(0, 100)}`).join('; ')}.` : `The last machine check (${when} UTC) was green, so look at gate-check itself.`;
}
