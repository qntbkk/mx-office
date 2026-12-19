// 🧰 The office's tool memory (server/tool-memory/, shared/tool-memory.ts, bin/office-tools.js): what the agents installed
// for the office's projects on this computer, kept office-wide so the next project reuses it instead of downloading it
// again. In a real migration the agents fetched Python 3.12, a JDK and a Playwright browser build one by one, some of
// them twice. Now an install is recorded (`office-tools record`, an installer copied into the office's cache with its
// sha256), `office-tools find` answers with the path or command to reuse it, the machine check names it in its fix
// hints, the setup panel lists it, and Marketplace packages only point at the package library. Everything here runs on
// temp folders and fakes; nothing secret is ever kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { bytesText, kindOf, normName, readQuery, readRecordAsk, rememberedHint, scrub, toolKey, toolMatches, type ToolEntry } from '../src/shared/tool-memory.js';
import { findTools, forgetTool, recordTool, toolMemoryView, withRemembered, type ToolMemoryDeps } from '../src/server/tool-memory/index.js';
import { clearToolEntries, toolEntries } from '../src/server/tool-memory/store.js';
import { cacheDir, ORPHAN_GRACE_MS, trimCache } from '../src/server/tool-memory/cache.js';
import { libraryPointers } from '../src/server/tool-memory/library.js';
import { TOOL_MEMORY_RULE, TOOLS_HEADING } from '../src/server/tool-memory/playbook.js';
import { officeTools } from '../src/server/hooks/office-tools.js';
import { toolMemoryRoutes } from '../src/server/http/routes/tool-memory.js';
import { runMachineCheck, type PreflightServiceDeps } from '../src/server/project-preflight/index.js';
import { scriptedPreflightDeps } from '../src/server/project-preflight/machine.js';
import { clearPreflightRecords } from '../src/server/project-preflight/store.js';
import { writeOfficeCommands } from '../src/server/workers/process.js';
import { MCP_ALLOWED } from '../src/server/office-workers.js';
import { playbook } from '../src/server/roster/playbooks.js';
import { ROLES } from '../src/shared/roster/roles.js';
import { formatTools, parseTools, TOOL_MEMORY_TOOLS, toolsRequest, withAbsolutePaths } from '../bin/office-tools.js';
import { handleMcp, parseArgs, TOOLS } from '../bin/office-workers.js';
import { AuditLog, useAudit } from '../src/server/audit/index.js';
import type { AuditEvent } from '../src/shared/audit.js';
import type { MachineRow } from '../src/shared/project-preflight.js';
import type { Ctx } from '../src/server/office/context.js';
import type { Floor } from '../src/server/floor.js';
import type { WorkerInfo } from '../src/shared/protocol.js';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

function rig(t: { after(fn: () => void): void }, maxBytes?: number) {
  const root = mkdtempSync(path.join(tmpdir(), 'tool-memory-'));
  clearToolEntries();
  const seen: AuditEvent[] = [];
  useAudit(new AuditLog(path.join(root, 'audit')), (e) => seen.push(e));
  t.after(() => {
    useAudit(undefined);
    clearToolEntries();
    rmSync(root, { recursive: true, force: true });
  });
  let now = Date.UTC(2026, 11, 18, 22, 38);
  const d: ToolMemoryDeps = { dataDir: path.join(root, 'data'), now: () => now, ...(maxBytes ? { maxBytes } : {}) };
  const downloads = path.join(root, 'downloads');
  mkdirSync(downloads);
  const file = (name: string, body: string | Buffer) => {
    const p = path.join(downloads, name);
    writeFileSync(p, body);
    return p;
  };
  const shop = { by: 'Riley', workerId: 'w1', project: { id: 'shop', name: 'Shop rebuild' } };
  const crm = { by: 'Sam', workerId: 'w2', project: { id: 'crm', name: 'CRM migration' } };
  return { root, d, seen, file, shop, crm, tick: (ms: number) => (now += ms) };
}

