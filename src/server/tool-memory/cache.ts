// The tool memory's installer cache: an installer or archive an agent downloaded and recorded (`office-tools record
// --file`) is copied once into <data>/library/tools/cache/<kind>/<name>/<version>/<its file>, with its sha256, so the
// next project installs from here instead of the internet. Bounded: at most TOOLS_CACHE_MAX_BYTES on disk, the least
// recently used copies go first (their entries stay, without the file), and a file no entry points at any more is
// swept (measured on disk, so a delete that failed is counted until it works). Only installer-like files are taken (an agent
// can't have the office copy a key file or a database into its folder by calling it an installer).

import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { ToolEntry, ToolKind } from '../../shared/tool-memory.js';
import { toolsDir } from './store.js';

/** The most the cache keeps on disk; past it, the least recently used copies are let go. */
export const TOOLS_CACHE_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** What an installer or archive is called. */
export const INSTALLER = /\.(msi|exe|zip|7z|tar|tgz|gz|xz|bz2|zst|whl|jar|nupkg|deb|rpm|pkg|dmg|appimage|tar\.gz|tar\.xz)$/i;

export const cacheDir = (dataDir: string) => path.join(toolsDir(dataDir), 'cache');
const safe = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || '_';

/** A file's sha256, read as a stream (installers are big). */
export function sha256Of(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

/** A regular file's size, or undefined. */
export async function fileSize(file: string): Promise<number | undefined> {
  try {
    const s = await stat(file);
    return s.isFile() ? s.size : undefined;
  } catch {
    return undefined;
  }
}

export type Cached = { ok: true; cached: NonNullable<ToolEntry['cached']> } | { ok: false; why: string };

/** Copies an installer into the cache (once per sha256): where it is now, or why it wasn't taken. */
export async function cacheInstaller(dataDir: string, kind: ToolKind, name: string, version: string | undefined, file: string, maxBytes = TOOLS_CACHE_MAX_BYTES): Promise<Cached> {
  if (!INSTALLER.test(file)) return { ok: false, why: `${path.basename(file)} isn’t an installer or archive (.msi, .exe, .zip, .tar.gz, .whl, .jar…), so it isn’t cached` };
  const root = path.resolve(cacheDir(dataDir));
  const inside = (dir: string) => path.resolve(file).toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep);
  if (inside(dataDir) && !inside(root)) return { ok: false, why: 'Files in the office’s own data folder aren’t cached' };
  const bytes = await fileSize(file);
  if (bytes === undefined) return { ok: false, why: `No file at ${file}, so nothing was cached` };
  if (bytes > maxBytes) return { ok: false, why: `${path.basename(file)} is bigger than the whole cache may be, so it isn’t cached` };
  const sha256 = await sha256Of(file);
  const dest = path.join(root, safe(kind), safe(name.toLowerCase()), safe(version ?? 'any'), safe(path.basename(file)));
  if (path.resolve(file) !== dest) {
    const had = (await fileSize(dest)) === bytes ? await sha256Of(dest).catch(() => '') : '';
    if (had !== sha256) {
      await mkdir(path.dirname(dest), { recursive: true });
      await copyFile(file, dest);
    }
  }
  return { ok: true, cached: { file: dest, bytes, sha256 } };
}

/** The cache's size: what the entries say they keep (on disk). */
export const cacheBytes = (entries: readonly ToolEntry[]): number => entries.reduce((n, e) => n + (e.cached?.bytes ?? 0), 0);

/** A file not in any entry this long is let go by the next trim (younger: a record may be copying it right now). */
export const ORPHAN_GRACE_MS = 10 * 60_000;

/** Deletes a file: true once it is gone (or never was), false when it is still there (open on Windows, an antivirus scan). */
export async function removeFile(file: string): Promise<boolean> {
  try {
    await rm(file, { force: true });
    return true;
  } catch {
    return (await fileSize(file)) === undefined;
  }
}

/** Every file in the cache folder, its size and when it was written: what is really on disk. */
export async function cacheFiles(root: string): Promise<{ file: string; bytes: number; mtimeMs: number }[]> {
  const out: { file: string; bytes: number; mtimeMs: number }[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    const items = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const it of items) {
      const p = path.join(dir, it.name);
      if (it.isDirectory() && depth < 6) await walk(p, depth + 1);
      else if (it.isFile()) {
        const s = await stat(p).catch(() => undefined);
        if (s) out.push({ file: p, bytes: s.size, mtimeMs: s.mtimeMs });
      }
    }
  };
  await walk(root, 0);
  return out;
}

/** A path as a comparable key (Windows paths aren't case-sensitive). */
export const fileKey = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

/**
 * Keeps the cache within `maxBytes`, measured on disk: files no entry points at (an older copy a new record replaced,
 * one a forget couldn't delete) go first, then the least recently used copies (not `keep`). An entry loses `cached`
 * only once its file is really gone: one that can't be deleted now (open, being scanned) stays counted and is tried
 * again on the next trim. Returns the entries that let theirs go. `o.remove`: the tests' (a file that won't go).
 */
export async function trimCache(dataDir: string, entries: ToolEntry[], keep: string | undefined, maxBytes = TOOLS_CACHE_MAX_BYTES, o: { now?: number; remove?: (file: string) => Promise<boolean> } = {}): Promise<ToolEntry[]> {
  const now = o.now ?? Date.now();
  const remove = o.remove ?? removeFile;
  const files = await cacheFiles(cacheDir(dataDir));
  const owned = new Set(entries.flatMap((e) => (e.cached ? [fileKey(e.cached.file)] : [])));
  const onDisk = new Map(files.map((f) => [fileKey(f.file), f.bytes]));
  let total = 0;
  for (const f of files) {
    if (!owned.has(fileKey(f.file)) && now - f.mtimeMs >= ORPHAN_GRACE_MS && (await remove(f.file))) continue;
    total += f.bytes;
  }
  const gone: ToolEntry[] = [];
  const oldest = entries.filter((e) => e.cached && e.key !== keep).sort((a, b) => a.lastAt - b.lastAt);
  for (const e of oldest) {
    if (total <= maxBytes) break;
    const bytes = onDisk.get(fileKey(e.cached!.file)) ?? 0;
    if (!(await remove(e.cached!.file))) continue;
    total -= bytes;
    delete e.cached;
    gone.push(e);
  }
  return gone;
}

/** Deletes an entry's cached file (Forget on the setup panel): false when it is still there (the next trim tries again). */
export async function dropCached(e: ToolEntry): Promise<boolean> {
  return e.cached ? removeFile(e.cached.file) : true;
}
