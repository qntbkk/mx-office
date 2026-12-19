// After a module install and before the office commits it (./place.ts): the office's own mx check of the
// app, run the way the security gate runs it (security-gate/check.ts): `mxcli docker check`, which updates the
// pluggable widget definitions first (and has been seen collapsing a split model), so it only ever runs on the
// office's own copy of the app (./office-copy.ts), never an agent's folder, with the mx of the project's Mendix
// version (pickForCheck), one heavy check at a time office-wide, within VERIFY_TIMEOUT_MS. What it reads:
//   missing   errors in the installed module's documents that name a module the app doesn't have (CE1613
//             "The selected entity 'MxModelReflection.Token' no longer exists." at Microflow 'XLSReport.…'):
//             a dependency, so place.ts commits nothing and the request says "needs module … first";
//   errors    other errors (committed; said, since some may have been there before the install);
//   pass      no errors;
//   unchecked it couldn't run (no mxcli, a test office, no verdict, the time limit): committed as before, said.

import path from 'node:path';
import { stripNoise } from '../model/mxcli.js';
import type { MxOut } from '../testing/mxcli-run.js';
import type { MxTool } from '../testing/mxcli-tool.js';
import { parseMxCheck } from '../../shared/security.js';
import type { ModelCheckNote, PackageFacts } from '../../shared/marketplace.js';

/** How long the check after an install may take (the PM's click waits on it). */
export const VERIFY_TIMEOUT_MS = 10 * 60_000;

export type ModelCheck = ModelCheckNote | { status: 'missing'; needs: string[]; errors: number; codes?: string[] };

export interface VerifyDeps {
  /** The office's mxcli for this project's checks, or why there is none (testing/mxcli-tool.ts mxcliFor). */
  tool(): Promise<MxTool | { why: string }>;
  /** The mxbuild of the project's Mendix version for this app, when one is found (security-gate/check.ts pickForCheck). */
  mxbuild(mpr: string): string | undefined;
  run(bin: string, args: string[], cwd: string, timeout: number): Promise<MxOut>;
  /** One heavy check at a time office-wide. */
  limit?<T>(fn: () => Promise<T>): Promise<T>;
}

/** A code or a message that says a referenced element isn't there. */
const GONE = /\[CE1613\]|no longer exists|does not exist|could not be found|cannot be found|not found/i;
/** 'Module.Element' (quoted) in a message; a widget id (com.example.widget.…) is not a module's element. */
const QUALIFIED = /'([A-Za-z_][A-Za-z0-9_]*)\.[A-Za-z_][A-Za-z0-9_.]*'/g;

/**
 * The modules an install needs first, from mx check's output: modules named in "isn't there" errors raised in
 * the installed module's own documents (new with the install by construction), that aren't the installed module,
 * System, or a module the app has (`inApp`, when the office could list them).
 */
export function missingModules(out: string, installed: string, inApp?: string[]): string[] {
  const have = new Set([installed, 'System', ...(inApp ?? [])].map((m) => m.toLowerCase()));
  const found = new Set<string>();
  const mine = new RegExp(`['"\\s(]${installed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`, 'i');
  const gone = out.replace(/\r/g, '').split('\n').filter((l) => /^\s*\[error\]/i.test(l) && GONE.test(l));
  // Raised in the installed module's documents; when no line says where it was raised, every such line, but only
  // against the app's own module list (without it, an older broken reference could be blamed on the install).
  const located = gone.filter((l) => mine.test(l));
  for (const line of located.length || !inApp ? located : gone) {
    // The message is the first quoted part; where it was raised is after it.
    const msg = /"([^"]*)"/.exec(line)?.[1] ?? line;
    for (const m of msg.matchAll(QUALIFIED)) {
      const mod = m[1];
      const dotted = m[0].slice(1, -1).split('.');
      if (dotted.length > 2 && mod === mod.toLowerCase()) continue;
      if (!have.has(mod.toLowerCase())) found.add(mod);
    }
  }
  return [...found].sort();
}

