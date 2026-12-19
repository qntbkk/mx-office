// office-tools (also `office-workers tools`): the office's memory of what was installed for its projects
// (src/server/tool-memory/). Before downloading or installing a tool, library, browser or installer, an agent asks
// `office-tools find <name>`: when one is already on this computer or in the office's cache, the office answers with
// the path or the command to reuse it, so the next project doesn't fetch it from the internet again. After installing
// one, `office-tools record` tells the office what and where (an installer file it names is copied into the office's
// cache, with its sha256). Mendix Marketplace modules and widgets are never installed this way: they come through
// office-marketplace, whose package library keeps them. office-workers.js imports the parts below; the office-tools
// command the office writes runs `office-workers tools …` (workers/process.ts). Plain Node, no dependencies.

import path from 'node:path';

export const TOOLS_USAGE = `  office-workers tools find <name> [--version <v>] [--kind <kind>]
                                                before downloading or installing anything (a tool,
                                                a library, a browser, an installer): whether the
                                                office already has it on this computer or cached,
                                                and the path or command to reuse it
  office-workers tools record --name <name> --kind <kind> [--version <v>] [--path <where installed>]
        [--command "<how to install or use it>"] [--source <url>] [--file <installer>] [--no-cache]
        [--note "…"]                            after installing one: what and where, so the next
                                                project reuses it. --file copies the installer
                                                into the office's cache (with its sha256). Kinds:
                                                system, npm, pip, playwright, java, mendix-module,
                                                mendix-widget (those two only point at the
                                                Marketplace package library: use office-marketplace)
  office-workers tools list                     everything the office remembers
                                                (Also: office-tools find|record|list …)`;

export const TOOL_KINDS = ['system', 'npm', 'pip', 'playwright', 'java', 'mendix-module', 'mendix-widget'];

export const TOOL_MEMORY_TOOLS = [
  {
    name: 'tools_find',
    title: 'Find a tool the office already has',
    description:
      'Call this before downloading or installing anything: a system tool (Python, a JDK, psql, jq…), an npm or pip package, a Playwright browser, an installer file. ' +
      'The office remembers what was installed or cached for its projects on this computer; when it has the tool, it answers with the path or the command to reuse it (and a cached installer file with its sha256), so nothing is fetched from the internet again. ' +
      'Mendix Marketplace modules and widgets point at the office’s package library: ask for them with marketplace_add.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'What you are about to download or install, e.g. python, jdk, chromium-headless-shell, playwright-core, openpyxl.' },
        version: { type: 'string', description: 'The version wanted (a prefix matches: 3.12 matches 3.12.7).' },
        kind: { type: 'string', enum: TOOL_KINDS, description: 'Only this kind.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'tools_record',
    title: 'Record a tool you installed',
    description:
      'Call this right after installing a tool, library, browser or other thing for the project, so the office remembers it for every later project on this computer: its name, version, kind, where it is installed, and the command that installs or uses it. ' +
      'file: an installer or archive you downloaded; the office copies it into its cache with its sha256. Never put a password, token or key in any field.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Its name, e.g. python, temurin-jdk, chromium-headless-shell, openpyxl.' },
        kind: { type: 'string', enum: TOOL_KINDS, description: 'system (a program), npm, pip, playwright (a browser), java (a JDK/JRE), mendix-module or mendix-widget (a pointer only: these come through marketplace_add).' },
        version: { type: 'string', description: 'Its version (3.12.7, 21.0.5, 1243).' },
        path: { type: 'string', description: 'Where it is installed (a folder or the program).' },
        command: { type: 'string', description: 'The command that installs or uses it again, e.g. npx playwright-core@1.63.0 install chromium-headless-shell.' },
        source: { type: 'string', description: 'Where it came from (a download URL without any token, or the package registry).' },
        file: { type: 'string', description: 'An installer or archive you downloaded, for the office to cache.' },
        cache: { type: 'boolean', description: 'Copy file into the office cache (default true).' },
        note: { type: 'string', description: 'Anything the next project needs to know (put it first on PATH, set PYTHONUTF8=1…).' },
      },
      required: ['name', 'kind'],
      additionalProperties: false,
    },
    annotations: { destructiveHint: false, openWorldHint: false },
  },
];

export const TOOL_MEMORY_TOOL_NAMES = TOOL_MEMORY_TOOLS.map((t) => t.name);

/**
 * A record's file and path as absolute paths (the office runs in its own folder, not the agent's worktree); a
 * path that names a program (python3) rather than a place is left alone.
 * @param {Record<string, unknown>} ask
 */
