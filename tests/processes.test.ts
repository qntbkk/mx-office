// The Processes tab's reading (shared/processes.ts, server/processes/): the toolkit's process model parsed leniently
// (lanes, kinds defaulted, broken steps and edges left out with a line each, "continues in" across processes), the
// page → wireframe rule (data-mx-page, PAGE-MAP.tsv, file stem, short names), the rows a process is laid out in,
// the built overlay (built, planned, differs: a missing page or microflow, a role that can't open or run it,
// wildcard microflow names, lanes matched to user roles, pages a role reaches on no step, add-ons left out), and
// the Design gallery's wireframe cards, processes derived from the app's navigation when there is no map, and the app's facts read from a made-up MPR v2 project in git. A neutral example app; no mxcli, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { builtCounts, byModule, derivedRoles, parseProcessModel, processesOfLane, rowsOf, wireframeCounts, wireframeIndex, wireframesDirOf } from '../src/shared/processes.js';
import { overlay, patternOf, wireframeCards, type AppFacts } from '../src/server/processes/built.js';
import { appFactsOf, navigationOf } from '../src/server/processes/index.js';
import { deriveProcesses, type DeriveInput } from '../src/server/processes/derive.js';
import { ModelUnits } from '../src/server/model/units.js';
import { stopExecWorker } from '../src/server/offloop/exec.js';
import { removeDir } from './support/cleanup.js';
import { hasSqlite, project } from './support/mendix.js';

test.after(() => stopExecWorker());

const WF = [
  { path: 'design/wireframes/visit-new.html', head: '<!doctype html><html><body data-mx-page="Visits.Visit_New" class="x">' },
  { path: 'design/wireframes/visit-list.html', head: '<html data-mx-page="Visits.Visit_Overview"><body>' },
  { path: 'design/wireframes/desk-checkin.html', head: '<html><body>' },
  { path: 'design/wireframes/badge.html', head: '<html><body>' },
];
const TSV = 'Visits.Desk_CheckIn\tdesk-checkin.html\nBadge_Print\tbadge.html\nGhost_Page\tnope.html\n# a comment\n';

const MODEL = {
  schema: 'process-model/1',
  app: 'Visitor Registration',
  lanes: [
    { id: 'host', label: 'Host', kind: 'role' },
    { id: 'reception', label: 'Reception Desk', kind: 'role' },
    { id: 'sys', label: 'System', kind: 'system' },
  ],
  processes: [
    {
      id: 'register',
      title: 'Register a visit',
      summary: 'A host registers a visitor; reception checks them in.',
      steps: [
        { id: 'r1', lane: 'host', page: 'Visits.Visit_New', actions: ['ACT_Visit_Save'], next: ['r2'] },
        { id: 'r2', lane: 'sys', actions: ['SUB_Visit_Notify_*'], does: 'Mails the visitor', next: [{ to: 'r3', label: 'sent' }] },
        { id: 'r3', lane: 'reception', kind: 'decision', title: 'Arrived?', next: [{ to: 'r4', label: 'yes' }, { to: 'r5', label: 'no' }] },
        { id: 'r4', lane: 'reception', page: 'Desk_CheckIn', actions: ['ACT_Visit_CheckIn'], next: ['b1'] },
        { id: 'r5', lane: 'reception', kind: 'end' },
        { id: 'r6', lane: 'nobody', title: 'Stray' },
        { lane: 'host' },
        { id: 'r7', lane: 'host', page: 'Visits.Visit_Overview', next: ['zz'] },
      ],
    },
    { id: 'badge', title: 'Print a badge', steps: [{ id: 'b1', lane: 'reception', page: 'Badge_Print', actions: ['ACT_Badge_Print'], next: ['b2'] }, { id: 'b2', lane: 'reception', page: 'Visits.Badge_Reprint', wireframeMissing: 'Reuses Badge_Print' }] },
  ],
  standalone: [{ useCase: 'UC-9', reason: 'Admin only' }],
};

