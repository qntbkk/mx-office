// The Design gallery's Wireframes section (src/client/ui/design/wireframes.ts) in headless Chromium with every client
// stylesheet: the first part of the gallery; totals, each wireframe beside its built page (a sandboxed frame of the
// Documents file), grouped by module, Differs with why, Not built, links to the Model tab and to the process step,
// the role and state filters, the pages with no wireframe, "not checked" when the app can't be read, the empty state,
// and phone width without a horizontal scroll. WIREFRAMES_SHOTS=<folder> saves screenshots. A neutral example app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { findChrome } from '../scripts/perf/pages.mjs';
import type { WireframesView } from '../src/shared/processes.js';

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

const VIEW: WireframesView = {
  commit: 'abcdef1234567890abcdef1234567890abcdef12',
  where: 'main',
  dir: 'design/wireframes',
  cards: [
    { path: 'design/wireframes/visit-new.html', key: 'Visits.Visit_New', page: 'Visits.Visit_New', module: 'Visits', state: 'matches', notes: [], roles: ['Host'], steps: [{ process: 'register', processTitle: 'Register a visit', step: 'r1', title: 'New visit' }] },
    { path: 'design/wireframes/desk-checkin.html', key: 'desk-checkin', page: 'Visits.Desk_CheckIn', module: 'Visits', state: 'differs', notes: ['Reception can’t open it, but shows it in Register a visit (Check in)'], roles: ['Admin'], steps: [{ process: 'register', processTitle: 'Register a visit', step: 'r4', title: 'Check in' }] },
    { path: 'design/wireframes/report.html', key: 'Reports.Visit_Report', page: 'Reports.Visit_Report', module: 'Reports', state: 'matches', notes: [], roles: ['Host', 'Reception'], steps: [] },
    { path: 'design/wireframes/badge.html', key: 'badge', module: '', state: 'not-built', notes: [], roles: [], steps: [] },
  ],
  noWireframe: ['Visits.Desk_Home', 'Visits.Host_Settings'],
  roles: ['Host', 'Reception', 'Admin'],
  built: { ok: true },
  problems: [],
};

test('the Wireframes part is the gallery’s first, from its own module', () => {
  const page = read('src/client/ui/design/page.ts');
  assert.match(page, /wireframesSection\(/);
  assert.match(page, /let part: 'wireframes' \| 'system' = 'wireframes'/);
  assert.match(read('src/server/http/routes/index.ts'), /processesRoutes\.wireframes/);
});

const chrome = findChrome();
test('in a browser: totals, cards beside their pages, differs and not built, links, filters, no wireframe, unchecked, empty, phone', { skip: chrome ? false : 'no Chromium here' }, async () => {
  const out = await build({
    stdin: {
      contents: `import { wireframesSection } from './wireframes';
        const ui = { role: '', state: 'all', all: false };
        const host = document.getElementById('host');
        window.T = { set(v) { window.T.v = v; window.T.draw(); }, draw() { host.replaceChildren(wireframesSection('demo', window.T.v, ui, window.T.draw)); }, ui };`,
      resolveDir: path.join(root, 'src/client/ui/design'),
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
  const shots = process.env.WIREFRAMES_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: chrome! });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('http://office.test/**', async (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-theme="portal-light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="lite"><main class="lite-main board"><div id="design-view"><div class="dg-page" id="host"></div></div></main><div id="modal-root"></div></body></html>` });
      if (u.pathname === '/api/deliverables/file') return r.fulfill({ contentType: 'text/html', body: `<html><body style="margin:0;font:40px sans-serif"><header style="background:#036;color:#fff;padding:30px">Visitor Registration</header><h1 style="padding:30px">${u.searchParams.get('path')}</h1></body></html>` });
      return r.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://office.test/?tab=design');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    const T = <R>(js: string) => page.evaluate(js) as Promise<R>;
    await T(`T.set(${JSON.stringify(VIEW)})`);
    const text = await T<string>(`document.querySelector('.dgw').innerText`);
    assert.match(text, /4 wireframes\s+2 match\s+1 differs\s+1 not built\s+· 2 pages with no wireframe/);
    assert.match(text, /from design\/wireframes on main @ abcdef1, checked against the app’s model at the same commit/);
    assert.deepEqual(await T<string[]>(`[...document.querySelectorAll('.dgw-mod')].map((x) => x.textContent)`), ['Reports 1', 'Visits 2', 'No module (not in the app) 1']);
    assert.equal(await T<number>(`document.querySelectorAll('.dgw-card iframe[sandbox=""]').length`), 4);
    const differs = await T<string>(`document.querySelector('.dgw-card[data-state="differs"]').innerText`);
    assert.match(differs, /desk-checkin\s+Differs\s+Built page\s+Visits\.Desk_CheckIn\s+Who opens it\s+Admin/);
    assert.match(differs, /Reception can’t open it, but shows it in Register a visit \(Check in\)/);
    assert.match(await T<string>(`document.querySelector('.dgw-card[data-state="differs"] .dgw-steps a').getAttribute('href')`), /tab=processes&proc=register&step=r4/);
    assert.match(await T<string>(`document.querySelector('.dgw-card[data-state="differs"] .dgw-kv a').getAttribute('href')`), /tab=model&doc=Visits\.Desk_CheckIn&type=page/);
    assert.match(await T<string>(`document.querySelector('.dgw-card[data-state="not-built"]').innerText`), /badge\s+Not built\s+Built page\s+No page of this name in the app/);
    if (shots) (await page.waitForTimeout(600), await page.screenshot({ path: path.join(shots, 'design-wireframes.png'), fullPage: true }));
    // Filters: a role, then a state.
    await page.selectOption('.dgw-filters select', 'Reception');
    assert.deepEqual(await T<string[]>(`[...document.querySelectorAll('.dgw-card')].map((x) => x.dataset.path)`), ['design/wireframes/report.html']);
    await page.selectOption('.dgw-filters select', '');
    await page.click('.dgw-seg button >> text=Not built');
    assert.deepEqual(await T<string[]>(`[...document.querySelectorAll('.dgw-card')].map((x) => x.dataset.state)`), ['not-built']);
    await page.click('.dgw-seg button >> text=All');
    // The pages with no wireframe, each a link to the Model tab.
    await page.click('.dgw-none summary');
    assert.deepEqual(await T<string[]>(`[...document.querySelectorAll('.dgw-none li a')].map((a) => a.textContent)`), ['Visits.Desk_Home', 'Visits.Host_Settings']);
    // Phone width.
    await page.setViewportSize({ width: 390, height: 800 });
    assert.ok(await T<boolean>(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'no horizontal scroll at phone width');
    await page.setViewportSize({ width: 1280, height: 900 });
    // The app can't be read: every wireframe, unchecked, no state filter.
    await T(`T.set(${JSON.stringify({ ...VIEW, built: { ok: false, why: 'The app’s model couldn’t be read at this commit' }, cards: VIEW.cards.map((c) => ({ ...c, state: 'unchecked', page: undefined })), roles: [], noWireframe: [] })})`);
    assert.match(await T<string>(`document.querySelector('.dgw').innerText`), /Not checked against the app: The app’s model couldn’t be read at this commit\./);
    assert.equal(await T<number>(`document.querySelectorAll('.dgw-badge').length`), 0);
    // No wireframes at all.
    await T(`T.set(${JSON.stringify({ ...VIEW, dir: undefined, cards: [], noWireframe: [] })})`);
    assert.match(await T<string>(`document.querySelector('.dgw').innerText`), /This project has no wireframes yet/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
