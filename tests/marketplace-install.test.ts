// Add from Marketplace, the install's side (src/server/marketplace/place.ts, verify.ts, library.ts): a module goes
// into an app whose untracked tool files (.claude/, AGENTS.md, bin/__pycache__ …) never hold it up and are never
// committed, while changes under the paths an install writes do (the agent told which); exactly the install's paths
// are committed; the office's mx check after the install backs out a module that needs another module first and
// names it ("Ask for …" files that request); and the office-wide package library: a package kept once, used again
// without a download (hit), downloaded when it isn't there (miss), "latest" asked first, the newest copy offline.
// A fake mxcli and a real git repository in a temp folder; no network, made-up token.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { libraryWords, type PackageFacts } from '../src/shared/marketplace.js';
import { marketplaceCandidates } from '../src/shared/decisions/marketplace.js';
import { readPackage } from '../src/server/marketplace/mpk.js';
import type { Run } from '../src/server/marketplace/download.js';
import { MarketplaceService } from '../src/server/marketplace/service.js';
import { blockers, installPaths, readStatusZ } from '../src/server/marketplace/place.js';
import { PackageLibrary } from '../src/server/marketplace/library.js';
import { missingModules, modulesFromJson, readCheck, verifyInstall, type ModelCheck } from '../src/server/marketplace/verify.js';
import { runCommand } from '../src/server/wizard/run.js';
import { moduleMpk, widgetMpk } from './support/mpk.js';
import { removeDir } from './support/cleanup.js';

const SECRET = 'mx-fake-marketplace-pat-0987654321';
const tmp = (p: string) => realpathSync(mkdtempSync(path.join(os.tmpdir(), p)));
const OFFICE = { name: 'Mx Office', email: 'office@agents.mx-office.local' };
const AGENT = { id: 'w1', name: 'Rhea' };
const INFO_JSON = readFileSync(path.join(import.meta.dirname, 'fixtures', 'marketplace-info.json'), 'utf8');

/** The agent's tool files: untracked, outside every path an install writes. */
const TOOL_FILES = ['.claude/settings.json', '.claude/agents/developer.md', '.ai-context/notes.md', 'AGENTS.md', '.cursorrules', 'bin/__pycache__/tool.pyc'];

/** An agent's worktree with App.mpr at its root (the app folder is the repository's top), on dev/reports, with tool files lying around. */
function rootApp(t: { after(fn: () => void): void }) {
  const root = tmp('mkt-root-');
  t.after(() => removeDir(root));
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' } }).trim();
  git('init', '-q', '-b', 'main');
  mkdirSync(path.join(root, 'mprcontents', 'aa'), { recursive: true });
  writeFileSync(path.join(root, 'App.mpr'), 'model v1');
  writeFileSync(path.join(root, 'mprcontents', 'aa', 'unit1.mxunit'), 'unit 1');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'dev/reports');
  for (const f of TOOL_FILES) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), 'tool');
  }
  return { root, git };
}

interface Opts {
  token?: boolean;
  pkg?: Buffer;
  fileName?: string;
  data?: string;
  verify?: (mpr: string, pkg: PackageFacts) => Promise<ModelCheck>;
  /** What the fake install writes for the module (lower case, as javasource/ names it). */
  module?: string;
  info?: string;
  /** `mxcli marketplace info` waits for this (to act while an approve is looking the latest version up). */
  infoGate?: () => Promise<unknown> | undefined;
}

function service(t: { after(fn: () => void): void }, opts: Opts = {}) {
  const data = opts.data ?? tmp('mkt-data-');
  if (!opts.data) t.after(() => removeDir(data));
  const calls: { cmd: string; args: string[] }[] = [];
  const audits: string[] = [];
  const told: string[] = [];
  const run: Run = async (cmd, args, o) => {
    calls.push({ cmd, args });
    if (cmd === 'git') return runCommand(cmd, args, o);
    if (args[1] === 'download') {
      writeFileSync(path.join(args[args.indexOf('-o') + 1], opts.fileName ?? `item-${args[2]}.mpk`), opts.pkg ?? widgetMpk());
      return { code: 0, tail: [], stdout: '' };
    }
    if (args[1] === 'info') await opts.infoGate?.();
    if (args[1] === 'info') return opts.info === '' ? { code: 1, tail: ['offline'], stdout: '' } : { code: 0, tail: [], stdout: `mxcli (banner)\n${opts.info ?? INFO_JSON}` };
    if (args[1] === 'install') {
      const m = opts.module ?? 'xlsreport';
      writeFileSync(path.join(o.cwd, 'App.mpr'), 'model v2');
      mkdirSync(path.join(o.cwd, 'mprcontents', 'bb'), { recursive: true });
      writeFileSync(path.join(o.cwd, 'mprcontents', 'bb', 'unit2.mxunit'), 'unit 2');
      mkdirSync(path.join(o.cwd, 'javasource', m, 'actions'), { recursive: true });
      writeFileSync(path.join(o.cwd, 'javasource', m, 'actions', 'Export.java'), 'class Export {}');
      return { code: 0, tail: [], stdout: '' };
    }
    return { code: 1, tail: ['unexpected'], stdout: '' };
  };
  const s = new MarketplaceService({
    dataDir: data,
    mxcli: () => 'mxcli-fake',
    token: () => (opts.token === false ? { why: 'This is a test office: it holds no Mendix token' } : { token: SECRET }),
    run,
    identity: () => OFFICE,
    floorName: (id) => (id === 'demo' ? 'Receipts' : id === 'other' ? 'Timesheets' : undefined),
    ...(opts.verify ? { verify: (_f: string, mpr: string, pkg: PackageFacts) => opts.verify!(mpr, pkg) } : {}),
    tell: (_f, _w, text) => (told.push(text), true),
    audit: (...a) => void audits.push(JSON.stringify(a)),
  });
  const downloads = () => calls.filter((c) => c.args[1] === 'download');
  return { s, data, calls, audits, told, downloads };
}

