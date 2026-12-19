// The office-wide Marketplace package library: every package the office downloaded, or a Project Manager gave
// it that matched the request outright, that passed the package check, kept once (by sha256) under the office's
// data folder, so the next project that asks for the same item and version gets it from here instead of the
// internet (./service.ts approve). The office's own download is authoritative: it replaces a PM's file of the same
// version, and a PM's file is used only when the office can't download (the card and the audit say which):
//   <data>/library/marketplace/<content id>/<version, or sha-<12> when none is known>/<its file>.mpk
//   <data>/library/marketplace/<content id>/<key>/facts.json   kind, names, bundled widgets, version, sha256,
//                                                              source, who, first and last use, projects
// A copy is read back only when its sha256 still matches (a changed file is dropped, and the office downloads
// again). Bounded: at most LIBRARY_MAX_BYTES, the least recently used copies go first. Never a token.

import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { writeTextDurable } from '../durable/write.js';
import { compareVersions, isVersion, type LibraryEntry, type MarketplaceKind, type PackageFacts } from '../../shared/marketplace.js';

/** The most the library keeps on disk; past it, the least recently used copies are let go. */
export const LIBRARY_MAX_BYTES = 2 * 1024 * 1024 * 1024;

const safe = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, '_');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const KINDS: readonly MarketplaceKind[] = ['widget', 'module'];

export const libraryDir = (dataDir: string) => path.join(dataDir, 'library', 'marketplace');

/** A facts.json read back, or undefined when it isn't one. */
function entryOf(v: unknown): LibraryEntry | undefined {
  const e = v as LibraryEntry;
  if (!e || typeof e !== 'object' || typeof e.contentId !== 'string' || typeof e.key !== 'string' || typeof e.name !== 'string' || typeof e.file !== 'string' || typeof e.sha256 !== 'string' || !KINDS.includes(e.kind)) return undefined;
  return { ...e, widgetIds: Array.isArray(e.widgetIds) ? e.widgetIds : [], projects: Array.isArray(e.projects) ? e.projects : [], uses: Number(e.uses) || 0, lastAt: Number(e.lastAt) || 0, firstAt: Number(e.firstAt) || 0 };
}

export interface KeepArgs {
  contentId: string;
  /** The version it is known to be: the package's own, else the one the office downloaded it as. */
  version?: string;
  pkg: PackageFacts;
  bytes: Buffer;
  file: string;
  source: 'download' | 'file';
  by: string;
  project: string;
  title?: string;
}

export class PackageLibrary {
  private cache?: Promise<LibraryEntry[]>;
  constructor(
    private readonly dataDir: string,
    private readonly now: () => number = Date.now,
    readonly maxBytes = LIBRARY_MAX_BYTES,
  ) {}

  private dir(e: Pick<LibraryEntry, 'contentId' | 'key'>) {
    return path.join(libraryDir(this.dataDir), safe(e.contentId), safe(e.key));
  }

  /** Where an entry's package file is. */
  file(e: Pick<LibraryEntry, 'contentId' | 'key' | 'file'>) {
    return path.join(this.dir(e), safe(e.file));
  }

  /** Every kept package, the most recently used first. */
  list(): Promise<LibraryEntry[]> {
    this.cache ??= this.scan().catch(() => []);
    return this.cache;
  }

  private async scan(): Promise<LibraryEntry[]> {
    const root = libraryDir(this.dataDir);
    const out: LibraryEntry[] = [];
    for (const id of await readdir(root).catch(() => [] as string[])) {
      for (const key of await readdir(path.join(root, id)).catch(() => [] as string[])) {
        const text = await readFile(path.join(root, id, key, 'facts.json'), 'utf8').catch(() => undefined);
        if (!text) continue;
        try {
          const e = entryOf(JSON.parse(text));
          if (e) out.push(e);
        } catch {
          // not a facts file: left alone
        }
      }
    }
    return out.sort((a, b) => b.lastAt - a.lastAt);
  }

  /** The copy of item `contentId` at exactly `version`. */
  async find(contentId: string, version: string): Promise<LibraryEntry | undefined> {
    return (await this.list()).find((e) => e.contentId === contentId && e.version === version);
  }