test('wireframes: data-mx-page on <body> or <html>, PAGE-MAP rows, stems and short names', () => {
  const ix = wireframeIndex(WF, TSV);
  assert.equal(ix.resolve('Visits.Visit_New'), 'design/wireframes/visit-new.html');
  assert.equal(ix.resolve('Visit_New'), 'design/wireframes/visit-new.html', 'a short name');
  assert.equal(ix.resolve('Other.Visit_Overview'), 'design/wireframes/visit-list.html', 'the short name of what was asked');
  assert.equal(ix.resolve('Visits.Desk_CheckIn'), 'design/wireframes/desk-checkin.html', 'PAGE-MAP');
  assert.equal(ix.resolve('Desk_CheckIn'), 'design/wireframes/desk-checkin.html');
  assert.equal(ix.resolve('badge'), 'design/wireframes/badge.html', 'the stem');
  assert.equal(ix.resolve('Nothing_Here'), undefined);
  assert.equal(ix.resolve(undefined), undefined);
  assert.deepEqual(ix.warnings, ['PAGE-MAP.tsv names nope.html for Ghost_Page, which is not a wireframe']);
  assert.equal(wireframesDirOf('design/process-model.json'), 'design/wireframes');
  assert.equal(wireframesDirOf('design/process-model.json', './ux/frames/'), 'ux/frames');
});

test('the model: lanes, kinds defaulted, wireframes resolved, broken parts left out with a line, continues in', () => {
  const m = parseProcessModel(MODEL, wireframeIndex(WF, TSV));
  assert.equal(m.app, 'Visitor Registration');
  assert.deepEqual(m.lanes.map((l) => `${l.id}:${l.kind}`), ['host:role', 'reception:role', 'sys:system']);
  const [reg, badge] = m.processes;
  const s = Object.fromEntries(reg.steps.map((x) => [x.id, x]));
  assert.equal(s.r1.kind, 'task');
  assert.equal(s.r1.wireframe, 'design/wireframes/visit-new.html');
  assert.equal(s.r2.kind, 'system', 'no page, a system lane');
  assert.equal(s.r4.wireframe, 'design/wireframes/desk-checkin.html');
  assert.deepEqual(s.r3.next, [{ to: 'r4', label: 'yes' }, { to: 'r5', label: 'no' }]);
  assert.deepEqual(s.r4.next, [{ to: 'b1', process: 'badge' }], 'continues in another process');
  assert.equal(s.r6.lane, 'host', 'an unknown lane falls back to the first');
  assert.deepEqual(s.r7.next, [], 'an edge to nowhere is dropped');
  assert.equal(badge.steps[1].wireframeMissing, 'Reuses Badge_Print');
  assert.equal(badge.steps[1].wireframe, undefined);
  assert.ok(m.problems.includes('r6: lane nobody is not one of the model\'s lanes'));
  assert.ok(m.problems.includes('register: a step has no id'));
  assert.ok(m.problems.includes('r7: next step zz is not in the model'));
  assert.ok(!m.problems.some((p) => p.includes('Badge_Reprint')), 'a recorded wireframeMissing is not a problem');
  assert.deepEqual(m.standalone, [{ useCase: 'UC-9', reason: 'Admin only' }]);
  assert.deepEqual(processesOfLane(m, 'reception').map((p) => p.id), ['register', 'badge']);
  // Never throws.
  assert.deepEqual(parseProcessModel('nope').problems, ['The process model is not a JSON object']);
  assert.match(parseProcessModel({ schema: 'process-model/9' }).problems[0], /process-model\/9/);
  assert.equal(parseProcessModel({ processes: [{ id: 'p', steps: 'x' }] }).processes[0].steps.length, 0);
});

