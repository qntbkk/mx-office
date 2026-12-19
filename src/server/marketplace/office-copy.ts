// A module install and the office's mx check after it, in the office's own copy of the agent's app (./place.ts),
// never in the agent's worktree: `mxcli docker check` updates the pluggable widget definitions first and has
// been seen collapsing a split (v2) model back to one file, and the agent keeps working in its folder while the
// install and the check run (minutes, more while another heavy check holds the queue). So:
//   copy     the agent's commit, read from its repository's objects with a private index (GIT_INDEX_FILE,
//            --work-tree) into a fresh folder under the office's temporary home: nothing is written in the
//            agent's folder or its repository's index;
//   install  `mxcli marketplace install --file` into the copy's app (./download.ts installModule);
//   changes  what the install changed in the copy against that index (diff-files and the untracked files,
//            never HEAD, which the agent may move meanwhile), each changed file's bytes set aside at once;
//   check    the office's mx check (./verify.ts) on the copy, which may change the copy freely: what is
//            committed is the set-aside bytes, never what the check left.
// place.ts then writes exactly those paths into the agent's folder, once it has checked nothing there moved.

import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { PackageFacts } from '../../shared/marketplace.js';
import { installModule, type Run } from './download.js';
import type { StatusEntry } from './place.js';
import type { ModelCheck } from './verify.js';

/** One git run (place.ts's: the office's identity, the temporary home), with extra environment. */
export type Git = (cwd: string, args: string[], env?: Record<string, string>) => Promise<{ code: number | null; tail: string[]; stdout: string }>;

export interface CopyDeps {
  git: Git;
  mxcli: string;
  run?: Run;
  verify?: (mpr: string, pkg: PackageFacts) => Promise<ModelCheck>;
}

export interface CopyJob {
  /** The agent's repository's top folder, the commit to copy, and the app folder in it ('.' at the top). */
  root: string;
  sha: string;
  appRel: string;
  /** The .mpr's file name. */
  mprName: string;
  /** The office's temporary folder for this placement (removed after it). */
  home: string;
  file: string;
  pkg: PackageFacts;
}

/** changes: what the install changed (paths from the top), its bytes under `saved` (same paths); check: the mx check's verdict. */
export type Installed = { ok: true; changes: StatusEntry[]; saved: string; check?: ModelCheck } | { ok: false; error: string };

const tail = (r: { tail: string[] }) => r.tail.slice(-2).join(' ');

/** Installs `job.pkg` into an office copy of the agent's app at `job.sha`, checks it there; what changed, saved aside. */
export async function installInCopy(d: CopyDeps, job: CopyJob): Promise<Installed> {
  const gitDir = await d.git(job.root, ['rev-parse', '--absolute-git-dir']);
  if (gitDir.code !== 0 || !gitDir.stdout.trim()) return { ok: false, error: `git couldn’t find the repository of the agent’s folder: ${tail(gitDir)}` };
  const copy = path.join(job.home, 'app');
  const saved = path.join(job.home, 'installed');
  await mkdir(copy, { recursive: true });
  const env = { GIT_INDEX_FILE: path.join(job.home, 'copy.index'), GIT_OPTIONAL_LOCKS: '0' };
  const g = (args: string[]) => d.git(copy, ['-c', 'core.longpaths=true', `--git-dir=${gitDir.stdout.trim()}`, `--work-tree=${copy}`, ...args], env);
  const read = await g(['read-tree', job.sha]);
  if (read.code !== 0) return { ok: false, error: `git couldn’t read commit ${job.sha.slice(0, 7)}: ${tail(read)}` };
  // Without -u: the index keeps no file times, so what changed is told by content after the install, never by a
  // time that a same-size rewrite within the same tick would leave as it was.
  const out = await g(['checkout-index', '-a', '-f']);
  if (out.code !== 0) return { ok: false, error: `git couldn’t copy the app at ${job.sha.slice(0, 7)}: ${tail(out)}` };
  const appDir = job.appRel === '.' ? copy : path.join(copy, ...job.appRel.split('/'));
  const mpr = path.join(appDir, job.mprName);
  const err = await installModule({ mxcli: d.mxcli, run: d.run, cwd: appDir }, job.file, mpr);
  if (err) return { ok: false, error: err };
  // Against the private index, never HEAD; the refresh compares every file's content (the index has no times).
  await g(['update-index', '-q', '--refresh']);
  const tracked = await g(['diff-files', '--name-status', '-z', '--', job.appRel]);
  const untracked = await g(['ls-files', '--others', '--exclude-standard', '-z', '--', job.appRel]);
  if (tracked.code !== 0 || untracked.code !== 0) return { ok: false, error: `git couldn’t read what the install changed: ${tail(tracked.code !== 0 ? tracked : untracked)}` };
  const changes: StatusEntry[] = [];
  const parts = tracked.stdout.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i] && parts[i + 1]) changes.push({ code: parts[i] === 'D' ? ' D' : ' M', path: parts[i + 1] });
  for (const p of untracked.stdout.split('\0').filter(Boolean)) changes.push({ code: '??', path: p });
  // Set aside before the check runs: the check may rewrite the copy.
  for (const c of changes.filter((x) => x.code !== ' D')) {
    const to = path.join(saved, ...c.path.split('/'));
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(path.join(copy, ...c.path.split('/')), to);
  }
  const check = changes.length && d.verify ? await d.verify(mpr, job.pkg) : undefined;
  return { ok: true, changes, saved, ...(check ? { check } : {}) };
}
