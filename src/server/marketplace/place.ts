// Putting a checked package into the requesting agent's folder and committing it there as the office:
//   - a widget: the .mpk copied to <app>/widgets/<Studio Pro's file name>, and only that file committed
//     (`git commit -- <file>`), so whatever the agent has staged or half-done stays as it was;
//   - a module: only when nothing the install writes is changed in the agent's app: no tracked change in the
//     app (the install rewrites model files the agent may be editing) and no untracked file under the paths an
//     install writes (installPaths). Untracked tool files elsewhere (.claude/, .ai-context/, AGENTS.md,
//     bin/__pycache__ …) don't hold it up and are never committed. The install and the office's mx check after
//     it run in the office's own copy of the app at the agent's commit (./office-copy.ts), never in the agent's
//     folder: an install that needs another module first changes nothing there and names that module. Then,
//     only when the agent's branch and the install's paths haven't moved meanwhile, exactly the paths the
//     install changed are written into the agent's folder from the bytes set aside before the check, and
//     committed. Moved: the request waits and the office installs it again on top (the service's retry).
// The folder must still be on the branch the agent asked from. Commits carry the office's commit identity
// (workers/git-identity.ts officeGitEnv), never a token; nothing is pushed.

import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { findMpr } from '../liveapp/checkout.js';
import { officeGitEnv } from '../workers/git-identity.js';
import { runCommand } from '../wizard/run.js';
import { widgetFileName, type MarketplaceRequest, type PackageFacts } from '../../shared/marketplace.js';
import { childEnv, withHome, type Run } from './download.js';
import { installInCopy } from './office-copy.js';
import type { ModelCheck } from './verify.js';

export interface PlaceDeps {
  run?: Run;
  mxcli?: string;
  identity?: { name: string; email: string };
  /** The office's mx check of the app after a module install, before the commit (./verify.ts); none: not checked. */
  verify?: (mpr: string, pkg: PackageFacts) => Promise<ModelCheck>;
}

/**
 * `dirty`: something the install would write is changed in the app, so nothing was done (the service waits and
 * tries again); `blocking` the paths that hold it up; `moved`: those are new commits on the branch since the
 * office's copy, not uncommitted changes. `needs`: the install needed these modules first (nothing was changed in
 * the agent's folder). `check`: the mx check after a module install.
 */
export type Placed = { ok: true; commit: string; files: string[]; check?: Exclude<ModelCheck, { status: 'missing' }> } | { ok: false; error: string; dirty?: true; moved?: true; blocking?: string[]; needs?: string[] };

/** One `git status --porcelain -z` entry: its two-letter code and its path (from the top of the repository). */
export interface StatusEntry {
  code: string;
  path: string;
}

/** `git status --porcelain=v1 -z` read: renames and copies give their new path (the old one follows and is skipped). */
export function readStatusZ(out: string): StatusEntry[] {
  const parts = out.split('\0');
  const list: StatusEntry[] = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    if (t.length < 4) continue;
    const code = t.slice(0, 2);
    list.push({ code, path: t.slice(3) });
    if (code[0] === 'R' || code[0] === 'C') i++;
  }
  return list;
}

/**
 * The paths (from the app folder, lower case, '/' at the end for a folder) a module install writes: the model
 * (<app>.mpr, mprcontents/), the module's Java and JavaScript actions and theme, widgets/ and userlib/.
 */
export function installPaths(mprName: string, module: string): string[] {
  const m = module.toLowerCase();
  return [mprName.toLowerCase(), 'mprcontents/', `javasource/${m}/`, `javascriptsource/${m}/`, 'widgets/', `themesource/${m}/`, 'userlib/'];
}

/** Whether `rel` (a path from the app folder) is one an install writes. */
export const underInstall = (rel: string, paths: string[]) => {
  const p = rel.toLowerCase();
  return paths.some((x) => (x.endsWith('/') ? p.startsWith(x) : p === x));
};

/**
 * What holds a module install up, from the app's status (`-uall`, paths from the top, `appRel` the app folder's):
 * every tracked change in the app, and untracked files under the install's paths. Untracked files elsewhere
 * (an agent's tool files) never do.
 */
export function blockers(entries: StatusEntry[], appRel: string, paths: string[]): string[] {
  const inApp = (p: string) => (appRel === '.' ? p : p.startsWith(`${appRel}/`) ? p.slice(appRel.length + 1) : undefined);
  return entries.filter((e) => inApp(e.path) !== undefined && (e.code !== '??' || underInstall(inApp(e.path)!, paths))).map((e) => e.path);
}

/** A few paths in words: "a, b, c and 4 more". */
export const pathWords = (paths: string[], n = 8) => (paths.length > n ? `${paths.slice(0, n).join(', ')} and ${paths.length - n} more` : paths.join(', '));

