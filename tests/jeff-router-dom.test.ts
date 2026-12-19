// Jeff's Router card on the Analysis tab (src/client/ui/jeff.ts, jeff-model.ts), in headless Chromium with every
// client stylesheet and a fake office: the pill names his real judgement model ("Sonnet · high", no longer
// "on Haiku"), the line says which model gives the first look and the second and what he cost, and an admin's
// model picker saves at once (only his model is sent) and the pill follows; a member sees no picker; phone width
// has no horizontal scroll. JEFF_ROUTER_SHOTS=<folder> saves screenshots. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { findChrome } from '../scripts/perf/pages.mjs';
import type { JudgeSummary } from '../src/shared/judge.js';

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

const day = () => new Date().toISOString().slice(0, 10);
const summary = (admin: boolean): JudgeSummary => ({
  floor: 'demo',
  status: { state: 'haiku', detail: 'No Jev key (~/.agent-office-jev-key): on Claude Haiku', judging: true, model: 'sonnet', effort: 'high' },
  kinds: (['waiting', 'triage', 'priority'] as const).map((kind) => ({ kind, mode: kind === 'priority' ? 'on' : 'on', total: 4, compared: 4, agreed: 3, byJev: 0, byHaiku: 4, acted: 1, avgMs: 6400, days: [{ day: day(), n: 4, compared: 4, agreed: 3 }] })),
  rows: [{ at: Date.now() - 60_000, kind: 'waiting', subject: 'Dana (w1)', by: 'haiku', model: 'claude-haiku', ms: 6400, jeff: 'waiting', detail: 'noul 0.95', rule: 'not waiting', agree: false, acted: false, held: 'duplicate', cost: 0.021, second: { model: 'claude-sonnet-4', ask: 'answered', same: 'e1', team: false, answerer: 'pm', priority: 'normal', confidence: 0.95, ms: 5000, call: 'hold' } }],
  cost: { today: 0.08, days14: 0.42, secondToday: 3 },
  admin,
});

test('the Router card is drawn from its own modules, nothing of it in lite.ts', () => {
  assert.match(read('src/client/ui/jeff.ts'), /routerLine\(/);
  assert.match(read('src/client/ui/roster/settings.ts'), /jeffModelSelects\(/);
  assert.doesNotMatch(read('src/client/lite.ts'), /jeff-model|routerLine/);
});

const chrome = findChrome();
test('in a browser: the real model on the pill, first and second look and cost, the admin’s picker saving, members, phone width', { skip: chrome ? false : 'no Chromium here' }, async () => {
  const out = await build({
    stdin: {
      contents: `import { jeffSection } from './jeff';
        window.T = { show() { document.getElementById('host').replaceChildren(jeffSection('demo')); } };`,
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
  const shots = process.env.JEFF_ROUTER_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: chrome! });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    const posted: Record<string, unknown>[] = [];
    let admin = true;
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('http://office.test/**', async (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-theme="portal-light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="lite"><main class="lite-main" style="padding:16px"><div id="host"></div></main><div id="modal-root"></div><div id="toasts"></div></body></html>` });
      if (u.pathname === '/api/judge') return r.fulfill({ contentType: 'application/json', body: JSON.stringify(summary(admin)) });
      if (u.pathname === '/api/roster/action') {
        posted.push(JSON.parse(r.request().postData() ?? '{}'));
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ floor: 'demo' }) });
      }
      return r.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://office.test/');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    await page.evaluate('T.show()');
    await page.waitForSelector('#jeff .jf-model');

    assert.equal((await page.textContent('#jeff .jf-pill'))?.trim(), 'Sonnet · high');
    assert.match((await page.getAttribute('#jeff .jf-pill', 'title')) ?? '', /Second look: Sonnet · high\. First look: Claude Haiku/);
    assert.match((await page.textContent('#jeff .jf-sub')) ?? '', /^Jeff \(Sonnet\)/);
    const line = (await page.textContent('#jeff .jf-model')) ?? '';
    assert.match(line, /First look: Claude Haiku · second look: Sonnet · high/);
    assert.match(line, /\$0\.08 today · \$0\.42 in 14 days · 3 second looks today/);
    assert.doesNotMatch((await page.textContent('#jeff')) ?? '', /on Haiku/i);
    assert.match((await page.textContent('#jeff .jf-table')) ?? '', /held: raised already/);
    if (shots) await page.screenshot({ path: path.join(shots, 'router-card.png'), fullPage: true });

    // An admin picks Opus: only his model is sent, and the pill follows.
    await page.selectOption('#jeff .jf-model select', 'opus');
    await page.waitForFunction(() => document.querySelector('#jeff .jf-pill')?.textContent === 'Opus · high');
    assert.equal(posted.length, 1);
    assert.equal(posted[0].action, 'settings');
    assert.deepEqual(posted[0].settings, { jeff: { model: 'opus' } });
    assert.match((await page.textContent('#jeff .jf-sub')) ?? '', /^Jeff \(Opus\)/);

    // A member sees the line, no picker.
    admin = false;
    await page.evaluate('T.show()');
    await page.waitForSelector('#jeff .jf-model');
    assert.equal(await page.$('#jeff .jf-model select'), null);

    // Phone width: no horizontal scroll.
    await page.setViewportSize({ width: 375, height: 800 });
    await page.evaluate('T.show()');
    await page.waitForSelector('#jeff .jf-model');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(wide <= 1, `no horizontal scroll at phone width (${wide}px)`);
    if (shots) await page.screenshot({ path: path.join(shots, 'router-card-phone.png'), fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