test('rows: down the longest path, a shared lane and row pushed down, col when the model sets it', () => {
  const m = parseProcessModel(MODEL, wireframeIndex(WF, TSV));
  const rows = rowsOf(m.processes[0]);
  assert.equal(rows.get('r1'), 0);
  assert.equal(rows.get('r2'), 1);
  assert.equal(rows.get('r3'), 2);
  assert.ok(rows.get('r4')! > rows.get('r3')! && rows.get('r5')! > rows.get('r3')!);
  assert.notEqual(rows.get('r4'), rows.get('r5'), 'two steps in one lane never share a row');
  const withCol = parseProcessModel({ lanes: [{ id: 'a' }], processes: [{ id: 'p', steps: [{ id: 'x', lane: 'a', col: 3 }, { id: 'y', lane: 'a', col: 1 }] }] });
  const r2 = rowsOf(withCol.processes[0]);
  assert.ok(r2.get('y')! < r2.get('x')!);
});

const facts = (): AppFacts => ({
  pages: new Map([
    ['Visits.Visit_New', ['Visits.Host']],
    ['Visits.Visit_Overview', ['Visits.Host', 'Visits.Desk']],
    ['Visits.Desk_CheckIn', ['Visits.Admin']],
    ['Visits.Host_Settings', ['Visits.Host']],
    ['Mailer.Mail_Setup', ['Mailer.User']],
    ['Visits.Desk_Home', ['Visits.Desk']],
  ]),
  flows: new Map([
    ['Visits.ACT_Visit_Save', ['Visits.Host']],
    ['Visits.SUB_Visit_Notify_Mail', []],
    ['Visits.ACT_Visit_CheckIn', ['Visits.Admin']],
  ]),
  userRoles: new Map([
    ['Host', ['Visits.Host', 'Mailer.User']],
    ['ReceptionDesk', ['Visits.Desk']],
  ]),
  addons: new Set(['Mailer']),
});

test('built: built, planned, differs (can’t open, can’t run, missing microflow), wildcards, lanes matched, unplaced pages', () => {
  const m = parseProcessModel(MODEL, wireframeIndex(WF, TSV));
  const roles = overlay(m.lanes, m.processes, facts());
  assert.equal(m.lanes[0].userRole, 'Host');
  assert.equal(m.lanes[1].userRole, 'ReceptionDesk', 'the label, ignoring case and spaces');
  assert.equal(m.lanes[2].userRole, undefined);
  const s = Object.fromEntries(m.processes.flatMap((p) => p.steps).map((x) => [x.id, x]));
  assert.deepEqual(s.r1.built, { state: 'built', notes: [], page: 'Visits.Visit_New' });
  assert.equal(s.r2.built!.state, 'built', 'SUB_Visit_Notify_* matches');
  assert.equal(s.r3.built!.state, 'unchecked');
  assert.equal(s.r4.built!.state, 'differs');
  assert.deepEqual(s.r4.built!.notes, ['ReceptionDesk can’t open Visits.Desk_CheckIn', 'ReceptionDesk can’t run Visits.ACT_Visit_CheckIn']);
  assert.equal(s.r7.built!.state, 'built', 'a page and no actions');
  assert.equal(s.r6.built!.state, 'unchecked', 'no page, no actions');
  assert.equal(s.b1.built!.state, 'planned');
  assert.deepEqual(s.b1.built!.notes, ['Page Badge_Print isn’t in the app yet', 'Microflow ACT_Badge_Print isn’t in the app yet']);
  const c = builtCounts(m.processes[0]);
  assert.equal(c.built, 4, 'differs is built, just not as the map says');
  assert.equal(c.differs, 1);
  assert.deepEqual(roles, [
    { role: 'Host', unplaced: ['Visits.Host_Settings'] },
    { role: 'ReceptionDesk', unplaced: ['Visits.Desk_Home'] },
  ], 'add-on pages and pages on a step are not unplaced');
  assert.equal(patternOf('Mod.SUB_*_Mail')!.test('SUB_Visit_Mail'), true);
  assert.equal(patternOf('Plain'), undefined);
});

