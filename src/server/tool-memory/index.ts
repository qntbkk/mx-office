// 🧰 The office's tool memory (shared/tool-memory.ts): what was installed for its projects on this computer, office-wide,
// so the next project reuses it instead of finding and downloading it again. Agents record an install (`office-tools
// record`, MCP tools_record, ../hooks/office-tools.ts) and ask before downloading anything (`office-tools find`, MCP
// tools_find): a tool still on this computer, or an installer in the office's cache (./cache.ts), comes back with the
// path or command to reuse it. Mendix Marketplace modules and widgets point at the Marketplace package library
// (./library.ts), never copied. The machine check (project-preflight) reads it for its fix hints, the setup panel lists
// it (GET /api/tool-memory) and an admin can forget an entry. Records and forgets are audited (tool-memory.recorded,
// tool-memory.forgotten); kept in <data>/library/tools/.

import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../office/context.js';
import { agent, audit, human } from '../audit/index.js';
import type { MachineRow } from '../../shared/project-preflight.js';
import {
  findNote,
  isMarketplaceKind,
  rememberedHint,
  reuseLine,
  ROW_TOOLS,
  scrub,
  toolKey,
  toolLine,
  toolMatches,
  type FoundTool,
  type LibraryPointer,
  type ToolEntry,
  type ToolMemoryView,
  type ToolProject,
  type ToolQuery,
  type ToolRecordAsk,
} from '../../shared/tool-memory.js';
import { cacheBytes, cacheInstaller, dropCached, fileKey, fileSize, removeFile, sha256Of, trimCache, TOOLS_CACHE_MAX_BYTES } from './cache.js';
import { libraryPointers } from './library.js';
import { saveToolEntries, toolEntries } from './store.js';

/** The biggest installed file whose sha256 is taken when `path` names one file. */
const HASH_MAX_BYTES = 512 * 1024 * 1024;
/** At most this many answers to one find. */
const FIND_MAX = 5;

export interface ToolMemoryDeps {
  dataDir: string;
  now(): number;
  /** The cache's bound (TOOLS_CACHE_MAX_BYTES; the tests set a small one). */
  maxBytes?: number;
  exists?(p: string): boolean;
}

export interface Who {
  by: string;
  workerId?: string;
  project: ToolProject;
}

const there = (d: ToolMemoryDeps, p: string | undefined) => !!p && (d.exists ?? existsSync)(p);
const presence = (d: ToolMemoryDeps, e: ToolEntry) => ({ path: there(d, e.path), cached: there(d, e.cached?.file) });
const isPresent = (d: ToolMemoryDeps, e: ToolEntry) => {
  const p = presence(d, e);
  return p.path || p.cached || (!e.path && !e.cached);
};

export interface Recorded {
  entry: ToolEntry;
  created: boolean;
  note: string;
}

/** Records an install (or adds to the one already remembered under the same kind, name and version). Audited. */
export async function recordTool(d: ToolMemoryDeps, ask: ToolRecordAsk, who: Who): Promise<Recorded> {
  const now = d.now();
  const key = toolKey(ask.kind, ask.name, ask.version);
  const notes: string[] = [];
  let cached: ToolEntry['cached'];
  if (isMarketplaceKind(ask.kind)) {
    notes.push('Marketplace modules and widgets are kept by the office’s package library: this is only a pointer (ask for one with office-marketplace add, never download it yourself).');
  } else if (ask.file && ask.cache) {
    const c = await cacheInstaller(d.dataDir, ask.kind, ask.name, ask.version, ask.file, d.maxBytes ?? TOOLS_CACHE_MAX_BYTES).catch((e: Error) => ({ ok: false as const, why: `Couldn’t cache ${path.basename(ask.file!)}: ${e.message}` }));
    if (c.ok) cached = c.cached;
    else notes.push(c.why);
  }
  let sha256: string | undefined;
  if (ask.path && !isMarketplaceKind(ask.kind)) {
    const n = await fileSize(ask.path);
    if (n !== undefined && n <= HASH_MAX_BYTES) sha256 = await sha256Of(ask.path).catch(() => undefined);
  }
  const entries = toolEntries(d.dataDir);
  const had = entries.find((e) => e.key === key);
  const e: ToolEntry = had ?? { key, name: ask.name, kind: ask.kind, project: who.project, by: who.by, at: now, projects: [], lastAt: now, uses: 0 };
  if (ask.version) e.version = ask.version;
  // Scrubbed here too: whatever reaches the list was never a credential (shared/tool-memory.ts scrub).
  for (const k of ['path', 'command', 'source', 'note'] as const) if (ask[k]) e[k] = scrub(ask[k]!);
  if (cached) {
    // Another installer for the same tool and version replaces the one kept: the older copy goes (else the trim's sweep takes it).
    if (e.cached && fileKey(e.cached.file) !== fileKey(cached.file)) await removeFile(e.cached.file);
    e.cached = cached;
  }
  if (sha256) e.sha256 = sha256;
  if (isMarketplaceKind(ask.kind)) e.library = 'marketplace';
  if (!e.projects.includes(who.project.name)) e.projects.push(who.project.name);
  e.lastAt = now;
  if (!had) entries.push(e);
  const trimmed = await trimCache(d.dataDir, entries, key, d.maxBytes ?? TOOLS_CACHE_MAX_BYTES);
  if (trimmed.length) notes.push(`The cache let ${trimmed.length} older installer${trimmed.length === 1 ? '' : 's'} go to stay within its size.`);
  saveToolEntries(d.dataDir, entries);
  audit.record({
    floor: who.project.id,
    actor: agent(who.by, who.workerId),
    action: 'tool-memory.recorded',
    target: { kind: 'tool', id: key, label: `${e.name}${e.version ? ` ${e.version}` : ''}` },
    summary: `${had ? 'Recorded again' : 'Remembered'}: ${toolLine(e)}`,
    details: { kind: e.kind, version: e.version, path: e.path, cached: cached ? { bytes: cached.bytes, sha256: cached.sha256 } : undefined, library: e.library },
    severity: 'info',
  });
  const head = had ? `Already remembered ${e.name}${e.version ? ` ${e.version}` : ''}: updated with what you said.` : `Remembered ${e.name}${e.version ? ` ${e.version}` : ''} for every project on this computer.`;
  return { entry: e, created: !had, note: [head, ...(cached ? [`Its installer is cached at ${cached.file} (sha256 ${cached.sha256.slice(0, 12)}…).`] : []), ...notes].join(' ') };
}

