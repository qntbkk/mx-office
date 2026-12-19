// The office's own calls to mxcli for the Marketplace, each a child process with stdin closed and a time limit
// (wizard/run.ts): `marketplace info` (the item's title, publisher and licence for the card) and `marketplace
// download` (the .mpk), both with the office's Mendix token as MENDIX_PAT in THAT child's environment only, and
// `marketplace install --file` for a module (no token at all). Every child gets a home folder of its own, so
// mxcli can't fall back on a login stored in the machine user's ~/.mxcli, and the office's environment with
// every GitHub, Mendix and Claude token taken out. What a child says is redacted before anyone sees it.

import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCommand, type RunOptions, type RunResult } from '../wizard/run.js';
import { redactor } from '../wizard/admin-token.js';
import type { MarketplaceInfo } from '../../shared/marketplace.js';

export type Run = (cmd: string, args: string[], opts: RunOptions) => Promise<RunResult>;

/** Variables never passed to these children (the token goes in by name, only where it's needed). */
export const SCRUBBED_VARS = ['MENDIX_PAT', 'MENDIX_TOKEN', 'MX_PAT', 'MXCLI_PROFILE', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'TYPESAFE_API_KEY'];

/** A child's environment: the office's, scrubbed, with `home` as its home folder and `extra` on top. */
export function childEnv(home: string, extra: Record<string, string> = {}, base: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(base)) if (!SCRUBBED_VARS.includes(k.toUpperCase())) env[k] = v;
  env.HOME = home;
  env.USERPROFILE = home;
  env.GH_PROMPT_DISABLED = '1';
  env.GIT_TERMINAL_PROMPT = '0';
  return { ...env, ...extra };
}