test('names, kinds and versions: the same thing under its other names, a version as a prefix, never a different package', () => {
  assert.equal(normName(' Chromium Headless_Shell '), 'chromium-headless-shell');
  assert.deepEqual(['system tool', 'browser', 'jdk', 'module', 'widget', 'pip', 'nope'].map(kindOf), ['system', 'playwright', 'java', 'mendix-module', 'mendix-widget', 'pip', undefined]);
  const py = { name: 'python', version: '3.12.7', kind: 'system' as const };
  for (const q of ['python3', 'py', 'Python', 'python3.12']) assert.ok(toolMatches(py, { name: q }), q);
  assert.ok(toolMatches(py, { name: 'python', version: '3.12' }));
  assert.ok(!toolMatches(py, { name: 'python', version: '3.11' }));
  assert.ok(!toolMatches(py, { name: 'python', kind: 'pip' }));
  assert.ok(!toolMatches({ name: 'python-dateutil', kind: 'pip' }, { name: 'python' }), 'a package named after python is not python');
  assert.ok(toolMatches({ name: 'temurin-jdk', version: '21.0.5', kind: 'java' }, { name: 'java' }));
  assert.ok(toolMatches({ name: 'chromium-headless-shell', version: '1243', kind: 'playwright' }, { name: 'chromium' }));
  assert.ok(toolMatches({ name: 'chromium-headless-shell-1243', kind: 'playwright' }, { name: 'chromium-headless-shell' }), 'a build number after the name');
  assert.ok(!toolMatches({ name: 'jq', kind: 'system' }, { name: 'java' }));
  assert.equal(toolKey('system', 'Python', '3.12.7'), 'system:python@3.12.7');
  assert.deepEqual([0, 2048, 5 * 1024 * 1024, 3 * 1024 ** 3].map(bytesText), ['0 B', '2 KB', '5 MB', '3 GB']);
});

test('what is kept never holds a secret: URL logins, token parameters and PASSWORD=… are scrubbed; requests are checked', () => {
  assert.equal(scrub('https://pat:hunter22@downloads.example.test/jdk.zip'), 'https://downloads.example.test/jdk.zip');
  assert.equal(scrub('https://cdn.example.test/a.msi?sig=abc123&x=1&token=zzz'), 'https://cdn.example.test/a.msi?sig=***&x=1&token=***');
  assert.equal(scrub('PGPASSWORD=hunter22 psql -U postgres'), 'PGPASSWORD=*** psql -U postgres');
  const ask = readRecordAsk({ name: 'temurin-jdk', kind: 'jdk', version: '21.0.5', source: 'https://u:p@example.test/x.zip', command: 'MY_TOKEN=abc winget install x', cache: false });
  assert.ok(typeof ask === 'object');
  assert.deepEqual([ask.kind, ask.source, ask.command, ask.cache], ['java', 'https://example.test/x.zip', 'MY_TOKEN=*** winget install x', false]);
  assert.equal(readRecordAsk({ kind: 'system' }), 'Say what you installed: name');
  assert.match(String(readRecordAsk({ name: 'x', kind: 'apt' })), /^Say its kind/);
  assert.deepEqual(readQuery({ name: 'python', version: '3.12', kind: 'system' }), { name: 'python', version: '3.12', kind: 'system' });
  assert.match(String(readQuery({ name: 'x', kind: 'apt' })), /^kind is one of/);
});