/** mx check's output after installing XLSReport without the module it needs: CE1613 in XLSReport's documents. */
const MISSING_DEP = [
  'Checking app…',
  `[error] [CE1613] "The selected entity 'MxModelReflection.MxObjectType' no longer exists." at Microflow 'XLSReport.IVK_GetTemplates'`,
  `[error] [CE1613] "The selected attribute 'MxModelReflection.MxObjectMember.AttributeName' no longer exists." at Page 'XLSReport.Template_Edit'`,
  `[error] [CE1613] "The selected entity 'Administration.Account' no longer exists." at Microflow 'XLSReport.ACT_Run'`,
  `[error] [CE0117] "Error(s) in expression." at Microflow 'MyFirstModule.Other'`,
  'The app contains: 4 errors.',
].join('\n');

test('git status -z read; what holds a module install up: tracked changes and untracked files under the install paths, never tool files', () => {
  assert.deepEqual(readStatusZ('?? .claude/settings.json\0 M App.mpr\0R  new.txt\0old.txt\0?? javasource/xlsreport/A.java\0'), [
    { code: '??', path: '.claude/settings.json' },
    { code: ' M', path: 'App.mpr' },
    { code: 'R ', path: 'new.txt' },
    { code: '??', path: 'javasource/xlsreport/A.java' },
  ]);
  const paths = installPaths('App.mpr', 'XLSReport');
  assert.deepEqual(paths, ['app.mpr', 'mprcontents/', 'javasource/xlsreport/', 'javascriptsource/xlsreport/', 'widgets/', 'themesource/xlsreport/', 'userlib/']);
  const tools = TOOL_FILES.map((p) => ({ code: '??', path: p }));
  assert.deepEqual(blockers(tools, '.', paths), [], 'untracked tool files never block');
  assert.deepEqual(blockers([...tools, { code: '??', path: 'javasource/xlsreport/Draft.java' }, { code: '??', path: 'widgets/Charts.mpk' }, { code: '??', path: 'javasource/other/X.java' }], '.', paths), ['javasource/xlsreport/Draft.java', 'widgets/Charts.mpk'], 'untracked files where the install writes do');
  assert.deepEqual(blockers([{ code: 'M ', path: 'docs/readme.md' }, { code: ' M', path: 'App.mpr' }], '.', paths), ['docs/readme.md', 'App.mpr'], 'every tracked change does');
  // An app in a subfolder: only its own paths count.
  assert.deepEqual(blockers([{ code: ' M', path: 'tools/x.txt' }, { code: '??', path: 'app/userlib/lib.jar' }, { code: '??', path: 'app/.claude/x' }], 'app', paths), ['app/userlib/lib.jar']);
});

test('a module into an app full of tool files: installed, exactly the install’s paths committed, the tool files left untracked; the model check said', async (t) => {
  const { root, git } = rootApp(t);
  const { s, told } = service(t, { token: false, verify: async () => ({ status: 'pass', errors: 0, warnings: 2 }) });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const out = await s.importFile('demo', r.rid, 'Pat', { bytes: moduleMpk('XLSReport'), name: 'XLSReport-v8.3.3.mpk' });
  assert.ok(out.ok && out.request.status === 'added', out.ok ? `${out.request.status}: ${out.request.note}` : out.error);
  assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['App.mpr', 'javasource/xlsreport/actions/Export.java', 'mprcontents/bb/unit2.mxunit']);
  const left = git('status', '--porcelain', '--untracked-files=all').split('\n').map((l) => l.slice(3)).sort();
  assert.deepEqual(left, [...TOOL_FILES].sort(), 'the tool files are still there, untracked, not committed');
  assert.deepEqual(out.request.added?.check, { status: 'pass', errors: 0, warnings: 2 });
  assert.match(told.at(-1)!, /The office's mx check passed after the install \(0 errors, 2 warnings\)/);
});