export interface Found {
  note: string;
  found: FoundTool[];
  library: LibraryPointer[];
  /** The answer in lines (what the command prints after the note). */
  lines: string[];
}

/** What the office has for a query: tools on this computer or cached first, then Marketplace library pointers. */
export function findTools(d: ToolMemoryDeps, q: ToolQuery, project?: string): Found {
  const entries = toolEntries(d.dataDir);
  const found = entries
    .filter((e) => toolMatches(e, q))
    .map((e): FoundTool => {
      const p = presence(d, e);
      return { entry: e, usable: p.path || p.cached, reuse: reuseLine(e, p) };
    })
    .sort((a, b) => Number(b.usable) - Number(a.usable) || b.entry.lastAt - a.entry.lastAt)
    .slice(0, FIND_MAX);
  const library = libraryPointers(d.dataDir, q);
  if (found.some((f) => f.usable)) {
    const now = d.now();
    for (const f of found.filter((x) => x.usable)) {
      const e = entries.find((x) => x.key === f.entry.key)!;
      e.uses += 1;
      e.lastAt = now;
      if (project && !e.projects.includes(project)) e.projects.push(project);
    }
    saveToolEntries(d.dataDir, entries);
  }
  const lines = [...found.map((f) => f.reuse), ...library.map((p) => `Marketplace package library: ${p.name}${p.version ? ` ${p.version}` : ''} (${p.kind}, content id ${p.contentId}) kept at ${p.file}: office-marketplace add --id ${p.contentId} --kind ${p.kind}${p.version ? ` --version ${p.version}` : ''} --name ${p.name}`)];
  return { note: findNote(q, found, library), found, library, lines };
}

/** What the setup panel shows: every entry, the most recently used first, with whether it is on this computer. */
export function toolMemoryView(d: ToolMemoryDeps): ToolMemoryView {
  const entries = toolEntries(d.dataDir).sort((a, b) => b.lastAt - a.lastAt);
  return { entries: entries.map((e) => ({ ...e, present: isPresent(d, e) })), cacheBytes: cacheBytes(entries), maxBytes: d.maxBytes ?? TOOLS_CACHE_MAX_BYTES };
}

/** Forgets an entry and deletes its cached installer (an admin, from the setup panel). Audited. */
export async function forgetTool(d: ToolMemoryDeps, key: string, by: { name: string; id?: string }): Promise<boolean> {
  const entries = toolEntries(d.dataDir);
  const e = entries.find((x) => x.key === key);
  if (!e) return false;
  // A cached installer that can't be deleted now (open, being scanned) is no entry's any more: the next trim sweeps it.
  const deleted = await dropCached(e);
  saveToolEntries(
    d.dataDir,
    entries.filter((x) => x.key !== key),
  );
  const what = e.cached ? (deleted ? ' and deleted its cached installer' : '; its cached installer couldn’t be deleted now (in use), the cache’s next trim deletes it') : '';
  audit.record({ actor: human(by.name, by.id), action: 'tool-memory.forgotten', target: { kind: 'tool', id: key, label: `${e.name}${e.version ? ` ${e.version}` : ''}` }, summary: `Forgot ${toolLine(e)}${what}`, severity: 'notice' });
  return true;
}

/**
 * The machine check's rows with what the office remembers: a row that isn't ok gets, first in its fix, the remembered
 * tool that is still on this computer (a JDK to point JAVA_HOME at, a real Python, the Playwright command).
 */
export function withRemembered(d: Pick<ToolMemoryDeps, 'dataDir' | 'exists'>, rows: MachineRow[]): MachineRow[] {
  const entries = toolEntries(d.dataDir);
  if (!entries.length) return rows;
  const dd: ToolMemoryDeps = { ...d, now: Date.now };
  return rows.map((r) => {
    const q = r.status === 'ok' ? undefined : ROW_TOOLS[r.id];
    if (!q) return r;
    const e = entries.filter((x) => !isMarketplaceKind(x.kind) && toolMatches(x, q) && (presence(dd, x).path || presence(dd, x).cached)).sort((a, b) => b.lastAt - a.lastAt)[0];
    if (!e) return r;
    const hint = rememberedHint(r.id, e);
    return { ...r, fix: r.fix ? `${hint} ${r.fix}` : hint };
  });
}

/** The office's tool memory (its data folder). */
export const toolMemoryDeps = (ctx: Pick<Ctx, 'cfg'>): ToolMemoryDeps => ({ dataDir: ctx.cfg.dataDir, now: Date.now });