/** Runs `fn` with a fresh, empty home folder, removed afterwards. */
export async function withHome<T>(fn: (home: string) => Promise<T>): Promise<T> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'mx-office-mkt-'));
  try {
    return await fn(home);
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface MxcliCall {
  mxcli: string;
  token?: string;
  run?: Run;
  cwd: string;
}

/** What a failed child said, redacted, in a line. */
export const said = (r: RunResult, token?: string) => {
  const hide = redactor([token]);
  return hide(r.tail.filter((l) => !/vibe-coded PoC/i.test(l)).slice(-3).join(' ').slice(0, 400)) || `mxcli exited with ${r.code}`;
};

/**
 * Downloads item `id` at `version` (the latest without one) into the empty folder `dir`, under mxcli's own file
 * name (the CDN's, which often carries the version: XLSReport-v8.3.3.mpk); the file's path, or the error in words.
 */
export async function download(c: MxcliCall, id: string, version: string | undefined, dir: string): Promise<{ file: string } | string> {
  if (!c.token) return 'no Mendix token';
  const run = c.run ?? runCommand;
  return withHome(async (home) => {
    // A folder (said with a trailing '/') keeps the download's own name.
    const args = ['marketplace', 'download', id, ...(version ? ['--version', version] : []), '-o', `${dir.split(path.sep).join('/')}/`];
    const r = await run(c.mxcli, args, { cwd: dir, env: childEnv(home, { MENDIX_PAT: c.token! }), timeoutMs: 180_000, allowFail: true });
    if (r.code !== 0) return downloadWhy(id, said(r, c.token));
    const got = (await readdir(dir).catch(() => [] as string[])).filter((f) => /\.mpk$/i.test(f));
    return got.length ? { file: path.join(dir, got[0]) } : `mxcli said it downloaded item ${id}, but no .mpk is there`;
  });
}

/**
 * A failed download in words a person can act on. The Marketplace Content API mxcli uses (marketplace-api.mendix.com/v1)
 * serves public content and the content private to the token owner's company, so an item that isn't found, or is
 * forbidden, is most often private to another company (or the token's user isn't in the company that owns it), or
 * the id or version is wrong. A rejected token is said as that.
 */
export function downloadWhy(id: string, said: string): string {
  const s = said.toLowerCase();
  if (/\b401\b|unauthori[sz]ed|invalid (token|pat)|expired|not logged in|no credentials/.test(s)) return `mxcli couldn’t download it: the Mendix token was refused (expired, revoked, or not a Personal Access Token). Renew it in 🔌 Connections › Mendix, or use a package file. mxcli said: ${said}`;
  if (/\b40[34]\b|forbidden|not found|no such (content|item)|access denied|does not exist|no version/.test(s))
    return `mxcli couldn’t download item ${id}: the Marketplace didn’t show it to the office’s token. Company-private Marketplace content is only visible to a token whose user belongs to the company that owns it, so either the item is private to a company that token’s user isn’t in, or the id or version is wrong. Use a token of a user in that company (🔌 Connections › Mendix), or a package file. mxcli said: ${said}`;
  return `mxcli couldn’t download it: ${said}`;
}

/** The first of `keys` in `o` that holds a string, trimmed (a number said as one). */
const pick = (o: Record<string, unknown> | undefined, keys: string[]): string | undefined => {
  for (const k of keys) {
    const v = o?.[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 160);
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return undefined;
};

/**
 * What `mxcli marketplace info <id> --json` says, read for the card. Its shape (mxcli's JSON names):
 * { contentId, publisher, type, categories: [{name}], supportCategory, licenseUrl?, isPrivate,
 *   latestVersion?: { name, versionId, versionNumber, minSupportedMendixVersion, publicationDate, releaseNotes? } },
 * where latestVersion.name is the LISTING's title ("Excel Exporter"), never the package's own name, and the
 * licence is only a link. A top-level name or licence string is taken first, should a later mxcli add one.
 */
export function readInfo(o: Record<string, unknown>): MarketplaceInfo | undefined {
  const lv = o.latestVersion && typeof o.latestVersion === 'object' ? (o.latestVersion as Record<string, unknown>) : undefined;
  const type = pick(o, ['type', 'contentType']) ?? '';
  const info: MarketplaceInfo = {
    title: pick(o, ['name', 'title', 'displayName']) ?? pick(lv, ['name', 'title']),
    publisher: pick(o, ['publisher', 'vendor', 'author', 'company', 'supplier']),
    licence: pick(o, ['license', 'licence', 'licenseType', 'licenseName', 'licenseUrl']),
    latest: pick(lv, ['versionNumber', 'version']) ?? pick(o, ['latestVersion', 'versionNumber', 'version', 'latest']),
    kind: /widget/i.test(type) ? 'widget' : /module/i.test(type) ? 'module' : undefined,
  };
  for (const k of Object.keys(info) as (keyof MarketplaceInfo)[]) if (info[k] === undefined) delete info[k];
  return Object.values(info).some(Boolean) ? info : undefined;
}

/** The item's title, publisher, licence, latest version and kind (`mxcli marketplace info <id> --json`), or nothing when it can't be read. */
export async function lookUp(c: MxcliCall, id: string): Promise<MarketplaceInfo | undefined> {
  if (!c.token) return undefined;
  const run = c.run ?? runCommand;
  try {
    return await withHome(async (home) => {
      const r = await run(c.mxcli, ['marketplace', 'info', id, '--json'], { cwd: c.cwd, env: childEnv(home, { MENDIX_PAT: c.token! }), timeoutMs: 30_000, allowFail: true });
      if (r.code !== 0) return undefined;
      // mxcli's banner line comes first: the JSON starts at the first brace.
      const json = r.stdout.slice(r.stdout.indexOf('{'));
      return readInfo(JSON.parse(json) as Record<string, unknown>);
    });
  } catch {
    return undefined;
  }
}

/** Installs module package `file` into the app at `mpr` (`mxcli marketplace install --file`, no token); the error in words, or undefined. */
export async function installModule(c: MxcliCall, file: string, mpr: string): Promise<string | undefined> {
  const run = c.run ?? runCommand;
  return withHome(async (home) => {
    const r = await run(c.mxcli, ['marketplace', 'install', '--file', file, '-p', mpr], { cwd: c.cwd, env: childEnv(home), timeoutMs: 300_000, allowFail: true });
    return r.code === 0 ? undefined : `mxcli couldn’t install the module: ${said(r)}`;
  });
}