test('record and find: a Python on this computer and a cached installer come back with how to reuse them, office-wide', async (t) => {
  const r = rig(t);
  const exe = r.file('python.exe', 'MZ fake python');
  const rec = await recordTool(r.d, { name: 'python', version: '3.12.7', kind: 'system', path: exe, command: 'put it first on the user PATH', note: 'set PYTHONUTF8=1', cache: true }, r.shop);
  assert.equal(rec.created, true);
  assert.equal(rec.entry.sha256, sha('MZ fake python'), 'the installed file’s checksum');
  assert.match(rec.note, /^Remembered python 3\.12\.7 for every project on this computer/);
  const msi = r.file('temurin-21.msi', Buffer.alloc(3000, 7));
  const jdk = await recordTool(r.d, { name: 'temurin-jdk', version: '21.0.5', kind: 'java', path: path.join(r.root, 'jdk-21'), file: msi, source: 'https://pat:hunter22@downloads.example.test/temurin.msi', cache: true }, r.shop);
  assert.ok(jdk.entry.cached && existsSync(jdk.entry.cached.file), 'the installer is in the office cache');
  assert.ok(jdk.entry.cached!.file.startsWith(cacheDir(r.d.dataDir)));
  assert.deepEqual([jdk.entry.cached!.bytes, jdk.entry.cached!.sha256], [3000, sha(Buffer.alloc(3000, 7))]);
  assert.equal(jdk.entry.source, 'https://downloads.example.test/temurin.msi');
  assert.ok(!JSON.stringify(r.seen).includes('hunter22') && !readFileSync(path.join(r.d.dataDir, 'library', 'tools', 'tools.json'), 'utf8').includes('hunter22'), 'never a secret, in the list or the audit');
  assert.deepEqual(r.seen.filter((e) => e.action === 'tool-memory.recorded').map((e) => [e.floor, e.actor.name]), [['shop', 'Riley'], ['shop', 'Riley']]);

  // Another project asks: the office has it.
  r.tick(60_000);
  const f = findTools(r.d, { name: 'python3' }, 'CRM migration');
  assert.match(f.note, /^The office already has python3: reuse it/);
  assert.equal(f.found.length, 1);
  assert.equal(f.found[0].usable, true);
  assert.match(f.lines[0], new RegExp(`^python 3\\.12\\.7 \\(System tool\\): installed at ${exe.replace(/\\/g, '\\\\').replace(/\./g, '\\.')}; reuse with: put it first on the user PATH; note: set PYTHONUTF8=1 · first installed for Shop rebuild by Riley on 2026-12-18$`));
  const j = findTools(r.d, { name: 'jdk', version: '21' });
  assert.equal(j.found[0].usable, true, 'the JDK folder is gone but its installer is cached');
  assert.match(j.lines[0], /installer cached at .*temurin-21\.msi \(sha256 [0-9a-f]{12}…, 2\.9 KB\)/);
  const py = toolEntries(r.d.dataDir).find((e) => e.name === 'python')!;
  assert.deepEqual([py.uses, py.projects], [1, ['Shop rebuild', 'CRM migration']]);

  // Recording it again adds to the same entry.
  const again = await recordTool(r.d, { name: 'Python', version: '3.12.7', kind: 'system', cache: true }, r.crm);
  assert.equal(again.created, false);
  assert.match(again.note, /^Already remembered/);
  assert.equal(toolEntries(r.d.dataDir).length, 2);
  assert.equal(again.entry.project.name, 'Shop rebuild', 'the project it was first installed for stays');

  // Gone from the computer: remembered, not reusable, the note says so.
  rmSync(exe);
  const gone = findTools(r.d, { name: 'python' });
  assert.equal(gone.found[0].usable, false);
  assert.match(gone.note, /but has no copy of it on this computer now/);
  assert.match(gone.lines[0], /\(gone from this computer now\)/);
  assert.match(findTools(r.d, { name: 'openpyxl' }).note, /^The office has no openpyxl remembered\. If you install it, record it right after/);

  // Kept across a restart.
  clearToolEntries();
  assert.equal(toolMemoryView(r.d).entries.length, 2);
  assert.deepEqual(toolMemoryView(r.d).entries.map((e) => [e.name, e.present]), [['python', false], ['temurin-jdk', true]], 'the most recently used first; python is gone, the JDK’s installer is cached');
});