test('built: a microflow found but the page missing is differs; a missing microflow beside a built page says so', () => {
  const m = parseProcessModel({
    lanes: [{ id: 'host', label: 'Host' }],
    processes: [{ id: 'p', steps: [{ id: 'a', lane: 'host', page: 'Gone_Page', actions: ['ACT_Visit_Save'] }, { id: 'b', lane: 'host', page: 'Visit_New', actions: ['ACT_Nope'] }] }],
  });
  overlay(m.lanes, m.processes, facts());
  const [a, b] = m.processes[0].steps;
  assert.equal(a.built!.state, 'differs');
  assert.equal(b.built!.state, 'differs');
  assert.deepEqual(b.built!.notes, ['Microflow ACT_Nope isn’t in the app']);
});

test('wireframe cards: matches, differs (a lane’s role can’t open it), not built, by module, pages with no wireframe', () => {
  const ix = wireframeIndex(WF, TSV);
  assert.deepEqual(ix.names.get('design/wireframes/desk-checkin.html'), ['desk-checkin', 'Visits.Desk_CheckIn']);
  const m = parseProcessModel(MODEL, ix);
  const app = facts();
  overlay(m.lanes, m.processes, app);
  const { cards, noWireframe } = wireframeCards(ix, m.lanes, m.processes, app);
  const by = Object.fromEntries(cards.map((c) => [c.key, c]));
  assert.equal(by['Visits.Visit_New'].state, 'matches');
  assert.equal(by['Visits.Visit_New'].page, 'Visits.Visit_New');
  assert.deepEqual(by['Visits.Visit_New'].roles, ['Host']);
  assert.deepEqual(by['Visits.Visit_New'].steps, [{ process: 'register', processTitle: 'Register a visit', step: 'r1', title: 'r1' }]);
  assert.equal(by['desk-checkin'].state, 'differs', 'found through PAGE-MAP; the Reception Desk lane shows it but can’t open it');
  assert.deepEqual(by['desk-checkin'].notes, ['ReceptionDesk can’t open it, but shows it in Register a visit (r4)']);
  assert.equal(by['desk-checkin'].module, 'Visits');
  assert.equal(by.badge.state, 'not-built');
  assert.equal(by.badge.module, '', 'no page and a key with no module');
  assert.deepEqual(noWireframe, ['Visits.Desk_Home', 'Visits.Host_Settings'], 'Marketplace pages left out');
  assert.deepEqual(wireframeCounts(cards), { matches: 2, differs: 1, 'not-built': 1, unchecked: 0, total: 4 });
  assert.deepEqual(byModule(cards).map(([k, v]) => [k, v.length]), [['Visits', 3], ['', 1]]);
  // Without a process model, and without the app: every wireframe, unchecked.
  const bare = wireframeCards(ix, [], [], undefined);
  assert.deepEqual(bare.cards.map((c) => c.state), ['unchecked', 'unchecked', 'unchecked', 'unchecked']);
  assert.deepEqual(bare.noWireframe, []);
  const noModel = wireframeCards(ix, [], [], facts());
  assert.equal(noModel.cards.find((c) => c.key === 'desk-checkin')!.state, 'matches', 'no lane shows it, so no role is expected to open it');
});

const SKIP = !(await hasSqlite()) && 'no node:sqlite';
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim();

