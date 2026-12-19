// The Team tab's clarity (src/client/ui/roster/org.ts, subagents.ts, off-team.ts) and the hire-from-your-agents
// picker (src/client/ui/profiles/hire.ts), in headless Chromium with every client stylesheet and a fake office:
// "This project's team" with its count; each Lead's subagents folded, the team's own (named) apart from the
// ad-hoc helpers (labelled ad-hoc, no person's name); the workers agents hired in "Not on the team"; the picker
// showing this project's agents first and the other projects' only behind "Show agents from other projects",
// each with its project's badge, the Move confirmation as before; ✕ and Esc giving focus back to the opener;
// phone width without a horizontal scroll. TEAM_SHOTS=<folder> saves screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { findChrome } from '../scripts/perf/pages.mjs';
import { ofThisProject, pickerRows, projectBadge } from '../src/client/ui/profiles/words.js';

const root = path.join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
function sheets(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(path.join(root, dir)).sort()) {
    const p = path.join(dir, e);
    if (statSync(path.join(root, p)).isDirectory()) out.push(...sheets(p));
    else if (p.endsWith('.css')) out.push(p);
  }
  return out;
}

const member = (role: string, name: string, title: string, team: string, more: object = {}) => ({ role, name, title, team, icon: '🧑', model: 'opus', status: 'not-hired', covers: [team], ...more });
const score = { runs: 2, reviewed: 0, accepted: 0, reworks: 0 };
const sub = (lead: string, name: string, firstName: string, defined: boolean) => ({ lead, name, firstName, defined, model: 'sonnet', state: 'active', warnings: 0, score });
const VIEW = {
  floor: 'demo',
  admin: true,
  settings: { autonomy: 4, idleMinutes: 0 },
  shape: 'enterprise',
  members: [
    member('pm', 'Ada', 'Project Coordinator', 'management', { status: 'idle', workerId: 'w-ada' }),
    member('chief-analyst', 'Grace', 'Chief Analyst', 'analysis', { status: 'working', workerId: 'w-grace' }),
    member('lead-designer', 'Joan', 'Lead Designer', 'design', { status: 'benched' }),
    member('lead-developer', 'Alan', 'Lead Developer', 'development'),
    member('lead-tester', 'Edsger', 'Lead Tester', 'testing'),
  ],
  standups: [],
  proposals: [],
  approvals: [{ id: 'h-hire-2', kind: 'hire', title: 'Ada asks to hire a helper on sonnet', detail: '', hireId: 'hire-2' }],
  escalations: [],
  spentToday: 0,
  activitySinceStandup: false,
  skills: {},
  subagents: [sub('chief-analyst', 'business-analyst', 'Nia', true), sub('chief-analyst', 'data-analyst', 'Otis', true), sub('chief-analyst', 'general-purpose', 'Mae', false), sub('lead-developer', 'developer', 'Iris', true)],
  subagentActions: [],
  subagentRuns: [],
  subagentNames: {},
  offTeam: [
    { workerId: 'w-helper', name: 'Pixel', by: 'Ada', byWorkerId: 'w-ada', at: Date.now() - 600_000, approvedBy: 'Sam' },
    { workerId: 'w-desk', name: 'Nova', by: 'Sam', at: Date.now() - 900_000, byPerson: true },
  ],
};

const where = (kind: string, floor?: string, project?: string) => (kind === 'free' ? { kind } : { kind, floor, role: 'lead-developer', project });
const assignment = (floor: string, project: string) => ({ floor, project, role: 'lead-developer', start: 1, end: 2, reason: 'hired', workers: [] });
const profile = (id: string, label: string, roles: string[], w: object, assignments: object[] = []) => ({ id, label, displayName: label, roles, where: w, assignments, projects: assignments.length, createdAt: 0, createdBy: 'hire' });
const PROFILES = [
  profile('prf_here', 'Bo', ['lead-developer'], where('free'), [assignment('demo', 'Welcome desk')]),
  profile('prf_new', 'Cy', [], where('free')),
  profile('prf_away', 'Di', ['lead-developer'], where('working', 'other', 'Travel approval'), [assignment('other', 'Travel approval')]),
  profile('prf_gone', 'Ed', ['lead-tester'], where('free'), [assignment('other', 'Travel approval'), assignment('third', 'Parts catalogue')]),
];

test('the picker keeps to this project unless asked: other projects behind the switch, with their project', () => {
  const p = PROFILES as never[];
  assert.deepEqual(p.map((x) => ofThisProject(x, 'demo')), [true, true, false, false], 'held a seat here, or never on a project');
  assert.equal(projectBadge(p[2]), 'Travel approval', 'where it is now');
  assert.equal(projectBadge(p[3]), 'Parts catalogue', 'else where it last was');
  const mine = pickerRows(p, 'demo', 'lead-developer', false);
  assert.deepEqual(mine.rows.map((x: { label: string }) => x.label), ['Bo', 'Cy']);
  assert.equal(mine.hidden, 2);
  const all = pickerRows(p, 'demo', 'lead-developer', true);
  assert.deepEqual(all.rows.map((x: { label: string }) => x.label), ['Bo', 'Cy', 'Di', 'Ed'], "this project's first, then the others");
  assert.equal(all.hidden, 0);
});

