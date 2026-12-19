// 🧰 The office's tool memory (server/tool-memory/): what was installed for its projects on this computer, kept office-wide
// (not per project), so the next project reuses it instead of finding and downloading it from the internet again. In a
// real migration the agents fetched Python 3.12, a JDK, a Playwright browser build and PostgreSQL client settings one by
// one, some of them twice, and the next project would have done it all over. Agents record an install with
// `office-tools record` and ask `office-tools find` before downloading anything (bin/office-tools.js); the machine check
// reads it for its fix hints (project-preflight), and the setup panel lists it. Mendix Marketplace modules and widgets
// are kept by the Marketplace package library: an entry for one is only a pointer. Pure: no Node, no fs.

/** What kind of thing was installed. */
export type ToolKind = 'system' | 'npm' | 'pip' | 'playwright' | 'java' | 'mendix-module' | 'mendix-widget';

export const TOOL_KINDS: readonly ToolKind[] = ['system', 'npm', 'pip', 'playwright', 'java', 'mendix-module', 'mendix-widget'];

export const KIND_LABEL: Record<ToolKind, string> = {
  system: 'System tool',
  npm: 'npm package',
  pip: 'pip package',
  playwright: 'Playwright browser',
  java: 'Java',
  'mendix-module': 'Mendix module',
  'mendix-widget': 'Mendix widget',
};

/** Marketplace kinds: kept by the Marketplace package library (an entry here only points at it). */
export const isMarketplaceKind = (k: ToolKind): boolean => k === 'mendix-module' || k === 'mendix-widget';

export interface ToolProject {
  id: string;
  name: string;
}

/** One remembered install. Never a secret: URLs and commands are scrubbed of credentials before they are kept. */
export interface ToolEntry {
  /** kind:name@version, normalised (toolKey). */
  key: string;
  name: string;
  version?: string;
  kind: ToolKind;
  /** Where it is installed (a folder or the program). */
  path?: string;
  /** The command that installs or uses it again. */
  command?: string;
  /** Where it came from (a URL without credentials, a registry). */
  source?: string;
  note?: string;
  /** The installer file the office keeps in its cache. */
  cached?: { file: string; bytes: number; sha256: string };
  /** sha256 of the installed file, when `path` is one file. */
  sha256?: string;
  /** The project it was first installed for, by whom, and when. */
  project: ToolProject;
  by: string;
  at: number;
  /** Every project that recorded it or was given it by find, by name. */
  projects: string[];
  /** Last recorded or found, and how often find gave it out (the cache lets the least recently used go first). */
  lastAt: number;
  uses: number;
  /** An entry for a Marketplace module or widget: the package library keeps the file. */
  library?: 'marketplace';
}

/** What an agent records (POST /office/workers/tools op record). */
export interface ToolRecordAsk {
  name: string;
  kind: ToolKind;
  version?: string;
  path?: string;
  command?: string;
  source?: string;
  note?: string;
  /** An installer file to copy into the office's cache. */
  file?: string;
  /** Copy `file` into the cache (default true). */
  cache: boolean;
}

export interface ToolQuery {
  name: string;
  version?: string;
  kind?: ToolKind;
}

/** One answer to find: the entry, whether it can be reused here, and how. */
export interface FoundTool {
  entry: ToolEntry;
  /** Its path or cached file is on this computer now. */
  usable: boolean;
  /** One line: what to reuse and how. */
  reuse: string;
}

/** A Marketplace package the package library keeps (a pointer: <data>/library/marketplace/…). */
export interface LibraryPointer {
  name: string;
  kind: 'module' | 'widget';
  version?: string;
  contentId: string;
  file: string;
}

/** What the setup panel shows (GET /api/tool-memory). */
export interface ToolMemoryView {
  entries: (ToolEntry & { present: boolean })[];
  cacheBytes: number;
  maxBytes: number;
  admin?: boolean;
}