test('the cache: only installers, never the office’s own files, at most its size (the least recently used go first), Forget deletes', async (t) => {
  const r = rig(t, 5000);
  const key = r.file('id_rsa', 'not an installer');
  const refused = await recordTool(r.d, { name: 'thing', kind: 'system', file: key, cache: true }, r.shop);
  assert.equal(refused.entry.cached, undefined);
  assert.match(refused.note, /isn’t an installer or archive/);
  mkdirSync(r.d.dataDir, { recursive: true });
  const inside = path.join(r.d.dataDir, 'secrets.zip');
  writeFileSync(inside, 'x');
  assert.match((await recordTool(r.d, { name: 'inside', kind: 'system', file: inside, cache: true }, r.shop)).note, /office’s own data folder/);
  assert.match((await recordTool(r.d, { name: 'missing', kind: 'system', file: path.join(r.root, 'nope.zip'), cache: true }, r.shop)).note, /No file at/);
  assert.equal((await recordTool(r.d, { name: 'nocache', kind: 'npm', file: r.file('n.tgz', 'x'), cache: false }, r.shop)).entry.cached, undefined, '--no-cache');

  const a = await recordTool(r.d, { name: 'a', version: '1', kind: 'pip', file: r.file('a-1.whl', Buffer.alloc(2000, 1)), cache: true }, r.shop);
  r.tick(1000);
  const b = await recordTool(r.d, { name: 'b', version: '1', kind: 'pip', file: r.file('b-1.whl', Buffer.alloc(2000, 2)), cache: true }, r.shop);
  r.tick(1000);
  findTools(r.d, { name: 'a' }); // a is used again: b is now the least recently used
  r.tick(1000);
  const c = await recordTool(r.d, { name: 'c', version: '1', kind: 'pip', file: r.file('c-1.whl', Buffer.alloc(2000, 3)), cache: true }, r.shop);
  assert.match(c.note, /The cache let 1 older installer go/);
  const list = toolEntries(r.d.dataDir);
  assert.ok(list.find((e) => e.name === 'a')!.cached, 'a stays');
  assert.equal(list.find((e) => e.name === 'b')!.cached, undefined, 'b let go');
  assert.ok(!existsSync(b.entry.cached!.file), 'its file deleted');
  assert.equal(toolMemoryView(r.d).cacheBytes, 4000);

  assert.equal(await forgetTool(r.d, a.entry.key, { name: 'Pat', id: 'u1' }), true);
  assert.ok(!existsSync(a.entry.cached!.file));
  assert.ok(!toolEntries(r.d.dataDir).some((e) => e.name === 'a'));
  assert.equal(await forgetTool(r.d, 'system:nope@', { name: 'Pat' }), false);
  const forgot = r.seen.find((e) => e.action === 'tool-memory.forgotten')!;
  assert.deepEqual([forgot.actor.kind, forgot.actor.name], ['human', 'Pat']);
  assert.match(forgot.summary, /and deleted its cached installer$/);
});

