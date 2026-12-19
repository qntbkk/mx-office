// Mendix Marketplace modules and widgets are kept by the Marketplace package library (server/marketplace/, where it
// is on this office: <data>/library/marketplace/<content id>/<version key>/facts.json and the package file). The tool
// memory never copies them: an entry for one is a pointer, and find looks here, read-only, so an agent is sent to
// office-marketplace add instead of the internet. A library that isn't there (an office without it) finds nothing.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { normName, type LibraryPointer, type ToolQuery } from '../../shared/tool-memory.js';

export const marketplaceLibraryDir = (dataDir: string) => path.join(dataDir, 'library', 'marketplace');

/** The kept Marketplace packages whose name, title or widget id is the query's (newest first, at most five). */
export function libraryPointers(dataDir: string, q: ToolQuery): LibraryPointer[] {
  if (q.kind && q.kind !== 'mendix-module' && q.kind !== 'mendix-widget') return [];
  const root = marketplaceLibraryDir(dataDir);
  const want = normName(q.name);
  const out: (LibraryPointer & { at: number })[] = [];
  let ids: string[] = [];
  try {
    ids = readdirSync(root);
  } catch {
    return [];
  }
  for (const id of ids) {
    let keys: string[] = [];
    try {
      keys = readdirSync(path.join(root, id));
    } catch {
      continue;
    }
    for (const key of keys) {
      let f: { contentId?: unknown; name?: unknown; title?: unknown; widgetIds?: unknown; kind?: unknown; version?: unknown; file?: unknown; lastAt?: unknown };
      try {
        f = JSON.parse(readFileSync(path.join(root, id, key, 'facts.json'), 'utf8'));
      } catch {
        continue;
      }
      if ((f.kind !== 'module' && f.kind !== 'widget') || typeof f.name !== 'string' || typeof f.file !== 'string') continue;
      if (q.kind === 'mendix-module' && f.kind !== 'module') continue;
      if (q.kind === 'mendix-widget' && f.kind !== 'widget') continue;
      const names = [f.name, typeof f.title === 'string' ? f.title : '', ...(Array.isArray(f.widgetIds) ? f.widgetIds.filter((w): w is string => typeof w === 'string') : [])].map(normName).filter(Boolean);
      if (!names.some((n) => n === want || n.endsWith(`.${want}`) || (want.length >= 4 && n.includes(want)))) continue;
      const version = typeof f.version === 'string' ? f.version : undefined;
      if (q.version && !(version ?? '').startsWith(q.version)) continue;
      const file = path.join(root, id, key, f.file.replace(/[^A-Za-z0-9_.-]/g, '_'));
      if (!existsSync(file)) continue;
      out.push({ name: f.name, kind: f.kind, ...(version ? { version } : {}), contentId: String(f.contentId ?? id), file, at: Number(f.lastAt) || 0 });
    }
  }
  return out
    .sort((a, b) => b.at - a.at)
    .slice(0, 5)
    .map(({ at: _at, ...p }) => p);
}
