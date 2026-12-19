// The 3D view (/office3d) in a real, throwaway TEST office: the performance guard's fixture at scale 1 (fake
// agents only, test mode, no GitHub: GH tokens removed and an empty GH_CONFIG_DIR, no Claude). Checks:
//
//   - with WebGL (SwiftShader, the software renderer, so it runs headless anywhere; `&fallback=off`, since that
//     draws slowly) the page draws its floor with no page errors and saves a screenshot
//   - a figure and a name for every worker, the same figures still there after a few live updates, a click on
//     someone opening their terminal, and Tab's list of who's here (saved as <out>-list.png)
//   - with WebGL turned off it says why, offers the 2D Office view, and opens /pixel?floor=<the same floor>,
//     which draws with its boards to click and no page errors
//
//   npm run build && node scripts/office3d-shots.mjs [--root <scratch/test-offices/...>] [--out <file.png>]
//
// (The start clears what an earlier run left under the root, its processes included.)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { assertTestDir, killProcessesUnder, login, startTestOffice, REPO } from './perf/office.mjs';
import { findChrome } from './perf/pages.mjs';

const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};
const root = path.resolve(arg('--root', path.join(REPO, '..', '..', 'scratch', 'test-offices', 'office3d-shots')));
const out = path.resolve(arg('--out', path.join(REPO, '..', 'shots', 'office3d.png')));
assertTestDir(root);
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_CONFIG_DIR']) delete process.env[k];

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const checks = [];
const check = (ok, what) => {
  checks.push({ ok: !!ok, what });
  log(ok ? '✓' : '✗', what);
};