test('an untracked file where the install writes holds it up: waiting, the agent told exactly which path; committed, it goes in', async (t) => {
  const { root, git } = rootApp(t);
  mkdirSync(path.join(root, 'javasource', 'xlsreport'), { recursive: true });
  writeFileSync(path.join(root, 'javasource', 'xlsreport', 'Draft.java'), 'class Draft {}');
  const { s, told, calls } = service(t, { token: false });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const out = await s.importFile('demo', r.rid, 'Pat', { bytes: moduleMpk('XLSReport'), name: 'XLSReport-v8.3.3.mpk' });
  assert.ok(out.ok && out.request.status === 'waiting');
  assert.deepEqual(out.request.waiting?.blocking, ['javasource/xlsreport/Draft.java']);
  assert.match(told.at(-1)!, /uncommitted changes a module install would run into \(it rewrites model files\): javasource\/xlsreport\/Draft\.java\./);
  assert.match(told.at(-1)!, /Untracked tool files elsewhere/);
  assert.doesNotMatch(told.at(-1)!.split('would run into')[1].split('. Commit')[0], /\.claude|AGENTS\.md|__pycache__/, 'the tool files are not named as blockers');
  assert.equal(calls.filter((c) => c.args[1] === 'install').length, 0, 'nothing installed');
  const [c] = marketplaceCandidates(await s.view('demo', true), 'demo');
  assert.match(String(c.body.detail), /would run into \(javasource\/xlsreport\/Draft\.java\)/);
  git('add', 'javasource/xlsreport/Draft.java');
  git('commit', '-qm', 'agent draft');
  await s.retryWaiting(['demo']);
  const done = (await s.store.get('demo', r.rid))!;
  assert.equal(done.status, 'added', done.note);
  assert.ok(!git('show', '--name-only', '--format=', 'HEAD').includes('.claude'));
  assert.match(told.at(-1)!, /The model wasn't checked after the install \(the office has no check set up\): run mx check before using it/);
});

test('the mx check after the install: CE1613 naming a module the app lacks leaves the agent’s folder untouched (installed and checked in the office’s copy only), fails "needs module … first"; Ask for … files the request', async (t) => {
  const { root, git } = rootApp(t);
  const head = git('rev-parse', 'HEAD');
  // The real check's reading, with a fake mxcli: docker check's output, then the app's modules.
  const verify = (mpr: string, pkg: PackageFacts) =>
    verifyInstall({ tool: async () => ({ bin: 'mxcli-fake', version: 'nightly-test' }), mxbuild: () => undefined, run: async (_b, args) => ({ code: args[0] === 'docker' ? 1 : 0, stdout: args[0] === 'docker' ? MISSING_DEP : 'banner\n[{"Name":"MyFirstModule"},{"Name":"Administration"},{"Name":"XLSReport"}]', stderr: '', ms: 1 }) }, mpr, pkg);
  const { s, told, audits } = service(t, { token: false, verify });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const out = await s.importFile('demo', r.rid, 'Pat', { bytes: moduleMpk('XLSReport'), name: 'XLSReport-v8.3.3.mpk' });
  assert.ok(!out.ok && /XLSReport needs module MxModelReflection first/.test(out.error), out.ok ? out.request.status : out.error);
  const failed = (await s.store.get('demo', r.rid))!;
  assert.deepEqual([failed.status, failed.failure?.needs, failed.failure?.hard], ['failed', ['MxModelReflection'], false]);
  // Nothing in the agent's folder: no commit, the model as it was, none of the install's files, the tool files untouched.
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(readFileSync(path.join(root, 'App.mpr'), 'utf8'), 'model v1');
  assert.ok(!existsSync(path.join(root, 'mprcontents', 'bb')) && !existsSync(path.join(root, 'javasource')));
  assert.deepEqual(git('status', '--porcelain', '--untracked-files=all').split('\n').map((l) => l.slice(3)).sort(), [...TOOL_FILES].sort());
  assert.match(told.at(-1)!, /needs module MxModelReflection first/);
  assert.match(told.at(-1)!, /--kind module --name MxModelReflection/);
  assert.match(audits.join('\n'), /"needs":\["MxModelReflection"\]/);
  const [c] = marketplaceCandidates(await s.view('demo', true), 'demo');
  assert.ok(c.body.evidence.some((e) => /^Needs first: module MxModelReflection/.test(e.label)));
  assert.match(String(c.body.detail), /Ask for MxModelReflection first/);
  // Ask for it, the office not knowing its content id: the agent is told to ask, nothing else changes.
  const unknown = await s.askFor('demo', r.rid, 'Pat', 'MxModelReflection');
  assert.ok(unknown.ok && unknown.request.rid === r.rid);
  assert.match(told.at(-1)!, /asks you to request module MxModelReflection, which XLSReport needs first/);
  assert.equal((await s.askFor('demo', r.rid, 'Pat', 'Other')).ok, false, 'only a module it needs');
  // The library knows it (another project added it): Ask for … files the request, for the same agent and branch.
  await s.library.keep({ contentId: '69', version: '10.1.0', pkg: readPackage(moduleMpk('MxModelReflection'), 'MxModelReflection-v10.1.0.mpk') as PackageFacts, bytes: moduleMpk('MxModelReflection'), file: 'MxModelReflection-v10.1.0.mpk', source: 'download', by: 'Pat', project: 'other' });
  const filed = await s.askFor('demo', r.rid, 'Pat', 'MxModelReflection');
  assert.ok(filed.ok && filed.request.rid !== r.rid);
  assert.deepEqual([filed.request.id, filed.request.kind, filed.request.name, filed.request.branch, filed.request.by.id], ['69', 'module', 'MxModelReflection', 'dev/reports', 'w1']);
  assert.match(told.at(-1)!, /asked for module MxModelReflection \(item 69\) for you: XLSReport needs it first/);
  assert.match(audits.join('\n'), /marketplace\.dependency/);
});

test('the check that can’t run commits as before and says so; other errors are committed and said', async (t) => {
  const { root, git } = rootApp(t);
  const { s, told } = service(t, { token: false, verify: async () => ({ status: 'unchecked', why: 'Test mode is on: only a fake mxcli runs here' }) });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const out = await s.importFile('demo', r.rid, 'Pat', { bytes: moduleMpk('XLSReport'), name: 'XLSReport-v8.3.3.mpk' });
  assert.ok(out.ok && out.request.status === 'added');
  assert.match(git('log', '-1', '--format=%s'), /^Add module XLSReport 8\.3\.3/);
  assert.match(told.at(-1)!, /The model wasn't checked after the install \(Test mode is on: only a fake mxcli runs here\)/);
  // The pure reading: errors with no module missing are 'errors'; a check without a verdict is unchecked.
  const other = readCheck({ code: 1, stdout: `[error] [CE0117] "Error(s) in expression." at Microflow 'XLSReport.A'\nThe app contains: 1 errors.`, stderr: '', ms: 1 }, 'XLSReport', ['XLSReport']);
  assert.deepEqual(other, { status: 'errors', errors: 1, warnings: 0, codes: ['CE0117'] });
  assert.equal(readCheck({ code: null, stdout: '', stderr: '', killed: true, ms: 1 }, 'X').status, 'unchecked');
  assert.equal(readCheck({ code: 0, stdout: 'Project check passed.\nThe app contains: 0 errors.', stderr: '', ms: 1 }, 'X').status, 'pass');
});

test('missing modules: only from errors in the installed module, never System, the module itself, one the app has, or a widget id', () => {
  assert.deepEqual(missingModules(MISSING_DEP, 'XLSReport', ['MyFirstModule', 'Administration', 'XLSReport']), ['MxModelReflection']);
  assert.deepEqual(missingModules(MISSING_DEP, 'XLSReport'), ['Administration', 'MxModelReflection'], 'without the app’s list, Administration is named too');
  assert.deepEqual(missingModules(`[error] [CE1613] "The selected entity 'Other.Thing' no longer exists." at Microflow 'MyFirstModule.Old'`, 'XLSReport'), [], 'an older broken reference elsewhere is not the install’s');
  assert.deepEqual(missingModules(`[error] [CE1613] "The selected widget 'com.example.widget.web.Datagrid' no longer exists." at Page 'XLSReport.P'\n[error] [CE1613] "The selected entity 'System.User' no longer exists." at Page 'XLSReport.P'`, 'XLSReport'), []);
  assert.deepEqual(modulesFromJson('mxcli banner\n[{"Name":"A"},{"Module":"B"}]'), ['A', 'B']);
  assert.equal(modulesFromJson('not json'), undefined);
});

test('the library: a download kept once by its own name and version; the next request (another project, no token) uses it without a download, said on the card and audited', async (t) => {
  const pkg = moduleMpk('XLSReport');
  const first = rootApp(t);
  const a = service(t, { pkg, fileName: 'XLSReport-v8.3.3.mpk' });
  const { request: r1 } = await a.s.ask('demo', AGENT, first.root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  assert.ok((await a.s.approve('demo', r1.rid, 'Pat')).ok);
  assert.equal(a.downloads().length, 1);
  assert.deepEqual(a.downloads()[0].args.slice(0, 5), ['marketplace', 'download', '726', '--version', '8.3.3']);
  assert.ok(a.downloads()[0].args.at(-1)!.endsWith('/'), 'into a folder: mxcli keeps the download’s own name');
  const [e] = await a.s.library.list();
  assert.deepEqual([e.contentId, e.key, e.version, e.kind, e.name, e.file, e.source, e.projects], ['726', '8.3.3', '8.3.3', 'module', 'XLSReport', 'XLSReport-v8.3.3.mpk', 'download', ['demo']]);
  assert.ok(existsSync(path.join(a.data, 'library', 'marketplace', '726', '8.3.3', 'XLSReport-v8.3.3.mpk')));
  assert.ok(existsSync(path.join(a.data, 'library', 'marketplace', '726', '8.3.3', 'facts.json')));
  // Another project, a test office (no token): the card says the library has it, and the button works.
  const second = rootApp(t);
  const b = service(t, { token: false, data: a.data, pkg });
  const { request: r2 } = await b.s.ask('other', AGENT, second.root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const v = await b.s.view('other', true);
  assert.equal(v.canDownload, false);
  assert.equal(v.requests[0].library?.project, 'Receipts');
  const [c] = marketplaceCandidates(v, 'other');
  assert.ok(c.body.evidence.some((x) => /^From the office library \(8\.3\.3, downloaded \d{4}-\d\d-\d\d for Receipts\)$/.test(x.label)), c.body.evidence.map((x) => x.label).join(' | '));
  const out = await b.s.approve('other', r2.rid, 'Pat');
  assert.ok(out.ok && out.request.status === 'added', out.ok ? out.request.status : out.error);
  assert.equal(b.downloads().length, 0, 'not downloaded again');
  assert.equal(out.request.added?.library?.project, 'Receipts');
  assert.match(b.audits.join('\n'), /marketplace\.library-hit/);
  assert.match(b.told.at(-1)!, /from the office library: nothing downloaded/);
  const used = (await b.s.library.list())[0];
  assert.deepEqual([used.uses, used.projects], [2, ['demo', 'other']]);
});

test('the library and "latest": asked first; a match is used, another version downloads that version; offline the newest copy, said so; a changed copy is dropped', async (t) => {
  // Each request goes into an app of its own (the same widget file committed twice would be nothing to commit).
  const app = () => rootApp(t).root;
  // The fixture says the latest is 2.6.0. The library has 2.5.0 only: a miss, so 2.6.0 is downloaded by number.
  const a = service(t, { pkg: widgetMpk('FileUploader', '2.6.0'), fileName: 'FileUploader-2.6.0.mpk' });
  const keep = (v: string) => a.s.library.keep({ contentId: '235351', version: v, pkg: readPackage(widgetMpk('FileUploader', v), 'x.mpk') as PackageFacts, bytes: widgetMpk('FileUploader', v), file: `FileUploader-${v}.mpk`, source: 'file', by: 'Pat', project: 'other' });
  await keep('2.5.0');
  const { request: r1 } = await a.s.ask('demo', AGENT, app(), 'dev/reports', { id: '235351', kind: 'widget', name: 'FileUploader' });
  assert.ok((await a.s.approve('demo', r1.rid, 'Pat')).ok);
  assert.deepEqual(a.downloads()[0].args.slice(0, 5), ['marketplace', 'download', '235351', '--version', '2.6.0'], 'the latest asked for by number');
  assert.equal((await a.s.library.find('235351', '2.6.0'))?.source, 'download');
  // Now the library has 2.6.0: the next request for the latest is a hit.
  const { request: r2 } = await a.s.ask('demo', { id: 'w2', name: 'Ivo' }, app(), 'dev/reports', { id: '235351', kind: 'widget', name: 'FileUploader' });
  const hit = await a.s.approve('demo', r2.rid, 'Pat');
  assert.ok(hit.ok && hit.request.added?.library?.version === '2.6.0' && !hit.request.added.library.offline);
  assert.equal(a.downloads().length, 1);
  // Offline (no token): the newest copy, said so.
  const b = service(t, { token: false, data: a.data });
  const { request: r3 } = await b.s.ask('demo', { id: 'w3', name: 'Uma' }, app(), 'dev/reports', { id: '235351', kind: 'widget', name: 'FileUploader' });
  const off = await b.s.approve('demo', r3.rid, 'Pat');
  assert.ok(off.ok && off.request.added?.library?.offline === true && off.request.added.pkg.version === '2.6.0');
  assert.match(b.audits.join('\n'), /the latest version couldn’t be asked, so the newest copy/);
  assert.match(libraryWords(off.request.added!.library!), /couldn’t ask the Marketplace for the latest version/);
  // The Marketplace not answering (info fails) counts as offline too.
  const c = service(t, { data: a.data, info: '' });
  const { request: r4 } = await c.s.ask('demo', { id: 'w4', name: 'Bo' }, app(), 'dev/reports', { id: '235351', kind: 'widget', name: 'FileUploader' });
  const noInfo = await c.s.approve('demo', r4.rid, 'Pat');
  assert.ok(noInfo.ok && noInfo.request.added?.library?.offline === true);
  assert.equal(c.downloads().length, 0);
  // A copy changed on disk is dropped, and the office downloads instead.
  const e = (await a.s.library.find('235351', '2.6.0'))!;
  writeFileSync(a.s.library.file(e), 'tampered');
  const { request: r5 } = await a.s.ask('demo', { id: 'w5', name: 'Kai' }, app(), 'dev/reports', { id: '235351', kind: 'widget', version: '2.6.0', name: 'FileUploader' });
  assert.ok((await a.s.approve('demo', r5.rid, 'Pat')).ok);
  assert.equal(a.downloads().length, 2, 'downloaded again');
  assert.equal((await a.s.library.find('235351', '2.6.0'))?.sha256, e.sha256, 'the good copy is back');
});

test('the library is bounded: past its size the least recently used copies go, never the one just kept; Remove lets one go', async (t) => {
  const data = tmp('mkt-lib-');
  t.after(() => removeDir(data));
  let now = 1_000;
  const lib = new PackageLibrary(data, () => (now += 1_000), 2 * widgetMpk('W', '1.0.0').length + 10);
  const keep = (v: string) => lib.keep({ contentId: '1', version: v, pkg: readPackage(widgetMpk('W', v), 'w.mpk') as PackageFacts, bytes: widgetMpk('W', v), file: `W-${v}.mpk`, source: 'download', by: 'Pat', project: 'demo' });
  await keep('1.0.0');
  await keep('1.1.0');
  assert.equal((await lib.list()).length, 2);
  // The same package again is only marked used (kept once, by sha256).
  await keep('1.0.0');
  assert.equal((await lib.list()).length, 2);
  await keep('1.2.0');
  assert.deepEqual((await lib.list()).map((e) => e.version).sort(), ['1.0.0', '1.2.0'], '1.1.0, used least recently, went');
  assert.equal((await lib.newest('1'))?.version, '1.2.0');
  assert.equal(await lib.remove('1', '1.2.0'), true);
  assert.deepEqual((await lib.list()).map((e) => e.version), ['1.0.0']);
  assert.ok(!existsSync(path.join(data, 'library', 'marketplace', '1', '1.2.0')));
});

test('a confirmed package (named otherwise) that needs a module first: not committed, the kept package stays, confirmed again once the module is in, never downloaded again', async (t) => {
  const { root, git } = rootApp(t);
  let check: ModelCheck = { status: 'missing', needs: ['MxModelReflection'], errors: 3, codes: ['CE1613'] };
  const { s, downloads, audits } = service(t, { pkg: moduleMpk('XLSReport'), fileName: 'XLSReport-v8.3.3.mpk', verify: async () => check });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'SheetExporter' });
  assert.equal((await s.approve('demo', r.rid, 'Pat')).ok && (await s.store.get('demo', r.rid))!.status, 'confirm');
  const first = await s.confirm('demo', r.rid, 'Pat');
  assert.ok(!first.ok && /needs module MxModelReflection first/.test(first.error));
  const failed = (await s.store.get('demo', r.rid))!;
  assert.deepEqual([failed.status, failed.failure?.needs, !!failed.resolved], ['failed', ['MxModelReflection'], true], 'the kept package is still there for the confirm');
  assert.equal(git('log', '--oneline').split('\n').length, 1);
  const [c] = marketplaceCandidates(await s.view('demo', true), 'demo');
  assert.ok(c.body.evidence.some((e) => /^Needs first: module MxModelReflection/.test(e.label)));
  // The module went in meanwhile: the same confirm adds it, from the kept package.
  check = { status: 'pass', errors: 0, warnings: 0 };
  const again = await s.confirm('demo', r.rid, 'Pat');
  assert.ok(again.ok && again.request.status === 'added', again.ok ? again.request.status : again.error);
  assert.equal(downloads().length, 1, 'downloaded once');
  assert.equal((await s.library.list())[0].uses, 1, 'kept in the library once, not counted again on the confirm');
  assert.match(audits.join('\n'), /marketplace\.added/);
});

test('the install and its check run in the office’s own copy: a check that rewrites the model leaves the agent’s folder alone, and what the install wrote is committed', async (t) => {
  const { root, git } = rootApp(t);
  const seen: string[] = [];
  // Like `mxcli docker check` at its worst: the widget definitions rewritten, a split model collapsed (mprcontents/ gone).
  const verify = async (mpr: string): Promise<ModelCheck> => {
    seen.push(mpr);
    writeFileSync(mpr, 'collapsed by the check');
    rmSync(path.join(path.dirname(mpr), 'mprcontents'), { recursive: true, force: true });
    return { status: 'pass', errors: 0, warnings: 0 };
  };
  const { s, calls } = service(t, { token: false, verify });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const out = await s.importFile('demo', r.rid, 'Pat', { bytes: moduleMpk('XLSReport'), name: 'XLSReport-v8.3.3.mpk' });
  assert.ok(out.ok && out.request.status === 'added', out.ok ? `${out.request.status}: ${out.request.note}` : out.error);
  assert.equal(seen.length, 1);
  assert.ok(!path.resolve(seen[0]).startsWith(path.resolve(root)), 'the check never ran on the agent’s folder');
  const install = calls.find((c) => c.args[1] === 'install')!;
  assert.ok(!path.resolve(install.args[install.args.indexOf('-p') + 1]).startsWith(path.resolve(root)), 'nor the install');
  assert.equal(git('show', 'HEAD:App.mpr'), 'model v2', 'the install’s bytes, not what the check left');
  assert.equal(git('show', 'HEAD:mprcontents/bb/unit2.mxunit'), 'unit 2');
  assert.equal(readFileSync(path.join(root, 'mprcontents', 'aa', 'unit1.mxunit'), 'utf8'), 'unit 1');
  assert.deepEqual(git('status', '--porcelain', '--untracked-files=all').split('\n').map((l) => l.slice(3)).sort(), [...TOOL_FILES].sort());
});

test('the agent changes the model while the check runs: nothing of it committed or undone, the request waits; a model commit meanwhile: installed again on top of it', async (t) => {
  const { root, git } = rootApp(t);
  let during: (() => void) | undefined = () => {
    writeFileSync(path.join(root, 'App.mpr'), 'agent edit');
    mkdirSync(path.join(root, 'mprcontents', 'cc'), { recursive: true });
    writeFileSync(path.join(root, 'mprcontents', 'cc', 'new.mxunit'), 'agent unit');
  };
  const verify = async (): Promise<ModelCheck> => {
    const f = during;
    during = undefined;
    f?.();
    return { status: 'pass', errors: 0, warnings: 0 };
  };
  const { s, told } = service(t, { token: false, verify });
  const head = git('rev-parse', 'HEAD');
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const out = await s.importFile('demo', r.rid, 'Pat', { bytes: moduleMpk('XLSReport'), name: 'XLSReport-v8.3.3.mpk' });
  assert.ok(out.ok && out.request.status === 'waiting', out.ok ? out.request.status : out.error);
  assert.equal(git('rev-parse', 'HEAD'), head, 'nothing committed');
  assert.equal(readFileSync(path.join(root, 'App.mpr'), 'utf8'), 'agent edit', 'the agent’s model edit is not undone');
  assert.equal(readFileSync(path.join(root, 'mprcontents', 'cc', 'new.mxunit'), 'utf8'), 'agent unit');
  assert.ok(!existsSync(path.join(root, 'javasource')), 'nothing of the install written');
  assert.ok(out.request.waiting?.blocking?.includes('App.mpr'));
  // The agent commits its model change, and commits again while the next install runs.
  git('add', '-A', 'App.mpr', 'mprcontents');
  git('commit', '-qm', 'agent model work');
  during = () => {
    writeFileSync(path.join(root, 'App.mpr'), 'agent edit 2');
    git('commit', '-qam', 'more agent model work');
  };
  await s.retryWaiting(['demo']);
  const moved = (await s.store.get('demo', r.rid))!;
  assert.equal(moved.status, 'waiting', moved.note);
  assert.match(String(moved.note), /committed model changes \(App\.mpr\) while the office installed the module/);
  assert.equal(git('log', '-1', '--format=%s'), 'more agent model work', 'the office committed nothing over it');
  // Next minute: installed on top of the agent's commits.
  await s.retryWaiting(['demo']);
  const done = (await s.store.get('demo', r.rid))!;
  assert.equal(done.status, 'added', done.note);
  assert.match(git('log', '-1', '--format=%s'), /^Add module XLSReport 8\.3\.3/);
  assert.equal(git('log', '--format=%s').split('\n')[1], 'more agent model work');
  assert.match(told.at(-1)!, /The office added module XLSReport/);
});

test('two clicks at once, or a decline while approve looks the latest version up: one action only, one download, one commit', async (t) => {
  const { root, git } = rootApp(t);
  let gate: Promise<unknown> | undefined;
  const { s, calls, downloads, told } = service(t, { pkg: widgetMpk('FileUploader', '2.6.0'), fileName: 'FileUploader-2.6.0.mpk', infoGate: () => gate });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '235351', kind: 'widget', name: 'FileUploader' });
  // Hold approve's lookup of the latest version.
  let free!: () => void;
  gate = new Promise<void>((res) => (free = res));
  const looked = calls.filter((x) => x.args[1] === 'info').length;
  const first = s.approve('demo', r.rid, 'Pat');
  while (calls.filter((x) => x.args[1] === 'info').length === looked) await new Promise((res) => setTimeout(res, 5));
  const twice = await s.approve('demo', r.rid, 'Pat');
  const declined = await s.decline('demo', r.rid, 'Ivo', 'not now');
  assert.deepEqual([twice.ok, !twice.ok && twice.status, declined.ok, !declined.ok && declined.status], [false, 409, false, 409]);
  free();
  const won = await first;
  assert.ok(won.ok && won.request.status === 'added', won.ok ? won.request.status : won.error);
  assert.equal(downloads().length, 1, 'downloaded once');
  assert.equal(git('log', '--format=%s').split('\n').filter((l) => l.startsWith('Add widget')).length, 1, 'committed once');
  assert.ok(!told.some((x) => /declined/.test(x)), 'the agent is never told “declined” for one that was added');
  assert.equal((await s.store.get('demo', r.rid))!.status, 'added');
});