test('the cache is measured on disk: a replaced installer goes, a file no entry points at is swept, one that can’t be deleted stays counted', async (t) => {
  const r = rig(t, 5000);
  // The same JDK recorded again with its .zip instead of its .msi: the .msi copy goes.
  const msi = await recordTool(r.d, { name: 'temurin-jdk', version: '21.0.5', kind: 'java', file: r.file('OpenJDK21U.msi', Buffer.alloc(1500, 1)), cache: true }, r.shop);
  const zip = await recordTool(r.d, { name: 'temurin-jdk', version: '21.0.5', kind: 'java', file: r.file('OpenJDK21U.zip', Buffer.alloc(1500, 2)), cache: true }, r.shop);
  assert.ok(!existsSync(msi.entry.cached!.file), 'the replaced copy is deleted');
  assert.ok(existsSync(zip.entry.cached!.file));
  // A file no entry points at (a forget whose delete failed): swept once it is older than the grace, never while a record may be copying it.
  const orphan = path.join(cacheDir(r.d.dataDir), 'java', 'old', 'any', 'left.zip');
  mkdirSync(path.dirname(orphan), { recursive: true });
  writeFileSync(orphan, Buffer.alloc(100));
  const entries = toolEntries(r.d.dataDir);
  await trimCache(r.d.dataDir, entries, undefined, 5000);
  assert.ok(existsSync(orphan), 'young: maybe being copied');
  const old = (Date.now() - ORPHAN_GRACE_MS - 60_000) / 1000;
  utimesSync(orphan, old, old);
  await trimCache(r.d.dataDir, entries, undefined, 5000);
  assert.ok(!existsSync(orphan), 'swept');
  // Over the bound while the least recently used copy is open (EBUSY on Windows): it keeps `cached` and stays counted, so the next one goes instead.
  const a = await recordTool(r.d, { name: 'a', version: '1', kind: 'pip', file: r.file('a-1.whl', Buffer.alloc(1500, 3)), cache: true }, r.shop);
  const list = toolEntries(r.d.dataDir);
  for (const e of list) e.lastAt = e.name === 'temurin-jdk' ? 1 : e.name === 'a' ? 2 : 3;
  const busy = zip.entry.cached!.file;
  const gone = await trimCache(r.d.dataDir, list, undefined, 2000, { remove: async (f) => (path.resolve(f) === path.resolve(busy) ? false : (rmSync(f, { force: true }), true)) });
  assert.deepEqual(gone.map((e) => e.name), ['a'], 'the busy JDK stays, a goes');
  assert.ok(list.find((e) => e.name === 'temurin-jdk')!.cached, 'still counted: tried again next time');
  assert.ok(existsSync(busy));
  assert.ok(!existsSync(a.entry.cached!.file));
});

test('Marketplace modules and widgets only point at the package library; find sends the agent to office-marketplace add', async (t) => {
  const r = rig(t);
  const kept = path.join(r.d.dataDir, 'library', 'marketplace', '235351', '2.6.0');
  mkdirSync(kept, { recursive: true });
  writeFileSync(path.join(kept, 'FileUploader.mpk'), 'pk');
  writeFileSync(path.join(kept, 'facts.json'), JSON.stringify({ contentId: '235351', key: '2.6.0', version: '2.6.0', kind: 'widget', name: 'File Uploader', widgetIds: ['com.mendix.widget.web.FileUploader'], file: 'FileUploader.mpk', lastAt: 1 }));
  assert.deepEqual(libraryPointers(r.d.dataDir, { name: 'file uploader' }).map((p) => [p.contentId, p.kind, p.version]), [['235351', 'widget', '2.6.0']]);
  assert.equal(libraryPointers(r.d.dataDir, { name: 'file uploader', kind: 'mendix-module' }).length, 0);
  assert.equal(libraryPointers(r.d.dataDir, { name: 'file uploader', kind: 'pip' }).length, 0);
  const f = findTools(r.d, { name: 'File Uploader' });
  assert.match(f.note, /^The Marketplace package library already keeps File Uploader: ask for it with office-marketplace add/);
  assert.match(f.lines[0], /office-marketplace add --id 235351 --kind widget --version 2\.6\.0 --name File Uploader$/);
  const rec = await recordTool(r.d, { name: 'File Uploader', version: '2.6.0', kind: 'mendix-widget', file: path.join(kept, 'FileUploader.mpk'), cache: true }, r.shop);
  assert.deepEqual([rec.entry.library, rec.entry.cached], ['marketplace', undefined], 'a pointer: never copied into the tools cache');
  assert.match(rec.note, /only a pointer/);
  assert.equal(libraryPointers(path.join(r.root, 'no-office'), { name: 'x' }).length, 0, 'no library, nothing found');
});