async function main() {
  if (fs.existsSync(root)) {
    killProcessesUnder(root);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const made = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/perf/fixture.ts', '--out', root, '--scale', '1', '--seed', '42', '--base', new Date().toISOString()], { cwd: REPO, encoding: 'utf8', windowsHide: true });
  if (made.status !== 0) throw new Error(`fixture: ${made.stderr || made.stdout}`);
  const home = path.join(root, 'office');
  const floors = JSON.parse(fs.readFileSync(path.join(home, '.agent-office', 'floors.json'), 'utf8'));
  const floor = floors[0].id;
  const ghConfig = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-empty-gh-'));
  const office = await startTestOffice({ home, env: { GH_CONFIG_DIR: ghConfig, FAKE_RATE_MS: '800' } });
  log('test office up at', office.base, 'project', floor);
  const cookie = await login(office.base);
  const u = new URL(office.base);
  const cookies = cookie.split('; ').map((c) => ({ name: c.slice(0, c.indexOf('=')), value: c.slice(c.indexOf('=') + 1), domain: u.hostname, path: '/' }));
  const launch = (args) => chromium.launch({ headless: true, executablePath: findChrome(), args });
  const open = async (browser, url) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await ctx.addCookies(cookies);
    await ctx.addInitScript(() => {
      localStorage.setItem('agent-office.profile', JSON.stringify({ name: 'Alex Lee', color: '#0f9b8e', skin: 0, hair: 0, style: 0 }));
      localStorage.setItem('agent-office.color-theme', 'portal-light');
    });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    return page;
  };
  const at = `${office.base}/office3d?floor=${encodeURIComponent(floor)}`;
  try {
    // With WebGL, in software.
    const gl = await launch(['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']);
    try {
      const page = await open(gl, `${at}&fallback=off`);
      await page.waitForFunction(() => window.__office3d?.ready(), null, { timeout: 30000 });
      await page.waitForFunction(() => document.getElementById('ao-boot')?.hidden, null, { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(1500);
      check(await page.evaluate(() => document.getElementById('o3d-fallback').hidden), 'with WebGL: no fallback notice');
      check(new URL(page.url()).pathname === '/office3d', 'with WebGL: stays on /office3d');
      check((await page.locator('header.lite-bar .vp-2d').count()) === 1 && (await page.locator('header.lite-bar .vp-return').count()) === 1, 'Back to 2D and Return to Project on the bar');
      check(page.errors.length === 0, `no page errors${page.errors.length ? `: ${page.errors.join(' | ')}` : ''}`);
      await page.screenshot({ path: out });
      log('saved', out);

      // The people: a figure and a name each, and a line each in the list.
      const people = await page.evaluate(() => ({ workers: window.__office3d.store.workers.size, figures: window.__office3d.people.heads().size, labels: document.querySelectorAll('.o3d-label:not(.hidden)').length, listed: document.querySelectorAll('#o3d-people button').length }));
      check(people.workers > 0 && people.figures === people.workers && people.labels > 0 && people.listed === people.workers, `a figure, a name and a line in the list for each of the ${people.workers} workers (${JSON.stringify(people)})`);
      // Live updates move and recolour them; the figures stay the same objects (nothing built again).
      await page.evaluate(() => (window.__figs = window.__office3d.people.root.children.filter((c) => c.userData.kind === 'worker')));
      await page.waitForTimeout(4000);
      check(await page.evaluate(() => window.__figs.every((f) => f.parent === window.__office3d.people.root)), 'after a few seconds of live updates, the same figures');
      // A click on someone (on their head; the one nearest the camera, so nobody stands in front) opens their terminal, as on the 2D Office view.
      const { id, x, y } = await page.evaluate(() => {
        const o = window.__office3d, r = document.getElementById('office3d').getBoundingClientRect();
        const all = [...o.people.heads()].map(([id, head]) => {
          const v = head.clone();
          v.y -= 0.5;
          v.project(o.cam.camera);
          return { id, x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
        });
        return all.sort((a, b) => b.y - a.y)[0];
      });
      const hit = await page.evaluate(([x, y]) => window.__office3d.pick(x, y), [x, y]);
      check(hit?.kind === 'worker' && hit.id === id, `the figure there is that worker (${JSON.stringify(hit)})`);
      await page.mouse.click(x, y);
      await page.waitForTimeout(800);
      check(await page.evaluate(() => document.getElementById('modal-root').children.length > 0), "a click on them opens their terminal");
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      // Tab's list: out of sight until it has focus, then who's here, the one focused lit up in the scene.
      const hid = await page.evaluate(() => ({ width: document.getElementById('o3d-list').getBoundingClientRect().width, focus: document.activeElement?.id || document.activeElement?.tagName, modals: document.getElementById('modal-root').children.length }));
      check(hid.width < 4, `the list is clipped out of sight until it has focus (${JSON.stringify(hid)})`);
      await page.focus('#o3d-people button');
      const lit = await page.evaluate(() => ({ width: document.getElementById('o3d-list').getBoundingClientRect().width, on: document.querySelector('.o3d-label.on')?.dataset.id, focused: document.activeElement?.dataset.id }));
      check(lit.width > 100 && lit.on && lit.on === lit.focused, `focused in the list: shown, and that person lit up (${JSON.stringify(lit)})`);
      await page.screenshot({ path: out.replace(/\.png$/, '-list.png') });
      // Enter opens their terminal; Esc closes it and the focus is back on their button. Shift+F10, their menu: the same.
      const back = async (keys) => {
        const was = await page.evaluate(() => document.activeElement?.dataset.id);
        for (const k of keys) await page.keyboard.press(k), await page.waitForTimeout(500);
        return { was, now: await page.evaluate(() => document.activeElement?.dataset.id) };
      };
      const term = await back(['Enter', 'Escape']), menu = await back(['Shift+F10', 'Escape']);
      check(term.now === term.was && menu.now === menu.was, `closing a terminal or menu opened from the list gives the focus back (${JSON.stringify({ term, menu })})`);
      // + comes closer, − goes back; Jeff's desk is there to click, as on the 2D Office view.
      const dist = () => page.evaluate(() => window.__office3d.cam.camera.position.length());
      const d0 = await dist();
      await page.click('#px-zoom-in');
      await page.waitForTimeout(300);
      check((await dist()) < d0, `+ zooms in (${d0.toFixed(1)} → ${(await dist()).toFixed(1)})`);
      check(await page.evaluate(() => window.__office3d.view.scene.getObjectByName('targets').children.some((c) => c.userData.id === 'router-jeff')), "Jeff's room and desk are there");
      check(page.errors.length === 0, `still no page errors${page.errors.length ? `: ${page.errors.join(' | ')}` : ''}`);
    } finally {
      await gl.close().catch(() => {});
    }
    // WebGL 1 but no WebGL 2 (three.js needs 2), and a WebGL 2 the probe gets but the renderer doesn't: the notice either way, never a stuck loading screen.
    const one = await launch(['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']);
    try {
      for (const [what, refuse] of [['WebGL 1 only', () => true], ['the renderer refused its context', (attrs) => !!attrs]]) {
        const page = await open(one, 'about:blank');
        await page.addInitScript(`{ const get = HTMLCanvasElement.prototype.getContext, refuse = ${refuse}; HTMLCanvasElement.prototype.getContext = function (k, attrs) { return k === 'webgl2' && refuse(attrs) ? null : get.call(this, k, attrs); }; }`);
        await page.goto(`${at}&fallback=off`, { waitUntil: 'domcontentloaded' });
        const shown = await page.waitForSelector('#o3d-fallback:not([hidden])', { timeout: 15000 }).then(() => true, () => false);
        check(shown && /WebGL/.test(await page.locator('#o3d-fallback .o3d-why').textContent()), `${what}: the notice, then the 2D Office view`);
        await page.close();
      }
    } finally {
      await one.close().catch(() => {});
    }
    // Without WebGL.
    const none = await launch(['--disable-webgl', '--disable-3d-apis']);
    try {
      const page = await open(none, at);
      await page.waitForSelector('#o3d-fallback:not([hidden])', { timeout: 15000 });
      check(/WebGL/.test(await page.locator('#o3d-fallback .o3d-why').textContent()), 'without WebGL: the notice says why');
      check((await page.locator('#o3d-fallback .o3d-go').getAttribute('href')) === `/pixel?floor=${encodeURIComponent(floor)}`, 'the notice links to the 2D Office view of the same floor');
      await page.waitForTimeout(600); // the loading screen's fade
      await page.screenshot({ path: out.replace(/\.png$/, '-fallback.png') });
      await page.waitForURL((url) => url.pathname === '/pixel', { timeout: 10000 });
      check(new URL(page.url()).searchParams.get('floor') === floor, 'and opens /pixel?floor= by itself');
      // The 2D Office view there, with the things about the room and their actions it shares with the 3D view (shared/office-actions.ts).
      await page.waitForFunction(() => window.__pixel?.things().length > 0, null, { timeout: 30000 });
      check(await page.evaluate(() => window.__pixel.things().some((t) => t.id === 'issues' && t.run)), 'the 2D Office view has its boards to click');
      check(page.errors.length === 0, `the 2D Office view, no page errors${page.errors.length ? `: ${page.errors.join(' | ')}` : ''}`);
    } finally {
      await none.close().catch(() => {});
    }
  } finally {
    await office.stop().catch((e) => log('stop:', e.message));
  }
  const failed = checks.filter((c) => !c.ok);
  log(`${checks.length - failed.length}/${checks.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
