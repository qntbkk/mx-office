// The tool memory's list, office-wide (never per project): <data>/library/tools/tools.json, next to the installer cache
// (<data>/library/tools/cache/, ./cache.ts) and the Marketplace package library (<data>/library/marketplace/). Small,
// read once, then kept; every change is a durable write.

import path from 'node:path';
import { parseStoreSync } from '../durable/read.js';
import { writeJsonDurableSync } from '../durable/write.js';
import { kindOf, type ToolEntry } from '../../shared/tool-memory.js';

export const toolsDir = (dataDir: string) => path.join(dataDir, 'library', 'tools');
const fileOf = (dataDir: string) => path.join(toolsDir(dataDir), 'tools.json');

const cache = new Map<string, ToolEntry[]>();

/** An entry read back, or undefined when it isn't one. */
function entryOf(v: unknown): ToolEntry | undefined {
  const e = v as ToolEntry;
  if (!e || typeof e !== 'object' || typeof e.key !== 'string' || typeof e.name !== 'string' || !kindOf(e.kind) || !e.project || typeof e.project.name !== 'string') return undefined;
  return { ...e, projects: Array.isArray(e.projects) ? e.projects.filter((p) => typeof p === 'string') : [], uses: Number(e.uses) || 0, lastAt: Number(e.lastAt) || Number(e.at) || 0, at: Number(e.at) || 0, by: typeof e.by === 'string' ? e.by : '' };
}

/** Every remembered tool (a copy of the list; empty when there is none yet). */
export function toolEntries(dataDir: string): ToolEntry[] {
  const file = fileOf(dataDir);
  let list = cache.get(file);
  if (!list) {
    try {
      const v = parseStoreSync(file) as { entries?: unknown[] } | undefined;
      list = Array.isArray(v?.entries) ? v.entries.map(entryOf).filter((e): e is ToolEntry => !!e) : [];
    } catch {
      list = [];
    }
    cache.set(file, list);
  }
  return list.map((e) => ({ ...e, projects: [...e.projects] }));
}

/** Keeps the list (a durable write), only when it changed. */
export function saveToolEntries(dataDir: string, entries: ToolEntry[]): void {
  const file = fileOf(dataDir);
  if (JSON.stringify(cache.get(file) ?? []) === JSON.stringify(entries)) return;
  writeJsonDurableSync(file, { entries });
  cache.set(file, entries.map((e) => ({ ...e, projects: [...e.projects] })));
}

/** Forgets what was read (the tests). */
export function clearToolEntries(): void {
  cache.clear();
}