test('the app’s facts from its units in git: pages and flows with their roles, user roles, only the flows asked for', { skip: SKIP }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ao-proc-'));
  const units = new ModelUnits(path.join(dir, '.cache'));
  t.after(() => {
    units.close();
    removeDir(dir);
  });
  const r = path.join(dir, 'repo');
  mkdirSync(r);
  git(r, 'init', '-q', '-b', 'main');
  await project(r, [
    { n: 1, container: 1, hash: 'p', doc: { $Type: 'Projects$Project' } },
    { n: 2, container: 1, hash: 'm', doc: { $Type: 'Projects$ModuleImpl', Name: 'Visits' } },
    { n: 3, container: 2, hash: 'pg', doc: { $Type: 'Forms$Page', Name: 'Visit_New', AllowedModuleRoles: [1, 'Visits.Host'] } },
    { n: 4, container: 2, hash: 'mf', doc: { $Type: 'Microflows$Microflow', Name: 'ACT_Visit_Save', AllowedModuleRoles: [1, 'Visits.Host'] } },
    { n: 5, container: 2, hash: 'mf2', doc: { $Type: 'Microflows$Microflow', Name: 'ACT_Other', AllowedModuleRoles: [1, 'Visits.Admin'] } },
    { n: 6, container: 1, hash: 'sec', doc: { $Type: 'Security$ProjectSecurity', UserRoles: [3, { $Type: 'Security$UserRole', Name: 'Host', ModuleRoles: [1, 'Visits.Host'] }] } },
  ]);
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'app');
  const cm = await units.commit(r, git(r, 'rev-parse', 'HEAD'));
  assert.ok(cm, 'the model reads');
  const f = await appFactsOf(cm!, (qn) => qn.endsWith('ACT_Visit_Save'));
  assert.deepEqual([...f.pages], [['Visits.Visit_New', ['Visits.Host']]]);
  assert.deepEqual(f.flows.get('Visits.ACT_Visit_Save'), ['Visits.Host']);
  assert.deepEqual(f.flows.get('Visits.ACT_Other'), [], 'a flow no step names is known but its roles aren’t read');
  assert.deepEqual([...f.userRoles], [['Host', ['Visits.Host']]]);
});

// ---- Derived from the app (no process map) ----

const DERIVE_APP = (): AppFacts => ({
  pages: new Map([
    ['Visits.Home', ['Visits.Host', 'Visits.Desk']],
    ['Visits.Desk_Home', ['Visits.Desk']],
    ['Visits.Visit_Overview', ['Visits.Host']],
    ['Visits.Visit_Edit', ['Visits.Host']],
    ['Visits.Visit_Done', ['Visits.Host']],
    ['Visits.Badge_Print', ['Visits.Desk']],
    ['Mailer.Mail_Log', ['Mailer.User']],
  ]),
  flows: new Map([
    ['Visits.DS_Visits', []],
    ['Visits.ACT_Visit_Save', []],
    ['Visits.SUB_Visit_Finish', []],
    ['Visits.ACT_Badge', []],
    ['Mailer.ACT_Open_Log', []],
  ]),
  userRoles: new Map([
    ['Host', ['Visits.Host']],
    ['Reception', ['Visits.Desk']],
  ]),
  addons: new Set(['Mailer']),
});
const REFS: Record<string, string[]> = {
  'Visits.Home': ['Visits.Visit_Overview'],
  // The overview: a data source (leads nowhere), a page it opens straight, a Marketplace flow.
  'Visits.Visit_Overview': ['Visits.DS_Visits', 'Visits.Visit_Edit', 'Mailer.ACT_Open_Log'],
  // Save leads to the done page through a sub-microflow.
  'Visits.Visit_Edit': ['Visits.ACT_Visit_Save', 'Visits.Visit_Overview'],
  'Visits.ACT_Visit_Save': ['Visits.SUB_Visit_Finish'],
  'Visits.SUB_Visit_Finish': ['Visits.Visit_Done'],
  'Visits.Desk_Home': ['Visits.ACT_Badge'],
  'Visits.ACT_Badge': ['Visits.Badge_Print'],
  'Mailer.ACT_Open_Log': ['Mailer.Mail_Log'],
};
const deriveInput = (over: Partial<DeriveInput> = {}): DeriveInput => ({
  menus: [
    { caption: 'Visits', targets: ['Visits.Visit_Overview'], children: [] },
    { caption: 'Desk', targets: [], children: [{ caption: 'Badges', targets: ['Visits.Desk_Home'], children: [] }] },
    { caption: 'Visits again', targets: ['Visits.Visit_Overview'], children: [] },
    { caption: 'Nothing', targets: [], children: [] },
  ],
  homes: [{ target: 'Visits.Home' }, { role: 'Reception', target: 'Visits.Desk_Home' }],
  titleOf: async (qn) => (qn === 'Visits.Visit_Edit' ? 'Edit visit' : undefined),
  app: DERIVE_APP(),
  refs: async (qn) => REFS[qn] ?? [],
  ...over,
});