const KIND_ALIASES: Record<string, ToolKind> = {
  system: 'system',
  'system tool': 'system',
  tool: 'system',
  program: 'system',
  npm: 'npm',
  node: 'npm',
  pip: 'pip',
  python: 'pip',
  pypi: 'pip',
  playwright: 'playwright',
  browser: 'playwright',
  'playwright browser': 'playwright',
  java: 'java',
  jdk: 'java',
  jre: 'java',
  'mendix-module': 'mendix-module',
  'mendix module': 'mendix-module',
  module: 'mendix-module',
  'mendix-widget': 'mendix-widget',
  'mendix widget': 'mendix-widget',
  widget: 'mendix-widget',
};

/** A kind as an agent wrote it, or undefined. */
export const kindOf = (v: unknown): ToolKind | undefined => (typeof v === 'string' ? KIND_ALIASES[v.trim().toLowerCase()] : undefined);

/** A name as it is compared: lower case, spaces and underscores as dashes. */
export const normName = (s: string): string =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9.+@/-]/g, '');

/** Names that are the same thing to an agent looking for it. */
const SAME: readonly (readonly string[])[] = [
  ['python', 'python3', 'py', 'cpython'],
  ['java', 'jdk', 'openjdk', 'temurin', 'temurin-jdk', 'adoptium', 'jre', 'eclipse-temurin'],
  ['chromium', 'chromium-headless-shell', 'chrome-headless-shell', 'playwright-chromium', 'headless-shell'],
  ['postgres', 'postgresql', 'psql', 'pg', 'postgresql-client'],
  ['node', 'nodejs', 'node.js'],
  ['git', 'git-for-windows', 'git-bash', 'gitbash', 'bash'],
];

const groupOf = (n: string): readonly string[] | undefined => SAME.find((g) => g.includes(n));

/** `long` is `short` with a version or build after it (chromium-headless-shell-1243, python3.12, jdk-21.0.5). */
const versioned = (long: string, short: string): boolean => {
  if (short.length < 2 || !long.startsWith(short)) return false;
  const rest = long.slice(short.length);
  return /^[-@.]?v?\d[\w.+-]*$/.test(rest);
};
const baseOf = (n: string): string => n.replace(/[-@.]?v?\d[\w.+-]*$/, '');

export const toolKey = (kind: ToolKind, name: string, version?: string): string => `${kind}:${normName(name)}@${(version ?? '').trim().toLowerCase()}`;

/** Whether an entry is what the query asks for: the same name (or one known to be the same thing), the version as a prefix. */
export function toolMatches(e: Pick<ToolEntry, 'name' | 'version' | 'kind'>, q: ToolQuery): boolean {
  if (q.kind && e.kind !== q.kind) return false;
  const a = normName(e.name);
  const b = normName(q.name);
  if (!b) return false;
  const g = groupOf(b) ?? groupOf(baseOf(b));
  const named = a === b || (!!g && (g.includes(a) || g.includes(baseOf(a)))) || versioned(a, b) || versioned(b, a);
  if (!named) return false;
  const want = q.version?.trim().toLowerCase();
  return !want || (e.version ?? '').toLowerCase().startsWith(want);
}

/** Text with credentials taken out: user:password@ in URLs, token-like query parameters, PGPASSWORD=… and the like. */
export function scrub(s: string): string {
  return s
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1')
    .replace(/([?&](?:token|access_token|key|api_key|apikey|sig|signature|password|pass|pat|secret|code)=)[^&\s"']+/gi, '$1***')
    .replace(/\b([A-Z][A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|_KEY|_PAT))=("[^"]*"|'[^']*'|\S+)/g, '$1=***');
}

const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = scrub(v.replace(/[\r\n\t]+/g, ' ').trim()).slice(0, max);
  return t || undefined;
};

/** An agent's record request, checked; a string says what is wrong. */
export function readRecordAsk(body: unknown): ToolRecordAsk | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = text(b.name, 120);
  if (!name || !normName(name)) return 'Say what you installed: name';
  const kind = kindOf(b.kind);
  if (!kind) return `Say its kind: one of ${TOOL_KINDS.join(', ')}`;
  const version = text(b.version, 60);
  const out: ToolRecordAsk = { name, kind, cache: b.cache !== false };
  for (const [k, max] of [['path', 500], ['command', 500], ['source', 500], ['note', 500], ['file', 500]] as const) {
    const v = text(b[k], max);
    if (v) out[k] = v;
  }
  if (version) out.version = version;
  return out;
}

/** A find request, checked; a string says what is wrong. */
export function readQuery(body: unknown): ToolQuery | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = text(b.name, 120);
  if (!name || !normName(name)) return 'Say what to look for: name';
  const kind = b.kind === undefined || b.kind === '' ? undefined : kindOf(b.kind);
  if (b.kind !== undefined && b.kind !== '' && !kind) return `kind is one of ${TOOL_KINDS.join(', ')}`;
  const version = text(b.version, 60);
  return { name, ...(version ? { version } : {}), ...(kind ? { kind } : {}) };
}

