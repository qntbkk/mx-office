// A helper hire an agent asked for, under ✅ Approvals (src/client/ui/roster/hire-card.ts), in headless Chromium
// with every client stylesheet and a fake office: who asks and why, the model, the estimated cost by the hour and
// the day, the desk, the task folded away; Approve posting approve; Reject asking why in a window with ✕ top right
// that gives focus back to Reject on Esc and ✕, then posting the reason; the "helper hires" line letting agents
// hire without asking; members see no buttons; phone width without a horizontal scroll. HIRE_SHOTS=<folder>
// saves screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { findChrome } from '../scripts/perf/pages.mjs';
import type { RosterView } from '../src/shared/roster/types.js';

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

const HIRE = {
  id: 'h-hire-1a2b3c4d',
  kind: 'hire',
  title: 'Barbara asks to hire a helper on opus',
  detail: 'Barbara (Project Coordinator) · desk-1 — The kickoff needs a Lead',
  hireId: 'hire-1a2b3c4d',
  at: Date.now() - 120_000,
  hire: { by: 'Barbara', byRole: 'Project Coordinator', why: 'The kickoff needs a Lead', task: 'You are the Lead.\nTake Stage 0 to the end and open a pull request.', provider: 'claude', model: 'opus', desk: 'desk-1', estimate: { perHour: 12.5, perDay: 50, basis: 'median of 6 Opus agent-days on this project, a busy day taken as 4 hours' } },
};
const viewOf = (admin: boolean, more: Partial<RosterView> = {}) => ({
  floor: 'demo', admin, settings: { autonomy: 4 }, members: [], standups: [], proposals: [], approvals: [HIRE], escalations: [], spentToday: 0, activitySinceStandup: false, skills: {}, subagents: [], subagentActions: [],
  helperHires: { allowed: false }, ...more,
});

test('the card comes from its own module, joined to Approvals with a line, nothing of it in lite.ts', () => {
  assert.match(read('src/client/ui/roster/approvals.ts'), /hireCard\(v, it, redraw\)/);
  assert.doesNotMatch(read('src/client/lite.ts'), /hire-card|hireCard/);
});

const chrome = findChrome();
test('in a browser: the hire card, Approve, Reject with why (✕, Esc, focus), the helper hires line, members, phone width', { skip: chrome ? false : 'no Chromium here' }, async () => {
  const out = await build({
    stdin: {
      contents: `import { approvalsView } from './roster/approvals';
        window.T = { show(v) { const host = document.getElementById('host'); const draw = (x) => host.replaceChildren(approvalsView(x, (y) => { window.redrawn = (window.redrawn || 0) + 1; draw(y); })); draw(v); } };`,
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
  const shots = process.env.HIRE_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: chrome! });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    const posted: unknown[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('http://office.test/**', async (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-theme="portal-light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="lite"><main class="lite-main" style="padding:16px"><div id="host"></div></main><div id="modal-root"></div><div id="toasts"></div></body></html>` });
      if (u.pathname === '/api/hire-guard/action') {
        const b = JSON.parse(r.request().postData() ?? '{}');
        posted.push(b);
        const after = b.action === 'allow' ? viewOf(true, { helperHires: { allowed: true, override: true } }) : viewOf(true, { approvals: [] });
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify(after) });
      }
      return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    });
    await page.goto('http://office.test/');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    const T = <R>(js: string) => page.evaluate(js) as Promise<R>;

    // The facts on the card.
    await T(`T.show(${JSON.stringify(viewOf(true))})`);
    const text = await T<string>(`document.querySelector('.ro-prop-hire').innerText`);
    assert.match(text, /🙋 Barbara \(Project Coordinator\) asks to hire a helper/);
    assert.match(text, /Why: The kickoff needs a Lead/);
    assert.match(text, /Model: opus/);
    assert.match(text, /Estimated cost: about \$12\.50\/hour, \$50 a busy day \(median of 6 Opus agent-days on this project/);
    assert.match(text, /Desk: desk-1/);
    assert.match(text, /off-team · hired by Barbara/);
    assert.match(await T<string>(`document.querySelector('.ro-apv-name').innerText`), /Approvals \(1\)/);
    assert.match(await T<string>(`document.querySelector('.ro-helper-hires').innerText`), /waits for your approval here/);
    if (shots) await (await page.$('.ro-approvals'))!.screenshot({ path: path.join(shots, 'hire-card.png') });

    // Reject asks why: ✕ top right, Esc and ✕ give focus back to Reject.
    const reject = `[...document.querySelectorAll('.ro-prop-hire button')].find((b) => /Reject/.test(b.textContent))`;
    await page.evaluate(`${reject}.focus()`);
    await page.evaluate(`${reject}.click()`);
    await page.waitForSelector('.ro-ask');
    assert.ok(await T<boolean>(`!!document.querySelector('.ro-ask .close')`), 'a ✕');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ro-ask', { state: 'detached' });
    assert.match(await T<string>(`document.activeElement?.textContent ?? ''`), /Reject/, 'focus back after Esc');
    await page.evaluate(`${reject}.click()`);
    await page.click('.ro-ask .close');
    await page.waitForSelector('.ro-ask', { state: 'detached' });
    assert.match(await T<string>(`document.activeElement?.textContent ?? ''`), /Reject/, 'focus back after ✕');
    await page.evaluate(`${reject}.click()`);
    await page.fill('.ro-ask .ro-ask-input', 'Hire the Lead from the Team tab');
    await page.click('.ro-ask .btn.primary');
    await page.waitForFunction(`window.redrawn === 1`);
    assert.deepEqual(posted.at(-1), { floor: 'demo', action: 'reject', id: 'hire-1a2b3c4d', reason: 'Hire the Lead from the Team tab' });
    assert.equal(await T<number>(`document.querySelectorAll('.ro-prop-hire').length`), 0, 'the card is gone');

    // Approve.
    await T(`T.show(${JSON.stringify(viewOf(true))})`);
    await page.click('.ro-prop-hire .ro-approve');
    await page.waitForFunction(`window.redrawn === 2`);
    assert.deepEqual(posted.at(-1), { floor: 'demo', action: 'approve', id: 'hire-1a2b3c4d' });

    // Let agents hire without asking, and back.
    await T(`T.show(${JSON.stringify(viewOf(true))})`);
    await page.click('.ro-helper-hires button');
    await page.waitForFunction(`window.redrawn === 3`);
    assert.deepEqual(posted.at(-1), { floor: 'demo', action: 'allow', allow: true });
    assert.match(await T<string>(`document.querySelector('.ro-helper-hires').innerText`), /hire helpers without asking you/);

    // A member: reads it, no buttons and no switch.
    await T(`T.show(${JSON.stringify(viewOf(false))})`);
    assert.equal(await T<number>(`document.querySelectorAll('.ro-prop-hire button').length`), 0);
    assert.equal(await T<number>(`document.querySelectorAll('.ro-helper-hires').length`), 0);

    // Phone width: no horizontal scroll.
    await page.setViewportSize({ width: 390, height: 800 });
    await T(`T.show(${JSON.stringify(viewOf(true))})`);
    await page.click('.ro-hire-task summary');
    assert.ok(await T<boolean>(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'no horizontal scroll at phone width');
    if (shots) await (await page.$('.ro-approvals'))!.screenshot({ path: path.join(shots, 'hire-card-phone.png') });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