test('the machine check names what the office remembers in a red row’s fix; an ok row, or a tool gone from the computer, adds nothing', async (t) => {
  const r = rig(t);
  const exe = r.file('python.exe', 'MZ');
  await recordTool(r.d, { name: 'python', version: '3.12.7', kind: 'system', path: exe, cache: true }, r.shop);
  await recordTool(r.d, { name: 'chromium-headless-shell', version: '1243', kind: 'playwright', path: path.join(r.root, 'gone'), command: 'npx playwright-core@1.63.0 install chromium-headless-shell', cache: true }, r.shop);
  const rows: MachineRow[] = [
    { id: 'python3', label: 'Python 3', status: 'fail', text: 'No working Python 3', fix: 'Install Python 3.' },
    { id: 'java', label: 'Java', status: 'ok', text: 'openjdk 21' },
    { id: 'chromium', label: 'Playwright', status: 'fail', text: 'none' },
  ];
  const out = withRemembered({ dataDir: r.d.dataDir }, rows);
  assert.match(out[0].fix!, new RegExp(`^The office remembers python 3\\.12\\.7 at .*python\\.exe \\(installed for Shop rebuild on 2026-12-18\\): reuse it instead of downloading it again\\. Put it first on the user PATH .* Install Python 3\\.$`));
  assert.deepEqual(out[1], rows[1]);
  assert.deepEqual(out[2], rows[2], 'the Chromium folder is gone: no hint');
  const e = { name: 'temurin-jdk', version: '21', kind: 'java', path: 'D:/jdk-21', project: { id: 'x', name: 'X' }, at: 0 } as ToolEntry;
  assert.match(rememberedHint('java', e), /at D:\/jdk-21 .*Set JAVA_HOME to it in the project’s \.claude\/toolkit\.env\.$/);

  // In the real check: the scripted fresh laptop's Store-stub python row says what the office has.
  const dir = path.join(r.root, 'shop');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'PROJECT.md'), '# Shop\n\n## Decisions\n');
  clearPreflightRecords();
  t.after(() => clearPreflightRecords());
  const sd: PreflightServiceDeps = { dataDir: r.d.dataDir, now: () => 0, machine: () => scriptedPreflightDeps(true), raise: () => 'esc1', card: () => undefined, settle: () => {}, changed: () => {} };
  const check = await runMachineCheck(sd, { id: 'shop', dir, name: 'acme/shop' }, 'recheck');
  assert.match(check.rows.find((x) => x.id === 'python3')!.fix!, /^The office remembers python 3\.12\.7/);
});

function hookRig(t: { after(fn: () => void): void }) {
  const r = rig(t);
  const ctx = { cfg: { dataDir: r.d.dataDir } } as unknown as Ctx;
  const floor = { id: 'shop', def: { name: 'Shop rebuild' } } as unknown as Floor;
  const me = { id: 'w1', name: 'Riley', kind: 'agent' } as unknown as WorkerInfo;
  const call = async (body: unknown) => {
    let status = 0;
    let data: any;
    const res = { writeHead: (st: number) => ((status = st), res), end: (b: string) => void (data = JSON.parse(b)), headersSent: false };
    await officeTools(ctx, floor, me, body, res as never);
    return { status, data };
  };
  return { ...r, call };
}

test('POST /office/workers/tools: record for the worker’s project, find, list; bad requests say what is wrong', async (t) => {
  const r = hookRig(t);
  const rec = await r.call({ op: 'record', name: 'jq', version: '1.7.1', kind: 'system', path: r.file('jq.exe', 'MZ') });
  assert.equal(rec.status, 200);
  assert.deepEqual([rec.data.ok, rec.data.created, rec.data.entry.project, rec.data.entry.by], [true, true, { id: 'shop', name: 'Shop rebuild' }, 'Riley']);
  const found = await r.call({ op: 'find', name: 'jq' });
  assert.equal(found.status, 200);
  assert.match(found.data.note, /^The office already has jq/);
  assert.equal(found.data.lines.length, 1);
  const list = await r.call({ op: 'list' });
  assert.deepEqual([list.data.entries.length, list.data.cacheText], [1, '0 B']);
  assert.deepEqual(await r.call({ op: 'record', name: 'jq' }), { status: 400, data: { error: 'Say its kind: one of system, npm, pip, playwright, java, mendix-module, mendix-widget' } });
  assert.equal((await r.call({ op: 'find' })).status, 400);
  assert.equal((await r.call({ op: 'delete' })).status, 400);
});

