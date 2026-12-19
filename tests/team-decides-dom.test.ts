// The team-decides card and strip (src/client/ui/pm/team-decides.ts), in headless Chromium with every client
// stylesheet and a fake office: the countdown and what the agent will do; Veto / change opening a dialog with a
// ✕ top right, Esc and ✕ giving focus back to the button; a veto posting to /api/auto-decide/veto with the words
// typed; members see no button; the Team tab's strip; phone width without a horizontal scroll.
// TEAM_DECIDES_SHOTS=<folder> saves screenshots. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { findChrome } from '../scripts/perf/pages.mjs';
import type { DecisionCard } from '../src/shared/decisions/types.js';
import type { Escalation } from '../src/shared/roster/escalation.js';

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

const until = Date.now() + 12 * 60_000 + 5_000;
const ESC: Escalation = { id: 'e1', at: Date.now() - 18 * 60_000, workerId: 'w1', by: 'Dana', role: 'lead-designer', urgency: 'urgent', trigger: 'plan', fyi: true, level: 4, title: '8-hour limit: choose what the 8 hours deliver', details: 'The full migration will not fit.', options: ['a) Keep the full scope', 'b) Deliver stages 0 to 3 only'], recommendation: 'b) Deliver stages 0 to 3 only', status: 'open', teamDecides: { mode: 'decide', state: 'pending', minutes: 30, until } };
const CARD = { id: 'esc:e1', kind: 'fyi', question: ESC.title, detail: ESC.details, evidence: [], blocks: [], owner: 'Dana', sources: [{ id: 'esc:e1', type: 'escalation', label: 'FYI from Dana', target: { to: 'escalation', id: 'e1' }, escalation: 'e1', fyi: true }], after: 'When the window ends, Dana is told to go ahead with the recommendation.', level: 'info', notes: [], related: [], escalation: 'e1', teamDecides: { mode: 'decide', until, minutes: 30 }, need: { key: 'fyi-e1', kind: 'fyi', icon: 'ℹ️', tag: 'FYI', text: 'x', level: 'info', action: 'Answer', target: { to: 'escalation', id: 'e1' } } } as unknown as DecisionCard;

test('the card is drawn by the Needs-you card from its own module, nothing of it in lite.ts', () => {
  assert.match(read('src/client/ui/portal/needs-card.ts'), /teamDecidesCard\(/);
  assert.match(read('src/client/ui/pm/escalations.ts'), /teamDecidesStrip\(/);
  assert.doesNotMatch(read('src/client/lite.ts'), /team-?decides/i);
});

const chrome = findChrome();
test('in a browser: the countdown, Veto / change (✕, Esc, focus), the veto posted, members, the strip, phone width', { skip: chrome ? false : 'no Chromium here' }, async () => {
  const out = await build({
    stdin: {
      contents: `import { teamDecidesCard, teamDecidesStrip } from './pm/team-decides';
        const ctx = (admin) => ({ floor: 'demo', admin, leadName: 'Pia', go() {}, ask() { return true; }, done(c, what) { window.doneWith = what; } });
        window.T = { card(card, e, admin) { document.getElementById('host').replaceChildren(teamDecidesCard(card, ctx(admin), e)); },
                     strip(e) { document.getElementById('host').replaceChildren(teamDecidesStrip('demo', e, true)); } };`,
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
  const shots = process.env.TEAM_DECIDES_SHOTS;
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
      if (u.pathname === '/api/auto-decide/veto') {
        posted.push(JSON.parse(r.request().postData() ?? '{}'));
        return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
      }
      return r.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://office.test/');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    const T = <R>(js: string) => page.evaluate(js) as Promise<R>;

    await T(`T.card(${JSON.stringify(CARD)}, ${JSON.stringify(ESC)}, true)`);
    const text = await T<string>(`document.querySelector('.td-card').innerText`);
    assert.match(text, /Team decides/);
    assert.match(text, /Dana goes ahead with “b\) Deliver stages 0 to 3 only” unless you veto \(13 min left\)/);
    assert.match(text, /When the window ends, Dana is told to go ahead/);
    assert.doesNotMatch(text, /Noted/);
    if (shots) await (await page.$('.td-card'))!.screenshot({ path: path.join(shots, 'team-decides-card.png') });

    // The dialog: ✕ top right; Esc and ✕ give focus back to Veto / change.
    await page.click('.td-veto');
    await page.waitForSelector('.td-modal');
    assert.ok(await T<boolean>(`!!document.querySelector('.td-modal .close')`), 'a ✕');
    assert.match(await T<string>(`document.querySelector('.td-modal').innerText`), /it becomes your decision/);
    if (shots) await (await page.$('.td-modal'))!.screenshot({ path: path.join(shots, 'team-decides-dialog.png') });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.td-modal', { state: 'detached' });
    assert.match(await T<string>(`document.activeElement?.className`), /td-veto/, 'focus back after Esc');
    await page.click('.td-veto');
    await page.click('.td-modal .close');
    await page.waitForSelector('.td-modal', { state: 'detached' });
    assert.match(await T<string>(`document.activeElement?.className`), /td-veto/, 'focus back after ✕');

    // Veto with words: posted, the dialog closes, the card hears it.
    await page.click('.td-veto');
    await page.fill('.td-text', 'Go with: a) Keep the full scope');
    await page.click('.td-go');
    await page.waitForSelector('.td-modal', { state: 'detached' });
    assert.deepEqual(posted.at(-1), { floor: 'demo', id: 'e1', text: 'Go with: a) Keep the full scope', by: 'Guest' });
    assert.equal(await T<string>(`window.doneWith`), 'Vetoed');

    // A member: reads it, no button.
    await T(`T.card(${JSON.stringify(CARD)}, ${JSON.stringify(ESC)}, false)`);
    assert.equal(await T<number>(`document.querySelectorAll('.td-card button').length`), 0);
    assert.match(await T<string>(`document.querySelector('.td-card').innerText`), /Only the Project Manager \(an admin\) can veto it/);

    // The Team tab's strip: in the window, and once decided.
    await T(`T.strip(${JSON.stringify(ESC)})`);
    assert.match(await T<string>(`document.querySelector('.td-strip').innerText`), /Team decides[\s\S]*unless you veto/);
    await T(`T.strip(${JSON.stringify({ ...ESC, status: 'resolved', teamDecides: { ...ESC.teamDecides, state: 'decided', decidedAt: Date.now() - 60_000 } })})`);
    assert.match(await T<string>(`document.querySelector('.td-strip').innerText`), /Team decided[\s\S]*No veto: went ahead/);
    assert.ok(await T<boolean>(`!!document.querySelector('.td-strip .td-veto')`), 'still vetoable after');

    // Phone width: no horizontal scroll, with the dialog open too.
    await page.setViewportSize({ width: 390, height: 800 });
    await T(`T.card(${JSON.stringify(CARD)}, ${JSON.stringify(ESC)}, true)`);
    assert.ok(await T<boolean>(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'no horizontal scroll at phone width');
    if (shots) await (await page.$('.td-card'))!.screenshot({ path: path.join(shots, 'team-decides-card-phone.png') });
    await page.click('.td-veto');
    await page.waitForSelector('.td-modal');
    assert.ok(await T<boolean>(`document.querySelector('.td-modal').getBoundingClientRect().right <= window.innerWidth + 1`), 'the dialog fits a phone');
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