/** Bytes in words: 0 B, 12 KB, 3.4 MB, 1.2 GB. */
export function bytesText(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

/** One entry as a line: name, version, where, and for which project. */
export function toolLine(e: ToolEntry): string {
  const where = e.path ? ` at ${e.path}` : e.cached ? ` (installer cached at ${e.cached.file})` : '';
  return `${e.name}${e.version ? ` ${e.version}` : ''} (${KIND_LABEL[e.kind]})${where}, installed for ${e.project.name} on ${day(e.at)}`;
}

/** How to reuse a found entry, in a line. */
export function reuseLine(e: ToolEntry, present: { path: boolean; cached: boolean }): string {
  const head = `${e.name}${e.version ? ` ${e.version}` : ''} (${KIND_LABEL[e.kind]})`;
  const parts: string[] = [];
  if (e.path && present.path) parts.push(`installed at ${e.path}`);
  if (e.cached && present.cached) parts.push(`installer cached at ${e.cached.file} (sha256 ${e.cached.sha256.slice(0, 12)}…, ${bytesText(e.cached.bytes)})`);
  if (e.command) parts.push(`${parts.length ? 'reuse with' : 'install with'}: ${e.command}`);
  if (e.note) parts.push(`note: ${e.note}`);
  const gone = !(e.path && present.path) && !(e.cached && present.cached);
  return `${head}: ${parts.join('; ') || 'no path or file kept'}${gone && (e.path || e.cached) ? ' (gone from this computer now)' : ''} · first installed for ${e.project.name} by ${e.by} on ${day(e.at)}`;
}

/** What find says, before the lines. */
export function findNote(q: ToolQuery, found: readonly FoundTool[], library: readonly LibraryPointer[]): string {
  const usable = found.filter((f) => f.usable);
  if (usable.length) return `The office already has ${q.name}: reuse it instead of downloading it again (and record it with office-tools record only if you install something new).`;
  if (library.length) return `The Marketplace package library already keeps ${q.name}: ask for it with office-marketplace add (the office adds its kept copy), never download it yourself.`;
  if (found.length) return `The office remembers ${q.name}, but has no copy of it on this computer now: what it kept below says how it was installed. Record it with office-tools record if you install it again.`;
  return `The office has no ${q.name}${q.version ? ` ${q.version}` : ''} remembered. If you install it, record it right after with office-tools record (name, version, kind, path, the command, and --file for an installer you downloaded) so the next project reuses it.`;
}

/** The machine check's rows and the remembered tools that would fix them (project-preflight reads this). */
export const ROW_TOOLS: Readonly<Record<string, ToolQuery>> = {
  java: { name: 'java' },
  python3: { name: 'python' },
  chromium: { name: 'chromium', kind: 'playwright' },
  postgres: { name: 'postgres' },
  jq: { name: 'jq' },
  mxcli: { name: 'mxcli' },
  bash: { name: 'git' },
};

/** The fix hint a machine-check row gets from a remembered tool still on this computer. */
export function rememberedHint(rowId: string, e: ToolEntry): string {
  const what = `${e.name}${e.version ? ` ${e.version}` : ''}`;
  const where = e.path ?? e.cached?.file ?? '';
  const how =
    rowId === 'java' ? ` Set JAVA_HOME to it in the project’s .claude/toolkit.env.` : rowId === 'python3' ? ' Put it first on the user PATH (before …\\WindowsApps), or set PYTHON to it in the project’s .claude/toolkit.env.' : e.command ? ` ${e.command}` : '';
  return `The office remembers ${what} at ${where} (installed for ${e.project.name} on ${day(e.at)}): reuse it instead of downloading it again.${how}`;
}