  /** The newest copy of item `contentId`: the highest version, else (none has one) the most recently used. */
  async newest(contentId: string): Promise<LibraryEntry | undefined> {
    const all = (await this.list()).filter((e) => e.contentId === contentId);
    const versioned = all.filter((e) => e.version).sort((a, b) => compareVersions(b.version!, a.version!));
    return versioned[0] ?? all[0];
  }

  /** The most recently used module named `name` (a dependency's content id, when the office has seen it). */
  async moduleNamed(name: string): Promise<LibraryEntry | undefined> {
    return (await this.list()).find((e) => e.kind === 'module' && e.name.toLowerCase() === name.toLowerCase());
  }

  /** An entry's package bytes, only while they still match its sha256; a changed or missing file drops the entry. */
  async read(e: LibraryEntry): Promise<Buffer | undefined> {
    const bytes = await readFile(this.file(e)).catch(() => undefined);
    if (bytes && sha256(bytes) === e.sha256) return bytes;
    await this.remove(e.contentId, e.key);
    return undefined;
  }

  /**
   * Keeps a checked package (once: the same sha256 is only marked used); the entry it is in the library as. The
   * office's own download is the authoritative copy of an item: it takes the place of a PM's file of the same
   * version (or the same bytes, then marked downloaded); otherwise the first copy of a version stays.
   */
  async keep(x: KeepArgs): Promise<LibraryEntry> {
    const list = await this.list();
    const same = list.find((e) => e.contentId === x.contentId && e.sha256 === x.pkg.sha256);
    if (same && same.source === 'file' && x.source === 'download') {
      const next: LibraryEntry = { ...same, source: 'download', by: x.by };
      await this.write(next);
      return this.used(next, x.project);
    }
    if (same) return this.used(same, x.project);
    // A version number only as a folder name (never '..' or another path): else the sha's first 12.
    const key = isVersion(x.version) ? x.version : `sha-${x.pkg.sha256.slice(0, 12)}`;
    const taken = list.find((e) => e.contentId === x.contentId && e.key === key);
    if (taken && taken.source === 'file' && x.source === 'download') await this.remove(taken.contentId, taken.key);
    else if (taken) return this.used(taken, x.project);
    const at = this.now();
    const e: LibraryEntry = {
      contentId: x.contentId,
      key,
      ...(isVersion(x.version) ? { version: x.version } : {}),
      kind: x.pkg.kind,
      name: x.pkg.name,
      widgetIds: x.pkg.widgetIds,
      ...(x.pkg.bundled?.length ? { bundled: x.pkg.bundled } : {}),
      ...(x.title ? { title: x.title } : {}),
      file: safe(path.basename(x.file)) || 'package.mpk',
      sha256: x.pkg.sha256,
      bytes: x.bytes.length,
      source: x.source,
      by: x.by,
      firstAt: at,
      lastAt: at,
      projects: [x.project],
      uses: 1,
    };
    await mkdir(this.dir(e), { recursive: true });
    await writeFile(this.file(e), x.bytes);
    await this.write(e);
    await this.prune(e);
    return e;
  }

  /** Marks an entry used for `project` now. */
  async used(e: LibraryEntry, project: string): Promise<LibraryEntry> {
    const next: LibraryEntry = { ...e, lastAt: this.now(), uses: e.uses + 1, projects: e.projects.includes(project) ? e.projects : [...e.projects, project].slice(-50) };
    await this.write(next);
    return next;
  }

  /** Lets an entry go (an admin's Remove, a changed file, the size bound); whether there was one. */
  async remove(contentId: string, key: string): Promise<boolean> {
    const had = (await this.list()).some((e) => e.contentId === contentId && e.key === key);
    await rm(this.dir({ contentId, key }), { recursive: true, force: true }).catch(() => undefined);
    this.cache = undefined;
    return had;
  }

  private async write(e: LibraryEntry) {
    await writeTextDurable(path.join(this.dir(e), 'facts.json'), JSON.stringify(e, null, 2));
    this.cache = undefined;
  }

  /** Over the bound: the least recently used copies go, never `keep` (the one just kept). */
  private async prune(keep: LibraryEntry) {
    const list = await this.list();
    let total = list.reduce((n, e) => n + e.bytes, 0);
    for (const e of [...list].sort((a, b) => a.lastAt - b.lastAt)) {
      if (total <= this.maxBytes) break;
      if (e.contentId === keep.contentId && e.key === keep.key) continue;
      await this.remove(e.contentId, e.key);
      total -= e.bytes;
    }
  }
}