/** The app's module names from `mxcli --json -c "show modules;"`, or undefined when they couldn't be read. */
export function modulesFromJson(out: string): string[] | undefined {
  try {
    const body = stripNoise(out);
    const rows = JSON.parse(body.slice(body.indexOf('['))) as unknown;
    if (!Array.isArray(rows)) return undefined;
    const names = rows.map((r) => (r && typeof r === 'object' ? ((r as Record<string, unknown>).Name ?? (r as Record<string, unknown>).Module ?? (r as Record<string, unknown>).name) : undefined)).filter((n): n is string => typeof n === 'string' && !!n);
    return names.length ? names : undefined;
  } catch {
    return undefined;
  }
}

/** One mx check's run read as a verdict on the install of `installed`. */
export function readCheck(o: MxOut, installed: string, inApp?: string[]): ModelCheck {
  if (o.startError) return { status: 'unchecked', why: `mxcli didn't start: ${o.startError}` };
  if (o.killed) return { status: 'unchecked', why: `mx check ran past ${Math.round(VERIFY_TIMEOUT_MS / 60_000)} min and was stopped` };
  const text = `${o.stdout}\n${o.stderr}`;
  const p = parseMxCheck(text);
  const codes = p.codes.slice(0, 5).map((c) => c.code);
  if (p.passed && o.code === 0) return { status: 'pass', errors: 0, warnings: p.warnings };
  if (p.errors !== undefined && p.errors > 0) {
    const needs = missingModules(text, installed, inApp);
    if (needs.length) return { status: 'missing', needs, errors: p.errors, codes };
    return { status: 'errors', errors: p.errors, warnings: p.warnings, codes };
  }
  return { status: 'unchecked', why: `mx check gave no verdict (exit ${o.code ?? '?'})` };
}

/** The office's mx check of the app at `mpr` right after `pkg` was installed into it; never rejects. */
export async function verifyInstall(d: VerifyDeps, mpr: string, pkg: Pick<PackageFacts, 'name'>): Promise<ModelCheck> {
  try {
    const tool = await d.tool();
    if ('why' in tool) return { status: 'unchecked', why: tool.why };
    const once = async () => {
      const mxbuild = d.mxbuild(mpr);
      const cwd = path.dirname(mpr);
      const out = await d.run(tool.bin, ['docker', 'check', '-p', mpr, ...(mxbuild ? ['--mxbuild-path', path.dirname(mxbuild)] : [])], cwd, VERIFY_TIMEOUT_MS);
      const p = parseMxCheck(`${out.stdout}\n${out.stderr}`);
      // The app's modules are only asked for when there are errors to tell a dependency from.
      const inApp = p.errors ? modulesFromJson((await d.run(tool.bin, ['--json', '-p', mpr, '-c', 'show modules;'], cwd, 120_000)).stdout) : undefined;
      return readCheck(out, pkg.name, inApp);
    };
    return await (d.limit ? d.limit(once) : once());
  } catch (err) {
    return { status: 'unchecked', why: `the check couldn't run: ${(err as Error).message.slice(0, 200)}` };
  }
}

/** A check's outcome in a sentence, for the agent's message and the card. */
export function checkWords(c: ModelCheckNote | undefined): string {
  if (!c) return '';
  if (c.status === 'pass') return `The office's mx check passed after the install (0 errors${c.warnings ? `, ${c.warnings} warning${c.warnings === 1 ? '' : 's'}` : ''}).`;
  if (c.status === 'errors') return `The office's mx check found ${c.errors} error${c.errors === 1 ? '' : 's'} after the install${c.codes?.length ? ` (${c.codes.join(', ')})` : ''}; some may have been there before: look at them before using it.`;
  return `The model wasn't checked after the install (${c.why ?? 'the check couldn’t run'}): run mx check before using it.`;
}
