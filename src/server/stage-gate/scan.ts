// What git says about a project's stage waivers (shared/stage-gate.ts): PROJECT.md's register and the build log on the
// default branch (origin's, else the folder's HEAD) and on the team's recent branches main hasn't got yet, local and
// origin's (a real adoption sat on a Lead's branch for five and a half hours before it reached main), the project's
// first version of PROJECT.md (a waiver already there is how the project joined the toolkit), and the commit that added
// a waiver line (who, when). Local git only, never fetched here (the gate source and the budget fetch main), each
// branch tip read once.

import type { Git } from '../gitgraph/index.js';
import { mainOf } from '../testing/repo.js';
import { BUILD_LOG, REGISTER } from '../../shared/review-gate.js';
import { decisions } from '../summary/project.js';
import { logWaivers, registerWaivers, waiverKey, type LogWaiver, type RegisterWaiver } from '../../shared/stage-gate.js';

/** One waiver line as found on one branch. */
export interface Seen {
  reg: RegisterWaiver;
  key: string;
  /** `main` (the default branch, whatever its name) or a team branch's name. */
  ref: string;
  /** The tip the line was read at. */
  sha: string;
  log: LogWaiver[];
  projectMd: string;
}

/** One look at a project. */
export interface Look {
  /** It has the toolkit's register (a Decisions table on the default branch). */
  toolkit: boolean;
  /** The default branch's name and tip. */
  branch: string;
  sha: string;
  seen: Seen[];
  /** The keys of the waivers in the project's first PROJECT.md. */
  start: Set<string>;
}

/** How many of the team's newest branches are read, and how recent they must be. */
export const BRANCH_MAX = 12;
export const BRANCH_DAYS = 14;

/**
 * The team's recent branches main hasn't got: the folder's own (agents' worktrees share its repository, so a Lead's
 * branch is here before it is pushed) and origin's, newest first, one entry per tip.
 */
export async function teamBranches(dir: string, git: Git, main: string, now = Date.now()): Promise<{ name: string; sha: string }[]> {
  const out = await git(['for-each-ref', '--sort=-committerdate', `--count=${BRANCH_MAX * 2 + 4}`, '--format=%(refname)%09%(objectname)%09%(committerdate:unix)', `--no-merged=${main}`, 'refs/heads', 'refs/remotes/origin'], dir).catch(() => '');
  const since = now / 1000 - BRANCH_DAYS * 86_400;
  const seen = new Set<string>();
  const list: { name: string; sha: string }[] = [];
  for (const l of out.split(/\r?\n/)) {
    const [ref, sha, at] = l.split('\t');
    if (!ref || !sha || Number(at) < since || seen.has(sha) || ref === 'refs/remotes/origin/HEAD') continue;
    seen.add(sha);
    list.push({ name: ref.replace(/^refs\/(heads|remotes)\//, ''), sha });
  }
  return list.slice(0, BRANCH_MAX);
}

const show = (git: Git, dir: string, sha: string, file: string) => git(['show', `${sha}:${file}`], dir).catch(() => undefined);

/** Per floor folder: what each branch tip's register held (a tip read once), and the first register's keys. */
const tips = new Map<string, Map<string, { projectMd?: string; log?: string }>>();
const starts = new Map<string, { main: string; keys: Set<string> }>();

async function atTip(git: Git, dir: string, sha: string): Promise<{ projectMd?: string; log?: string }> {
  let m = tips.get(dir);
  if (!m) tips.set(dir, (m = new Map()));
  const hit = m.get(sha);
  if (hit) return hit;
  const projectMd = await show(git, dir, sha, REGISTER);
  // The build log only matters where the register has a waiver line.
  const log = projectMd && registerWaivers(projectMd).length ? await show(git, dir, sha, BUILD_LOG) : undefined;
  const got = { ...(projectMd !== undefined ? { projectMd } : {}), ...(log !== undefined ? { log } : {}) };
  if (m.size > 64) m.clear();
  m.set(sha, got);
  return got;
}

/** The keys of the waivers in the project's first PROJECT.md on the default branch (read once per tip it was asked at). */
async function startKeys(git: Git, dir: string, main: string): Promise<Set<string>> {
  const hit = starts.get(dir);
  if (hit && hit.main === main) return hit.keys;
  const out = await git(['log', '--diff-filter=A', '--format=%H', main, '--', REGISTER], dir).catch(() => '');
  const first = out.trim().split(/\r?\n/).filter(Boolean).at(-1);
  const keys = new Set(first ? registerWaivers(await show(git, dir, first, REGISTER)).map(waiverKey) : []);
  starts.set(dir, { main, keys });
  return keys;
}

/** The project's waivers on its default branch and the team's recent branches, or undefined with no git history. */
export async function lookWaivers(dir: string, git: Git, now = Date.now()): Promise<Look | undefined> {
  const m = await mainOf(dir).catch(() => undefined);
  if (!m) return undefined;
  const main = await atTip(git, dir, m.sha);
  const toolkit = /^##\s*Decisions/m.test(main.projectMd ?? '');
  const look: Look = { toolkit, branch: m.branch, sha: m.sha, seen: [], start: new Set() };
  if (!toolkit) return look;
  const refs = [{ ref: 'main', sha: m.sha }, ...(await teamBranches(dir, git, m.sha, now)).map((b) => ({ ref: b.name, sha: b.sha }))];
  for (const r of refs) {
    const t = r.ref === 'main' ? main : await atTip(git, dir, r.sha);
    if (!t.projectMd) continue;
    const log = logWaivers(t.log);
    for (const reg of registerWaivers(t.projectMd)) look.seen.push({ reg, key: waiverKey(reg), ref: r.ref, sha: r.sha, log, projectMd: t.projectMd });
  }
  if (look.seen.length) look.start = await startKeys(git, dir, m.sha);
  return look;
}

/**
 * Who added a waiver line and when: the oldest commit on `sha`'s history whose PROJECT.md change adds or drops that exact
 * line, or with `latest` the newest (the line is at `sha`, so that one put it back after it was taken out).
 */
export async function addedBy(dir: string, git: Git, sha: string, line: string, latest = false): Promise<{ by?: string; at?: number; sha?: string }> {
  const out = await git(['log', ...(latest ? ['-1'] : ['--reverse']), '--format=%H%x00%an%x00%ct', `-S${line}`, sha, '--', REGISTER], dir).catch(() => '');
  const first = out.trim().split(/\r?\n/).find(Boolean);
  if (!first) return {};
  const [c, an, ct] = first.split('\0');
  // Agents commit as "Name (Mx Office Lead Developer)": the name is the member's.
  const by = (an ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return { ...(by ? { by } : {}), ...(Number(ct) ? { at: Number(ct) * 1000 } : {}), ...(c ? { sha: c } : {}) };
}

/**
 * Whether the commit `sha` changed the register while the project was still at intake: its parent's PROJECT.md (none:
 * the first version) has no Decisions row for Stages 0–7 yet. A mode line (`Build type: poc`) set then is the
 * project's shape, decided at Stage P, not an agent's way past a stage.
 */
export async function atIntake(dir: string, git: Git, sha: string): Promise<boolean> {
  const before = await show(git, dir, `${sha}^`, REGISTER);
  if (before === undefined) return true;
  return !decisions(before).some((r) => /^[0-7]$/.test(r.stage.trim().replace(/^stage\s*/i, '')));
}

/** Lets go of a floor's cached reads (deleted, or the tests). */
export function forgetScan(dir: string): void {
  tips.delete(dir);
  starts.delete(dir);
}