test('GET /api/tool-memory lists them for the setup panel; POST …/forget is admins only and same origin', async (t) => {
  const r = rig(t);
  const rec = await recordTool(r.d, { name: 'jq', kind: 'system', cache: true }, r.shop);
  let admin = false;
  const ctx = { cfg: { dataDir: r.d.dataDir, trustProxy: false }, meOf: () => ({ admin }) } as unknown as Ctx;
  const call = async (method: 'GET' | 'POST', p: string, body: unknown = {}, origin = 'http://office.test') => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method, headers: { host: 'office.test', origin } });
    let status = 0;
    let data: any;
    const res = { writeHead: (st: number) => ((status = st), res), end: (b: string) => void (data = JSON.parse(b)), headersSent: false };
    await toolMemoryRoutes.memory.handle(ctx, { req, res, url: new URL(`http://office.test${p}`), path: p, session: { account: { id: 'a1', name: 'Pat' } } } as never);
    return { status, data };
  };
  const v = await call('GET', '/api/tool-memory');
  assert.deepEqual([v.status, v.data.entries.length, v.data.entries[0].present, v.data.admin, v.data.maxBytes], [200, 1, true, false, 2 * 1024 ** 3]);
  assert.equal((await call('POST', '/api/tool-memory/forget', { key: rec.entry.key })).status, 403, 'not an admin');
  admin = true;
  assert.equal((await call('POST', '/api/tool-memory/forget', { key: rec.entry.key }, 'http://elsewhere.test')).status, 403, 'another site');
  assert.equal((await call('POST', '/api/tool-memory/forget', { key: 'system:nope@' })).status, 404);
  assert.equal((await call('POST', '/api/tool-memory/forget', {})).status, 400);
  const done = await call('POST', '/api/tool-memory/forget', { key: rec.entry.key });
  assert.deepEqual([done.status, done.data.entries.length], [200, 0]);
  assert.ok(r.seen.some((e) => e.action === 'tool-memory.forgotten' && e.actor.name === 'Pat'));
});

test('the command: office-tools find|record|list parse, record paths become absolute (Git Bash’s /c/… too), the answer reads as lines', () => {
  class U extends Error {}
  assert.deepEqual(parseTools(['find', 'python', '--version', '3.12'], U), { cmd: 'tools', op: 'find', name: 'python', version: '3.12' });
  assert.deepEqual(parseArgs(['tools', 'list', '--json']), { cmd: 'tools', op: 'list', json: true });
  assert.deepEqual(parseTools(['record', '--name=jq', '--kind', 'system', '--path', 'C:/tools/jq.exe', '--no-cache', '--command', 'winget install jqlang.jq'], U), { cmd: 'tools', op: 'record', name: 'jq', kind: 'system', path: 'C:/tools/jq.exe', cache: false, command: 'winget install jqlang.jq' });
  assert.throws(() => parseTools(['record', '--name', 'jq'], U), /Say its kind/);
  assert.throws(() => parseTools(['find'], U), /Say what to look for/);
  assert.throws(() => parseTools(['find', 'jq', '--kind', 'apt'], U), /--kind is one of/);
  assert.throws(() => parseTools(['find', 'a', 'b'], U), /Unexpected argument: b/);
  assert.throws(() => parseTools(['nope'], U), U);
  assert.deepEqual(withAbsolutePaths({ file: '/c/Users/pat/Downloads/jdk.msi', path: 'python3' }, 'C:\\work', true), { file: 'C:\\Users\\pat\\Downloads\\jdk.msi', path: 'python3' });
  const rel = withAbsolutePaths({ file: './dl/py.exe' }, process.cwd(), process.platform === 'win32');
  assert.equal(rel.file, path.resolve('./dl/py.exe'));
  assert.equal(withAbsolutePaths({ path: 'https://example.test/a.zip' }).path, 'https://example.test/a.zip', 'a URL is not a path');
  assert.deepEqual(toolsRequest('tools_find', { name: 'jq' }), { op: 'find', name: 'jq' });
  assert.equal(formatTools({ note: 'The office already has jq.', lines: ['jq at C:/tools/jq.exe'] }, 'find'), 'The office already has jq.\n- jq at C:/tools/jq.exe');
  assert.equal(formatTools({ entries: [] }, 'list'), 'The office remembers no installed tools yet.');
  assert.match(formatTools({ entries: [{ name: 'jq', version: '1.7.1', kind: 'system', path: 'C:/tools/jq.exe', project: { name: 'Shop' }, by: 'Riley', present: true }], cacheText: '0 B' }, 'list'), /^1 remembered tool \(cache 0 B\):\njq 1\.7\.1 \(system\) at C:\/tools\/jq\.exe · for Shop by Riley$/);
  assert.equal(formatTools({ note: 'Remembered jq.' }, 'record'), 'Remembered jq.');
});