test('derived: one process per menu item and the home pages, screens first, a flow only where it opens the next screen', async () => {
  const d = await deriveProcesses(deriveInput());
  assert.deepEqual(d.lanes.map((l) => l.id), ['screens', 'logic']);
  assert.deepEqual(d.processes.map((p) => p.title), ['Home', 'Visits', 'Desk'], 'a repeat and an empty item are left out; a parent with no action takes its children');
  const visits = d.processes[1];
  const by = Object.fromEntries(visits.steps.map((s) => [s.page ?? s.actions[0], s]));
  assert.deepEqual(Object.keys(by).sort(), ['Visits.ACT_Visit_Save', 'Visits.Visit_Done', 'Visits.Visit_Edit', 'Visits.Visit_Overview']);
  assert.equal(by['Visits.Visit_Edit'].title, 'Edit visit', 'the page title');
  assert.equal(by['Visits.Visit_Overview'].title, 'Visit_Overview', 'else its name');
  assert.deepEqual(by['Visits.Visit_Overview'].actions, ['Visits.DS_Visits'], 'the flows a screen calls, Marketplace ones left out');
  assert.deepEqual(by['Visits.Visit_Overview'].next.map((n) => n.to), [by['Visits.Visit_Edit'].id], 'opens the edit page straight');
  assert.deepEqual(by['Visits.Visit_Edit'].next.map((n) => n.to), [by['Visits.ACT_Visit_Save'].id, by['Visits.Visit_Overview'].id], 'save, and back to the overview');
  assert.deepEqual(by['Visits.ACT_Visit_Save'].next.map((n) => n.to), [by['Visits.Visit_Done'].id], 'through its sub-microflow');
  assert.equal(by['Visits.ACT_Visit_Save'].kind, 'system');
  assert.equal(by['Visits.ACT_Visit_Save'].lane, 'logic');
  assert.deepEqual(visits.roles, ['Host']);
  assert.deepEqual(d.processes[0].roles, ['Host', 'Reception'], 'home: the default and a role’s own');
  assert.deepEqual(d.processes[2].roles, ['Reception']);
  assert.ok(new Set(d.processes.flatMap((p) => p.steps.map((s) => s.id))).size === d.processes.reduce((a, p) => a + p.steps.length, 0), 'step ids unique');
  // Rows lay it out downwards.
  const rows = rowsOf(visits);
  assert.ok(rows.get(by['Visits.Visit_Done'].id)! > rows.get(by['Visits.Visit_Edit'].id)!);
  // The role filter and the role chips use the processes' roles.
  const v = { processes: d.processes, roles: [{ role: 'Host', unplaced: [] }, { role: 'Reception', unplaced: [] }, { role: 'Auditor', unplaced: [] }] };
  assert.deepEqual(processesOfLane(v, 'Reception').map((p) => p.title), ['Home', 'Desk']);
  assert.deepEqual(derivedRoles(v), ['Host', 'Reception'], 'a role in no process gets no chip');
});

test('derived: a busy screen draws a few and says how many more', async () => {
  const many = Array.from({ length: 10 }, (_, i) => `Visits.Page_${i}`);
  const app = DERIVE_APP();
  for (const p of many) app.pages.set(p, ['Visits.Host']);
  const d = await deriveProcesses(deriveInput({ app, menus: [{ caption: 'Busy', targets: ['Visits.Home'], children: [] }], homes: [], refs: async (qn) => (qn === 'Visits.Home' ? many : []) }));
  const root = d.processes[0].steps[0];
  assert.equal(root.next.length, 6);
  assert.equal(root.does, 'Also leads to 4 more screens not drawn here');
});

