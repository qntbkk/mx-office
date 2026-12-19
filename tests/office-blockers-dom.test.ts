// The office-owned blocker's card (src/client/ui/blockers/), 🐘 PostgreSQL (live apps) on 🔌 Connections and the
// credential guard on Needs you's cards (src/client/ui/pg-connection/), in headless Chromium with every client
// stylesheet and a fake office: one card with what the office's test found and who it holds back; Re-check now posts
// and stays while the test fails, closes once it passes; Set it in Connections opens the window with ✕ top right and
// Esc/✕ give focus back; members see no buttons; a reply that looks like a password is warned about at once; a card
// about the database gets its own Set it in Connections; the section says where the password comes from, sends the
// password once and never shows it; phone width without a horizontal scroll. BLOCKER_SHOTS=<folder> saves screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { findChrome } from '../scripts/perf/pages.mjs';
import { blockerCandidates } from '../src/shared/decisions/blocker.js';
import type { BlockersView } from '../src/shared/blockers.js';
import type { DecisionCard } from '../src/shared/decisions/types.js';
import type { PgConnectionView } from '../src/shared/pg-connection.js';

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

const SECRET = 'made-up-secret-77';
const OPEN: BlockersView = {
  floor: 'demo',
  admin: true,
  blockers: [
    {
      floor: 'demo',
      kind: 'db-login',
      title: 'The office can’t log in to PostgreSQL',
      text: 'The office can’t log in to PostgreSQL at 127.0.0.1:5432 as postgres: the server refused it. The password is live-app.json in the office’s data folder.',
      since: Date.now() - 600_000,
      blocked: [
        { id: 'w1', name: 'Barbara', at: 1 },
        { id: 'w2', name: 'Guido', at: 2 },
      ],
      joined: [{ by: 'Margaret', workerId: 'w3', title: 'Database credential still failing', at: 3 }],
      lastCheck: { at: Date.now() - 60_000, ok: false, text: 'PostgreSQL at 127.0.0.1:5432 refused postgres' },
    },
  ],
};
function cardOf(v: BlockersView): DecisionCard {
  const [c] = blockerCandidates(v, 'demo');
  return { ...c.body, id: c.source.id, kind: c.kind, sources: [c.source], related: [], need: c.need, level: 'block', after: c.body.after ?? '' } as DecisionCard;
}
const PG: PgConnectionView = { host: '127.0.0.1', port: 5432, user: 'postgres', source: 'file', sourceText: 'live-app.json in the office’s data folder', saved: { password: false } };