test('the strip is its own module, joined to the org chart with a line, nothing of it in lite.ts', () => {
  assert.match(read('src/client/ui/roster/org.ts'), /offTeamStrip\(v, deps\)/);
  assert.doesNotMatch(read('src/client/lite.ts'), /off-team|offTeamStrip/);
});

const chrome = findChrome();
test('in a browser: the team heading, folded subagents, ad-hoc helpers, Not on the team, the scoped picker, ✕/Esc focus, phone width', { skip: chrome ? false : 'no Chromium here' }, async () => {
  const out = await build({
    stdin: {
      contents: `import { orgChart } from './roster/org';
        import { hireFromAgents } from './profiles/hire';
        window.T = {
          show(v) { const host = document.getElementById('host'); host.replaceChildren(orgChart(v, { openWorker: (id) => (window.opened = id), redraw: () => undefined, openApprovals: () => (window.approvals = true) })); },
          pick() { const b = document.getElementById('opener'); hireFromAgents(b, 'demo', 'lead-developer', () => (window.hired = true)); },
        };`,
      resolveDir: path.join(root, 'src/client/ui'),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const css = sheets('src/client')
    .filter((f) => !/login\.css$|[\\/]mobile[\\/]|[\\/]first-run[\\/]/.test(f))
    .map((f) => read(f).replace(/@import[^;]+;/g, ''))
    .join('\n');
  const shots = process.env.TEAM_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: chrome! });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    const posted: Record<string, unknown>[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('http://office.test/**', async (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-theme="portal-light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="lite"><main class="lite-main" style="padding:16px"><button id="opener" class="btn">👥 From your agents</button><div id="host"></div></main><div id="modal-root"></div><div id="toasts"></div></body></html>` });
      if (u.pathname === '/api/profiles') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ profiles: PROFILES, admin: true }) });
      if (u.pathname === '/api/profiles/action') {
        const b = JSON.parse(r.request().postData() ?? '{}');
        posted.push(b);
        if (b.profile === 'prf_away' && !b.move) return r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'needs a move', needsMove: { profile: 'prf_away', name: 'Di', from: { floor: 'other', role: 'lead-developer', project: 'Travel approval', status: 'active' }, to: { floor: 'demo', role: 'lead-developer', project: 'Welcome desk' } } }) });
        return r.fulfill({ contentType: 'application/json', body: '{}' });
      }
      return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    });
    await page.goto('http://office.test/');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    const T = <R>(js: string) => page.evaluate(js) as Promise<R>;

    // The team, with its count, and how many are hired.
    await T(`T.show(${JSON.stringify(VIEW)})`);
    assert.match(await T<string>(`document.querySelector('.ro-team-h h3').innerText`), /This project’s team\s*5/);
    // A benched member holds its seat: hired, asleep.
    assert.match(await T<string>(`document.querySelector('.ro-team-h').innerText`), /3 of 5 hired \(2 at work, the rest benched\)/);

    // Subagents folded under the Lead: team ones by name, ad-hoc ones by type, tagged, no person's name.
    const card = `document.querySelector('[data-role="chief-analyst"] .sa-fold')`;
    assert.equal(await T<boolean>(`${card}.open`), false, 'folded at first');
    assert.match(await T<string>(`${card}.querySelector('summary').textContent`), /Subagents · 2 team · 1 ad-hoc/);
    await page.click('[data-role="chief-analyst"] .sa-fold summary');
    const team = await T<string>(`${card}.querySelector('[data-group="team"]').innerText`);
    assert.match(team, /Team subagents/);
    assert.match(team, /Nia/);
    assert.match(team, /Otis/);
    const adhoc = await T<string>(`${card}.querySelector('[data-group="adhoc"]').innerText`);
    assert.match(adhoc, /Ad-hoc helpers/);
    assert.match(adhoc, /general-purpose/);
    assert.match(adhoc, /ad-hoc/i);
    assert.doesNotMatch(adhoc, /Mae/, 'an ad-hoc helper has no person’s name');
    assert.match(await T<string>(`[...${card}.querySelectorAll('[data-group="adhoc"] button')].map((b) => b.title).join(' ')`), /general-purpose/);
    assert.doesNotMatch(await T<string>(`[...${card}.querySelectorAll('[data-group="adhoc"] button')].map((b) => b.title).join(' ')`), /Mae/);
    assert.doesNotMatch(await T<string>(`[...${card}.querySelectorAll('[data-group="adhoc"] button')].map((b) => b.textContent).join(' ')`), /Rename/, 'an ad-hoc helper goes by its type: no Rename');
    assert.match(await T<string>(`[...${card}.querySelectorAll('[data-group="team"] button')].map((b) => b.textContent).join(' ')`), /Rename/);
    assert.match(await T<string>(`document.querySelector('[data-role="lead-developer"] .sa-fold summary').textContent`), /Subagents · 1 team$/);

    // Not on the team: the helper an agent hired, who hired and approved it, its terminal; the waiting hire.
    const strip = await T<string>(`document.querySelector('.ro-offteam').innerText`);
    assert.match(strip, /Not on the team\s*2/);
    assert.match(strip, /Pixel/);
    assert.match(strip, /off-team · hired by Ada/i);
    // Anyone else at a desk who isn't on the team too: a person's hire, said so.
    assert.match(strip, /Nova/);
    assert.match(strip, /not on the team · hired by Sam/i);
    assert.match(strip, /approved by Sam/);
    assert.match(strip, /1 helper hire waits/);
    assert.doesNotMatch(await T<string>(`document.querySelector('.ro-org > .ro-top').innerText + document.querySelector('.ro-leads').innerText`), /Pixel/, 'not among the team');
    await page.click('.ro-offteam-row[data-worker="w-helper"] button');
    assert.equal(await T<string>('window.opened'), 'w-helper');
    await page.click('.ro-offteam-wait button');
    assert.equal(await T<boolean>('window.approvals'), true);
    if (shots) await (await page.$('.ro-org'))!.screenshot({ path: path.join(shots, 'team.png') });

    // None hired by an agent, none waiting: no strip.
    await T(`T.show(${JSON.stringify({ ...VIEW, offTeam: [], approvals: [] })})`);
    assert.equal(await T<number>(`document.querySelectorAll('.ro-offteam').length`), 0);

    // The picker: this project's agents; the others behind the switch, with their project's badge.
    await page.focus('#opener');
    await T('T.pick()');
    await page.waitForSelector('.pr-row');
    assert.deepEqual(await T<string[]>(`[...document.querySelectorAll('.pr-row b')].map((b) => b.textContent)`), ['Bo', 'Cy']);
    assert.match(await T<string>(`document.querySelector('.pr-scope').innerText`), /Show agents from other projects \(2\)/);
    assert.match(await T<string>(`document.querySelector('.pr-scope-h').innerText`), /This project’s agents/);
    assert.equal(await T<number>(`document.querySelectorAll('.pr-proj').length`), 0);
    await page.click('.pr-scope input');
    assert.deepEqual(await T<string[]>(`[...document.querySelectorAll('.pr-row b')].map((b) => b.textContent)`), ['Bo', 'Cy', 'Di', 'Ed']);
    assert.deepEqual(await T<string[]>(`[...document.querySelectorAll('.pr-proj')].map((b) => b.textContent)`), ['📁 Travel approval', '📁 Parts catalogue']);
    if (shots) await (await page.$('.pr-dialog'))!.screenshot({ path: path.join(shots, 'picker.png') });
    // A pick hidden again by the switch is no longer picked.
    await page.click('.pr-row[data-project="Travel approval"]');
    assert.match(await T<string>(`document.querySelector('.pr-dialog footer .btn.primary').textContent`), /Hire Di/);
    await page.click('.pr-scope input');
    assert.equal(await T<boolean>(`document.querySelector('.pr-dialog footer .btn.primary').disabled`), true);
    // Esc closes it and gives focus back to its opener; so does ✕.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pr-dialog', { state: 'detached' });
    assert.equal(await T<string>(`document.activeElement?.id`), 'opener', 'focus back after Esc');
    await T('T.pick()');
    await page.waitForSelector('.pr-row');
    assert.ok(await T<boolean>(`!!document.querySelector('.pr-dialog header .close')`), 'a ✕ top right');
    await page.click('.pr-dialog .close');
    await page.waitForSelector('.pr-dialog', { state: 'detached' });
    assert.equal(await T<string>(`document.activeElement?.id`), 'opener', 'focus back after ✕');

    // Another project's agent still needs the Move confirmed, in the same window.
    await T('T.pick()');
    await page.waitForSelector('.pr-row');
    await page.click('.pr-scope input');
    await page.click('.pr-row[data-project="Travel approval"]');
    await page.click('.pr-dialog footer .btn.primary');
    await page.waitForSelector('.pr-move');
    assert.match(await T<string>(`document.querySelector('.pr-dialog header h2').textContent`), /Move Di here\?/);
    assert.deepEqual(posted.at(-1), { action: 'hire', profile: 'prf_away', floor: 'demo', role: 'lead-developer' });
    await page.click('.pr-dialog footer .btn.primary');
    await page.waitForFunction('window.hired === true');
    assert.deepEqual(posted.at(-1), { action: 'hire', profile: 'prf_away', floor: 'demo', role: 'lead-developer', move: true });

    // Phone width: no horizontal scroll, the team or the picker.
    await page.setViewportSize({ width: 390, height: 800 });
    await T(`T.show(${JSON.stringify(VIEW)})`);
    await page.click('[data-role="chief-analyst"] .sa-fold summary');
    assert.ok(await T<boolean>(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'no horizontal scroll at phone width (team)');
    if (shots) await page.screenshot({ path: path.join(shots, 'team-phone.png'), fullPage: true });
    await T('T.pick()');
    await page.waitForSelector('.pr-row');
    await page.click('.pr-scope input');
    assert.ok(await T<boolean>(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'no horizontal scroll at phone width (picker)');
    if (shots) await (await page.$('.pr-dialog'))!.screenshot({ path: path.join(shots, 'picker-phone.png') });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