test('MCP: tools_find and tools_record call /office/workers/tools and never ask the Project Manager', async () => {
  for (const n of ['tools_find', 'tools_record']) {
    assert.ok(TOOLS.some((x: { name: string }) => x.name === n), n);
    assert.ok(MCP_ALLOWED.includes(`mcp__agent-office__${n}`), `${n} is allowed without asking`);
  }
  assert.equal(TOOL_MEMORY_TOOLS[0].annotations.readOnlyHint, true);
  const seen: { url: string; body: any }[] = [];
  const fakeFetch = (async (url: string, init: { body?: string }) => {
    seen.push({ url, body: init.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ note: 'The office already has python: reuse it.', lines: ['python 3.12.7 (System tool): installed at C:/Python312/python.exe'] }), { status: 200 });
  }) as unknown as typeof fetch;
  const env = { AGENT_OFFICE_HOOK_URL: 'http://127.0.0.1:1', AGENT_OFFICE_WORKER_ID: 'w1', AGENT_OFFICE_HOOK_TOKEN: 't' };
  const res = (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tools_find', arguments: { name: 'python' } } }, { env, fetch: fakeFetch })) as { result: { content: { text: string }[] } };
  assert.equal(res.result.content[0].text, 'The office already has python: reuse it.\n- python 3.12.7 (System tool): installed at C:/Python312/python.exe');
  assert.match(seen[0].url, /\/office\/workers\/tools\?worker=w1$/);
  assert.deepEqual(seen[0].body, { op: 'find', name: 'python' });
  await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'tools_record', arguments: { name: 'jq', kind: 'system', file: 'dl/jq.zip' } } }, { env, fetch: fakeFetch });
  assert.equal(seen[1].body.op, 'record');
  assert.equal(seen[1].body.file, path.resolve('dl/jq.zip'), 'the agent’s relative path, made absolute where it runs');
});

test('every worker has the office-tools command and its Playbook says find before downloading, record after installing', (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'tool-cmds-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const bin = writeOfficeCommands(data)!;
  const sh = readFileSync(path.join(bin, 'office-tools'), 'utf8');
  assert.match(sh, /office-workers\.js' tools "\$@"/);
  if (process.platform === 'win32') assert.match(readFileSync(path.join(bin, 'office-tools.cmd'), 'utf8'), /office-workers\.js" tools %\*/);
  assert.equal(TOOL_MEMORY_RULE[0], TOOLS_HEADING);
  const text = playbook('lead-developer', { project: 'shop', name: 'Linus', level: 2, lessons: 'L.md', names: Object.fromEntries(ROLES.map((r) => [r.id, r.title])) } as never);
  assert.ok(text.includes(TOOLS_HEADING));
  assert.match(text, /office-tools find <name>/);
  assert.match(text, /office-tools record --name/);
  assert.match(text, /office-marketplace add/);
});