test('two confirms at once: one adds it, the other is refused (never two installs on the same model)', async (t) => {
  const { root, git } = rootApp(t);
  const { s, calls } = service(t, { pkg: moduleMpk('XLSReport'), fileName: 'XLSReport-v8.3.3.mpk' });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'ExcelExporter' });
  assert.equal((await s.approve('demo', r.rid, 'Pat')).ok && (await s.store.get('demo', r.rid))!.status, 'confirm');
  const [a, b] = await Promise.all([s.confirm('demo', r.rid, 'Pat'), s.confirm('demo', r.rid, 'Ivo')]);
  assert.equal([a, b].filter((x) => x.ok).length, 1, [a, b].map((x) => (x.ok ? x.request.status : x.error)).join(' | '));
  assert.equal(calls.filter((c) => c.args[1] === 'install').length, 1);
  assert.equal(git('log', '--format=%s').split('\n').filter((l) => l.startsWith('Add module')).length, 1);
});

test('the library trusts the office’s own download: a PM’s file accepted only by a confirm is not kept; one that matches is, but a download replaces it, and a library copy from a file says so', async (t) => {
  // A wrong file confirmed as what it is: added, never kept under the item.
  const one = rootApp(t);
  const a = service(t, { token: false });
  const { request: r1 } = await a.s.ask('demo', AGENT, one.root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  assert.equal((await a.s.importFile('demo', r1.rid, 'Pat', { bytes: moduleMpk('Foo'), name: 'Foo_8.3.3.mpk' })).ok && (await a.s.store.get('demo', r1.rid))!.status, 'confirm');
  const added = await a.s.confirm('demo', r1.rid, 'Pat');
  assert.ok(added.ok && added.request.status === 'added', added.ok ? added.request.status : added.error);
  assert.deepEqual(await a.s.library.list(), [], 'a confirmed file is not the item: not in the library');
  // A file that matches outright is kept, as a file.
  const two = rootApp(t);
  const { request: r2 } = await a.s.ask('demo', AGENT, two.root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  assert.ok((await a.s.importFile('demo', r2.rid, 'Pat', { bytes: moduleMpk('XLSReport', { 'patched.mpk': widgetMpk('Patched', '1.0.0') }), name: 'XLSReport_8.3.3.mpk' })).ok);
  assert.deepEqual((await a.s.library.list()).map((e) => [e.key, e.source]), [['8.3.3', 'file']]);
  // Without a token the file copy is used, and said to be a PM's file (card, audit, agent).
  const three = rootApp(t);
  const { request: r3 } = await a.s.ask('other', AGENT, three.root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  const [card] = marketplaceCandidates(await a.s.view('other', true), 'other');
  assert.ok(card.body.evidence.some((x) => /^From the office library \(8\.3\.3, given as a package file/.test(x.label)));
  const fromFile = await a.s.approve('other', r3.rid, 'Pat');
  assert.ok(fromFile.ok && fromFile.request.added?.how === 'file', fromFile.ok ? fromFile.request.added?.how : fromFile.error);
  assert.match(a.told.at(-1)!, /from the office library \(a package file a Project Manager gave it\): nothing downloaded/);
  assert.match(a.audits.join('\n'), /a package file a PM gave it/);
  // With a token the office downloads instead, and its download takes the file's place.
  const four = rootApp(t);
  const b = service(t, { data: a.data, pkg: moduleMpk('XLSReport'), fileName: 'XLSReport-v8.3.3.mpk' });
  const { request: r4 } = await b.s.ask('other', AGENT, four.root, 'dev/reports', { id: '726', kind: 'module', version: '8.3.3', name: 'XLSReport' });
  assert.equal((await b.s.view('other', true)).requests.find((x) => x.rid === r4.rid)?.library, undefined, 'the card doesn’t offer the file copy when the office can download');
  const got = await b.s.approve('other', r4.rid, 'Pat');
  assert.ok(got.ok && got.request.status === 'added' && !got.request.added?.library, got.ok ? got.request.status : got.error);
  assert.equal(b.downloads().length, 1, 'downloaded, not the PM’s file');
  assert.deepEqual((await b.s.library.list()).map((e) => [e.key, e.source, e.name]), [['8.3.3', 'download', 'XLSReport']]);
});

test('a corrected ask with the package’s version joins the confirm card of a request that asked for the latest', async (t) => {
  const { root } = rootApp(t);
  const { s } = service(t, { pkg: moduleMpk('XLSReport'), fileName: 'XLSReport-v8.3.3.mpk', info: '' });
  const { request: r } = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', name: 'ExcelExporter' });
  await s.approve('demo', r.rid, 'Pat');
  assert.equal((await s.store.get('demo', r.rid))!.status, 'confirm');
  const again = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', name: 'XLSReport', version: '8.3.3' });
  assert.deepEqual([again.joined, again.request.rid], [true, r.rid]);
  assert.equal((await s.store.get('demo', r.rid))!.status, 'confirm', 'the one-click card stays');
  const other = await s.ask('demo', AGENT, root, 'dev/reports', { id: '726', kind: 'module', name: 'XLSReport', version: '9.0.0' });
  assert.equal(other.joined, false, 'another version is another request');
});