async function git(deps: PlaceDeps, cwd: string, args: string[], home: string, env: Record<string, string> = {}) {
  const run = deps.run ?? runCommand;
  return run('git', args, { cwd, env: childEnv(home, { ...officeGitEnv(deps.identity), ...env }), timeoutMs: 300_000, allowFail: true });
}

const rel = (from: string, to: string) => path.relative(from, to).split(path.sep).join('/');

/** Places package `file` (already checked as `pkg`) for request `r` and commits it; what it did, or why not. */
export async function placeAndCommit(deps: PlaceDeps, r: MarketplaceRequest, file: string, pkg: PackageFacts): Promise<Placed> {
  // Said plainly before git is asked: a folder that isn't there made Windows report git itself as missing.
  if (!path.isAbsolute(r.folder)) return { ok: false, error: `${r.by.name}’s folder is recorded as a relative path (${r.folder}): it can ask again from its folder` };
  if (!(await stat(r.folder).then((s) => s.isDirectory(), () => false))) return { ok: false, error: `${r.by.name}’s folder isn’t there any more (${r.folder}): nothing was changed. It can ask again from the folder it works in now.` };
  return withHome(async (home) => {
    const branch = await git(deps, r.folder, ['rev-parse', '--abbrev-ref', 'HEAD'], home);
    if (branch.code !== 0) return { ok: false, error: `${r.by.name}’s folder isn’t a git checkout any more (${r.folder})` };
    const now = branch.stdout.trim();
    if (r.branch && now !== r.branch) return { ok: false, error: `${r.by.name}’s folder is on ${now} now, not ${r.branch} where it asked: nothing was changed. It can ask again from the branch it wants it on.` };
    let mpr: string | undefined;
    try {
      mpr = findMpr(r.folder);
    } catch {
      mpr = undefined;
    }
    if (!mpr) return { ok: false, error: `no Mendix app (.mpr) in ${r.by.name}’s folder` };
    const appDir = path.dirname(mpr);
    const top = await git(deps, r.folder, ['rev-parse', '--show-toplevel'], home);
    const root = top.code === 0 && top.stdout.trim() ? path.resolve(top.stdout.trim()) : r.folder;
    const message = `Add ${pkg.kind} ${pkg.name}${pkg.version ? ` ${pkg.version}` : ''} from the Mendix Marketplace (item ${r.id}, sha256 ${pkg.sha256.slice(0, 12)})\n\nAdded by Mx Office on ${r.by.name}’s request ${r.rid}.`;
    let files: string[];
    if (pkg.kind === 'widget') {
      const dest = path.join(appDir, 'widgets', widgetFileName(pkg));
      await mkdir(path.dirname(dest), { recursive: true });
      await copyFile(file, dest);
      files = [rel(root, dest)];
      const add = await git(deps, root, ['add', '--', files[0]], home);
      if (add.code !== 0) return { ok: false, error: `git couldn’t add ${files[0]}: ${add.tail.slice(-2).join(' ')}` };
      const c = await git(deps, root, ['commit', '-m', message, '--', files[0]], home);
      if (c.code !== 0) return { ok: false, error: `git couldn’t commit ${files[0]}: ${c.tail.slice(-2).join(' ')}` };
    } else {
      if (!deps.mxcli) return { ok: false, error: 'mxcli isn’t set up on the office’s machine (🔌 Connections › Paths): a module can’t be installed' };
      const appRel = rel(root, appDir) || '.';
      const paths = installPaths(path.basename(mpr), pkg.name);
      const status = async () => {
        const st = await git(deps, root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', appRel], home);
        return st.code === 0 ? readStatusZ(st.stdout) : undefined;
      };
      const dirty = (blocking: string[]): Placed => ({ ok: false, dirty: true, blocking, error: `${r.by.name}’s app has uncommitted changes a module install would run into (${pathWords(blocking, 5)}): a module install rewrites model files, so those are committed (or put aside) first, then the module is added` });
      const before = await status();
      if (!before) return { ok: false, error: `git couldn’t read the state of ${r.by.name}’s app` };
      const blocking = blockers(before, appRel, paths);
      if (blocking.length) return dirty(blocking);
      const head = (await git(deps, root, ['rev-parse', 'HEAD'], home)).stdout.trim();
      // Installed and checked in the office's own copy at that commit (./office-copy.ts): the agent's folder is untouched meanwhile.
      const g = (cwd: string, args: string[], env?: Record<string, string>) => git(deps, cwd, args, home, env);
      const done = await installInCopy({ git: g, mxcli: deps.mxcli, run: deps.run, ...(deps.verify ? { verify: deps.verify } : {}) }, { root, sha: head, appRel, mprName: path.basename(mpr), home, file, pkg });
      if (!done.ok) return done;
      files = done.changes.map((e) => e.path);
      if (!files.length) return { ok: false, error: 'mxcli said it installed the module, but nothing in the app changed' };
      const check = done.check;
      if (check?.status === 'missing') {
        const needs = check.needs;
        return { ok: false, needs, error: `${pkg.name} needs module${needs.length === 1 ? '' : 's'} ${needs.join(', ')} first: the office's mx check after the install found ${check.errors} error${check.errors === 1 ? '' : 's'}${check.codes?.length ? ` (${check.codes.join(', ')})` : ''} naming ${needs.length === 1 ? 'it' : 'them'}, and the app doesn't have ${needs.length === 1 ? 'it' : 'them'}. It was installed and checked in the office's own copy only: nothing in ${r.by.name}’s folder was changed, nothing was committed` };
      }
      // Before writing into the agent's folder: still on its branch, and nothing at the install's paths moved since the copy.
      const still = await git(deps, root, ['rev-parse', '--abbrev-ref', 'HEAD'], home);
      if (still.stdout.trim() !== now) return { ok: false, error: `${r.by.name}’s folder moved to ${still.stdout.trim()} while the office installed the module (it asked from ${now}): nothing was changed. It can ask again from the branch it wants it on.` };
      const mine = [...paths, ...files.map((f) => (appRel === '.' ? f : f.slice(appRel.length + 1)).toLowerCase())];
      const inApp = (f: string) => (appRel === '.' ? f : f.startsWith(`${appRel}/`) ? f.slice(appRel.length + 1) : undefined);
      const head2 = (await git(deps, root, ['rev-parse', 'HEAD'], home)).stdout.trim();
      if (head2 !== head) {
        const diff = await git(deps, root, ['diff', '--name-only', '-z', head, head2, '--', appRel], home);
        const hit = diff.code !== 0 ? [`the new commits on ${now}`] : diff.stdout.split('\0').filter((f) => f && inApp(f) !== undefined && underInstall(inApp(f)!, mine));
        if (hit.length) return { ok: false, dirty: true, moved: true, blocking: hit, error: `${r.by.name} committed model changes (${pathWords(hit, 5)}) while the office installed the module in its own copy: it installs it again on top of them` };
      }
      const after = await status();
      if (!after) return { ok: false, error: `git couldn’t read the state of ${r.by.name}’s app` };
      const late = blockers(after, appRel, mine);
      if (late.length) return dirty(late);
      // Exactly the install's paths, from the bytes set aside before the check.
      for (const e of done.changes) {
        const to = path.join(root, ...e.path.split('/'));
        if (e.code === ' D') await rm(to, { force: true });
        else {
          await mkdir(path.dirname(to), { recursive: true });
          await copyFile(path.join(done.saved, ...e.path.split('/')), to);
        }
      }
      // The paths as a NUL-separated file, read literally (a module brings hundreds of files; no command-line limit, no glob).
      const list = path.join(home, 'install-paths');
      await writeFile(list, files.join('\0'));
      const add = await git(deps, root, ['--literal-pathspecs', 'add', '-A', `--pathspec-from-file=${list}`, '--pathspec-file-nul'], home);
      if (add.code !== 0) return { ok: false, error: `git couldn’t add the module’s files: ${add.tail.slice(-2).join(' ')}` };
      // A rewritten tracked file of the same size within the same tick looks unchanged to git by its times: added again by content.
      const rewritten = done.changes.filter((e) => e.code === ' M').map((e) => e.path);
      if (rewritten.length) {
        const again = path.join(home, 'rewritten-paths');
        await writeFile(again, rewritten.join('\0'));
        const re = await git(deps, root, ['--literal-pathspecs', 'add', '--renormalize', `--pathspec-from-file=${again}`, '--pathspec-file-nul'], home);
        if (re.code !== 0) return { ok: false, error: `git couldn’t add the module’s files: ${re.tail.slice(-2).join(' ')}` };
      }
      const c = await git(deps, root, ['--literal-pathspecs', 'commit', '-m', message, `--pathspec-from-file=${list}`, '--pathspec-file-nul'], home);
      if (c.code !== 0) return { ok: false, error: `git couldn’t commit the module: ${c.tail.slice(-2).join(' ')}` };
      const sha = await git(deps, root, ['rev-parse', 'HEAD'], home);
      return { ok: true, commit: sha.stdout.trim(), files: files.slice(0, 200), ...(check ? { check } : {}) };
    }
    const sha = await git(deps, root, ['rev-parse', 'HEAD'], home);
    return { ok: true, commit: sha.stdout.trim(), files };
  });
}