test('the navigation read from units: home pages, a role’s own, menu items and their pages, what a page refers to, its title', { skip: SKIP }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ao-nav-'));
  const units = new ModelUnits(path.join(dir, '.cache'));
  t.after(() => {
    units.close();
    removeDir(dir);
  });
  const r = path.join(dir, 'repo');
  mkdirSync(r);
  git(r, 'init', '-q', '-b', 'main');
  const text = (s: string) => ({ $Type: 'Texts$Text', Items: [3, { $Type: 'Texts$Translation', LanguageCode: 'en_US', Text: s }] });
  const formAction = (page: string) => ({ $Type: 'Forms$FormAction', FormSettings: { $Type: 'Forms$FormSettings', Form: page } });
  await project(r, [
    { n: 1, container: 1, hash: 'p', doc: { $Type: 'Projects$Project' } },
    { n: 2, container: 1, hash: 'm', doc: { $Type: 'Projects$ModuleImpl', Name: 'Visits' } },
    { n: 3, container: 2, hash: 'pg1', doc: { $Type: 'Forms$Page', Name: 'Visit_Overview', Title: text('Visits'), AllowedModuleRoles: [1, 'Visits.Host'], Widgets: [3, { $Type: 'Forms$ActionButton', Action: { $Type: 'Forms$MicroflowAction', MicroflowSettings: { Microflow: 'Visits.ACT_Visit_New' } } }] } },
    { n: 4, container: 2, hash: 'pg2', doc: { $Type: 'Forms$Page', Name: 'Visit_Edit', AllowedModuleRoles: [1, 'Visits.Host'] } },
    { n: 5, container: 2, hash: 'mf', doc: { $Type: 'Microflows$Microflow', Name: 'ACT_Visit_New', ObjectCollection: { Objects: [3, { $Type: 'Microflows$ActionActivity', Action: { $Type: 'Microflows$ShowPageAction', PageSettings: { Form: 'Visits.Visit_Edit' } } }] } } },
    {
      n: 6,
      container: 1,
      hash: 'nav',
      doc: {
        $Type: 'Navigation$NavigationDocument',
        Profiles: [
          2,
          {
            $Type: 'Navigation$NavigationProfile',
            HomePage: { $Type: 'Navigation$HomePage', Page: 'Visits.Visit_Overview', Microflow: '' },
            HomeItems: [2, { $Type: 'Navigation$RoleBasedHomePage', Page: 'Visits.Visit_Edit', Microflow: '', UserRole: 'Host' }],
            Menu: { $Type: 'Menus$MenuItemCollection', Items: [3, { $Type: 'Menus$MenuItem', Caption: text('Visits'), Action: formAction('Visits.Visit_Overview'), Items: [3, { $Type: 'Menus$MenuItem', Caption: text('New'), Action: formAction('Visits.Visit_Edit'), Items: [3] }] }] },
          },
        ],
      },
    },
    { n: 7, container: 1, hash: 'sec', doc: { $Type: 'Security$ProjectSecurity', UserRoles: [3, { $Type: 'Security$UserRole', Name: 'Host', ModuleRoles: [1, 'Visits.Host'] }] } },
  ]);
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'app');
  const cm = (await units.commit(r, git(r, 'rev-parse', 'HEAD')))!;
  const app = await appFactsOf(cm, () => false);
  const nav = await navigationOf(cm, app);
  assert.deepEqual(nav.homes, [{ target: 'Visits.Visit_Overview' }, { target: 'Visits.Visit_Edit', role: 'Host' }]);
  assert.deepEqual(nav.menus, [{ caption: 'Visits', targets: ['Visits.Visit_Overview'], children: [{ caption: 'New', targets: ['Visits.Visit_Edit'], children: [] }] }]);
  assert.deepEqual(await nav.refs('Visits.Visit_Overview'), ['Visits.ACT_Visit_New']);
  assert.deepEqual(await nav.refs('Visits.ACT_Visit_New'), ['Visits.Visit_Edit']);
  assert.equal(await nav.titleOf('Visits.Visit_Overview'), 'Visits');
  const d = await deriveProcesses({ ...nav, app });
  assert.deepEqual(d.processes.map((p) => [p.title, p.steps.map((s) => s.page ?? s.actions[0])]), [
    ['Home', ['Visits.Visit_Overview', 'Visits.Visit_Edit', 'Visits.ACT_Visit_New']],
    ['Visits', ['Visits.Visit_Overview', 'Visits.ACT_Visit_New', 'Visits.Visit_Edit']],
  ]);
});