test('the card and the section come from their own modules, wired through the Needs-you card and Connections, nothing in lite.ts', () => {
  assert.match(read('src/client/ui/portal/needs-card.ts'), /blockerCard\(/);
  assert.match(read('src/client/ui/portal/needs-card.ts'), /credentialCard\(/);
  assert.match(read('src/client/ui/connections/index.ts'), /pgConnectionSection\(\)/);
  assert.doesNotMatch(read('src/client/lite.ts'), /blocker|pg-connection/i);
});

const chrome = findChrome();
test('in a browser: the blocker card (Re-check now, Set it in Connections with ✕/Esc and focus), members, the reply guard, the PostgreSQL section, phone width', { skip: chrome ? false : 'no Chromium here' }, async () => {
  const out = await build({
    stdin: {
      contents: `import { blockerCard } from './blockers/card'; import { credentialCard } from './pg-connection/guard'; import { pgConnectionSection } from './pg-connection/section'; import { h } from './dom';
        const ctx = (admin) => ({ floor: 'demo', admin, leadName: 'Barbara', go() {}, ask() { return true; }, done(c, what) { window.doneWith = what; } });
        window.T = {
          show(card, admin) { document.getElementById('host').replaceChildren(blockerCard(card, ctx(admin))); },
          reply(words, admin) { const el = h('article.pt-esc', {}, h('p', {}, words), h('textarea.reply', {}), h('div.pt-esc-acts', {})); document.getElementById('host').replaceChildren(credentialCard(el, words, admin)); },
          section() { document.getElementById('host').replaceChildren(pgConnectionSection()); },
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
  const shots = process.env.BLOCKER_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: chrome! });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    const posted: { path: string; body: Record<string, unknown> }[] = [];
    const answers: string[] = [];
    let passes = false;
    let refuseSave = false;
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('http://office.test/**', async (r) => {
      const u = new URL(r.request().url());
      const json = (body: unknown, status = 200) => {
        const text = JSON.stringify(body);
        answers.push(text);
        return r.fulfill({ status, contentType: 'application/json', body: text });
      };
      if (u.pathname === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-theme="portal-light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body class="lite"><main class="lite-main" style="padding:16px"><div id="host"></div></main><div id="modal-root"></div><div id="toasts"></div></body></html>` });
      if (r.request().method() === 'POST') posted.push({ path: u.pathname, body: JSON.parse(r.request().postData() ?? '{}') });
      if (u.pathname === '/api/blockers/recheck') {
        if (!passes) return json({ ...OPEN, blockers: [{ ...OPEN.blockers[0], lastCheck: { at: Date.now(), ok: false, text: 'PostgreSQL at 127.0.0.1:5432 refused postgres (password authentication failed)' } }], cleared: [] });
        return json({ floor: 'demo', admin: true, blockers: [], cleared: ['db-login'] });
      }
      if (u.pathname === '/api/pg-connection' && r.request().method() === 'GET') return json(PG);
      if (u.pathname === '/api/pg-connection' && refuseSave) return json({ error: 'The host: a name or an address' }, 400);
      if (u.pathname === '/api/pg-connection') return json({ ...PG, source: 'connections', sourceText: 'saved here in Connections', saved: { host: '127.0.0.1', port: 5432, user: 'office', password: true, at: Date.now(), by: 'Pat' }, user: 'office', check: { at: Date.now(), ok: true, state: 'ok', text: 'Logged in to 127.0.0.1:5432 as office (a superuser): app starts can make their databases.' } });
      if (u.pathname === '/api/connections') return json({ error: 'not in this test' }, 403);
      return json({ error: 'not here' }, 404);
    });
    await page.goto('http://office.test/');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    const T = <R>(js: string) => page.evaluate(js) as Promise<R>;

    // One card: what the office found, who it holds back, the escalations that joined it.
    await T(`T.show(${JSON.stringify(cardOf(OPEN))}, true)`);
    const text = await T<string>(`document.querySelector('.blk-card').innerText`);
    assert.match(text, /The office can’t log in to PostgreSQL/);
    assert.match(text, /The password is live-app\.json/);
    assert.match(text, /Every agent’s app start/);
    assert.match(text, /still failing/);
    if (shots) await (await page.$('.blk-card'))!.screenshot({ path: path.join(shots, 'blocker-card.png') });

    // Re-check now: the office's test still fails, the card stays and says so; then it passes and the card closes.
    await page.click('.blk-recheck');
    await page.waitForFunction(`document.querySelector('.blk-card .mk-msg.bad')`);
    assert.match(await T<string>(`document.querySelector('.blk-card .mk-msg').innerText`), /Still failing: .*password authentication failed/);
    assert.deepEqual(posted.at(-1), { path: '/api/blockers/recheck', body: { floor: 'demo', kind: 'db-login' } });
    passes = true;
    await page.click('.blk-recheck');
    await page.waitForFunction(`window.doneWith === 'Fixed: the office’s own test passed'`);

    // Set it in Connections: the window, ✕ top right; Esc and ✕ give focus back to the button.
    await T(`T.show(${JSON.stringify(cardOf(OPEN))}, true)`);
    await page.click('.blk-connections');
    await page.waitForSelector('.modal.connections');
    assert.ok(await T<boolean>(`!!document.querySelector('.modal.connections .close')`), 'a ✕');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.modal.connections', { state: 'detached' });
    assert.match(await T<string>(`document.activeElement?.className`), /blk-connections/, 'focus back after Esc');
    await page.click('.blk-connections');
    await page.click('.modal.connections .close');
    await page.waitForSelector('.modal.connections', { state: 'detached' });
    assert.match(await T<string>(`document.activeElement?.className`), /blk-connections/, 'focus back after ✕');

    // A member reads it, with no buttons.
    await T(`T.show(${JSON.stringify(cardOf(OPEN))}, false)`);
    assert.equal(await T<number>(`document.querySelectorAll('.blk-card button').length`), 0);
    assert.match(await T<string>(`document.querySelector('.blk-card').innerText`), /Only the Project Manager \(an admin\) can fix it/);

    // The reply guard: a credential card gets its button; a password typed into a reply is warned about at once.
    await T(`T.reply('No local PostgreSQL superuser: what is the password?', true)`);
    assert.ok(await T<boolean>(`!!document.querySelector('.cred-fix')`), 'Set it in Connections on a credential card');
    assert.equal(await T<boolean>(`document.querySelector('.secret-warn').hidden`), true);
    await page.fill('textarea.reply', `password: ${SECRET}`);
    assert.equal(await T<boolean>(`document.querySelector('.secret-warn').hidden`), false, 'warned while typing');
    if (shots) await (await page.$('.pt-esc'))!.screenshot({ path: path.join(shots, 'reply-guard.png') });
    await page.fill('textarea.reply', 'The password is wrong, I will fix it');
    assert.equal(await T<boolean>(`document.querySelector('.secret-warn').hidden`), true, 'talk about a password is fine');
    await T(`T.reply('Which colour for the header?', true)`);
    assert.equal(await T<boolean>(`!!document.querySelector('.cred-fix')`), false, 'not on other cards');
    await T(`T.reply('Database superuser needed', false)`);
    assert.equal(await T<boolean>(`!!document.querySelector('.cred-fix')`), false, 'not for members');

    // The section: where the password comes from; Save sends it once; nothing that comes back has it.
    await T(`T.section()`);
    await page.waitForSelector('#cx-postgres input[type="password"]');
    assert.match(await T<string>(`document.querySelector('#cx-postgres').innerText`), /logs in to 127\.0\.0\.1:5432 as postgres; the password is live-app\.json/);
    // Unsaved changes: Test login (which tests the login in use) waits for Save and test; a refused save keeps what was typed.
    const testDisabled = `[...document.querySelectorAll('#cx-postgres button')].find((b) => /Test login/.test(b.textContent)).disabled`;
    assert.equal(await T<boolean>(testDisabled), false);
    await page.fill('#cx-postgres input[type="password"]', 'typed-pw-1');
    assert.equal(await T<boolean>(testDisabled), true, 'Test login waits while the fields have unsaved changes');
    refuseSave = true;
    await page.fill('#cx-postgres input[aria-label="PostgreSQL host"]', '127.0.0.1:5432');
    await page.click('#cx-postgres .btn.primary');
    await page.waitForFunction(`!document.querySelector('#cx-postgres .btn.primary').disabled`);
    assert.equal(await T<string>(`document.querySelector('#cx-postgres input[type="password"]').value`), 'typed-pw-1', 'the password typed survives a refused save');
    assert.equal(await T<string>(`document.querySelector('#cx-postgres input[aria-label="PostgreSQL host"]').value`), '127.0.0.1:5432');
    refuseSave = false;
    await page.fill('#cx-postgres input[aria-label="PostgreSQL host"]', '127.0.0.1');
    await page.fill('#cx-postgres input[aria-label="PostgreSQL user"]', 'office');
    await page.fill('#cx-postgres input[type="password"]', SECRET);
    await page.click('#cx-postgres .btn.primary');
    await page.waitForFunction(`/Logs in/.test(document.querySelector('#cx-postgres').innerText)`);
    const save = posted.at(-1)!;
    assert.equal(save.path, '/api/pg-connection');
    assert.deepEqual([save.body.host, save.body.port, save.body.user, save.body.password], ['127.0.0.1', '5432', 'office', SECRET]);
    assert.match(await T<string>(`document.querySelector('#cx-postgres').innerText`), /the password is saved here in Connections/);
    assert.equal(await T<string>(`document.querySelector('#cx-postgres input[type="password"]').value`), '', 'the field is empty after a save');
    assert.ok(!(await T<string>(`document.body.innerText`)).includes(SECRET), 'never shown');
    assert.ok(answers.every((a) => !a.includes(SECRET)));
    if (shots) await (await page.$('#cx-postgres'))!.screenshot({ path: path.join(shots, 'pg-section.png') });

    // Phone width: no horizontal scroll.
    await page.setViewportSize({ width: 390, height: 800 });
    assert.ok(await T<boolean>(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'the section fits a phone');
    await T(`T.show(${JSON.stringify(cardOf(OPEN))}, true)`);
    assert.ok(await T<boolean>(`document.documentElement.scrollWidth <= window.innerWidth + 1`), 'the card fits a phone');
    if (shots) await (await page.$('.blk-card'))!.screenshot({ path: path.join(shots, 'blocker-card-phone.png') });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