export function withAbsolutePaths(ask, cwd = process.cwd(), win = process.platform === 'win32') {
  const out = { ...ask };
  for (const k of ['file', 'path']) {
    let v = typeof out[k] === 'string' ? out[k].trim() : '';
    // Git Bash's /c/Users/… is C:\Users\… to the office.
    if (win && /^\/[a-z](\/|$)/i.test(v)) v = `${v[1].toUpperCase()}:\\${v.slice(3).replace(/\//g, '\\')}`;
    if (v && (/[\\/]/.test(v) || v.startsWith('.')) && !/^[a-z][a-z0-9+.-]+:\/\//i.test(v)) out[k] = path.resolve(cwd, v);
  }
  return out;
}

/** The MCP tool's arguments as the office's request. */
export function toolsRequest(name, args, cwd = process.cwd(), win = process.platform === 'win32') {
  return name === 'tools_find' ? { op: 'find', ...args } : withAbsolutePaths({ op: 'record', ...args }, cwd, win);
}

/** One remembered tool, in a line. */
function line(e) {
  const where = e.path ? ` at ${e.path}` : e.cached ? ` cached at ${e.cached.file}` : '';
  const who = e.project?.name ? ` · for ${e.project.name}${e.by ? ` by ${e.by}` : ''}` : '';
  return `${e.name}${e.version ? ` ${e.version}` : ''} (${e.kind})${where}${who}${e.present === false ? ' · gone from this computer' : ''}`;
}

/** What the office answered, in words. */
export function formatTools(answer, op) {
  if (op === 'list') {
    const es = answer?.entries ?? [];
    if (!es.length) return 'The office remembers no installed tools yet.';
    return [`${es.length} remembered tool${es.length === 1 ? '' : 's'} (cache ${answer.cacheText ?? '0 B'}):`, ...es.map(line)].join('\n');
  }
  if (op === 'find') {
    const lines = Array.isArray(answer?.lines) ? answer.lines : (answer?.found ?? []).map((f) => f.reuse);
    return [answer?.note ?? (lines.length ? 'Found:' : 'Not remembered.'), ...lines.map((l) => `- ${l}`)].join('\n');
  }
  return answer?.note ?? 'Recorded.';
}

/**
 * The arguments after `tools`. Throws `UsageError` (passed in, so the caller's usage is shown).
 * @param {string[]} args
 * @param {new (msg: string) => Error} UsageError
 */
export function parseTools(args, UsageError) {
  const [op, ...rest] = args;
  if (op === 'list' || op === 'ls') {
    if (rest.some((a) => a !== '--json')) throw new UsageError('tools list takes no arguments');
    return { cmd: 'tools', op: 'list', json: rest.includes('--json') };
  }
  if (op !== 'find' && op !== 'record') throw new UsageError('tools find <name>, tools record --name <name> --kind <kind> …, or tools list');
  /** @type {Record<string, unknown>} */
  const out = { cmd: 'tools', op };
  const valued = op === 'find' ? { '--name': 'name', '--version': 'version', '--kind': 'kind' } : { '--name': 'name', '--version': 'version', '--kind': 'kind', '--path': 'path', '--command': 'command', '--source': 'source', '--file': 'file', '--note': 'note' };
  const words = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--json') {
      out.json = true;
      continue;
    }
    if (op === 'record' && arg === '--no-cache') {
      out.cache = false;
      continue;
    }
    if (!arg.startsWith('--')) {
      words.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const key = valued[flag];
    if (!key) throw new UsageError(`Unknown option: ${flag}`);
    let value;
    if (eq > 0) value = arg.slice(eq + 1);
    else if (i + 1 < rest.length) value = rest[++i];
    else throw new UsageError(`${flag} needs a value`);
    out[key] = String(value).trim();
  }
  if (op === 'find' && out.name === undefined && words.length) out.name = words.shift();
  if (words.length) throw new UsageError(`Unexpected argument: ${words[0]}`);
  if (!String(out.name ?? '').trim()) throw new UsageError(op === 'find' ? 'Say what to look for: tools find <name>' : 'Say what you installed: --name <name>');
  if (out.kind !== undefined && !TOOL_KINDS.includes(String(out.kind))) throw new UsageError(`--kind is one of ${TOOL_KINDS.join(', ')}`);
  if (op === 'record' && out.kind === undefined) throw new UsageError(`Say its kind: --kind ${TOOL_KINDS.join('|')}`);
  return out;
}
