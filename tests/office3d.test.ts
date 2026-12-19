// The 3D view (/office3d): its page and route, the way in from the 2D Office view and back, when it hands
// over to the 2D Office view instead of drawing (office3d/fallback.ts), fitting the floor in the camera
// (office3d/fit.ts), and a line budget for its files tighter than the size guard's (tests/size.test.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { FALLBACK_WORDS, FRAME_WATCH, FrameWatch, fallbackOff, fallbackReason, fallbackUrl, webglAvailable, type FallbackReason } from '../src/client/office3d/fallback.js';
import { centreOf, fitDistance, floorBounds, zoomLimits } from '../src/client/office3d/fit.js';
import { office3dUrl, officeUrl } from '../src/client/ui/viewpick.js';
import { office3dRoutes } from '../src/server/http/routes/office3d.js';
import { routes } from '../src/server/http/routes/index.js';
import { pageRoutes } from '../src/server/http/routes/pages.js';
import { isReturnPage } from '../src/shared/home.js';
import { FLOOR, wingMinZ } from '../src/shared/layout.js';

const root = path.join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');

test('/office3d is its own page behind the sign-in, tried with the other views, and signing in comes back to it', () => {
  const route = office3dRoutes.page;
  assert.deepEqual(route.path, ['/office3d', '/office3d.html']);
  assert.equal(route.auth, 'session');
  const at = routes.indexOf(route);
  assert.ok(at > routes.indexOf(pageRoutes.pixel) && at < routes.indexOf(pageRoutes.bundle), 'after the 2D Office view, before the bundle catch-all');
  assert.equal(isReturnPage('/office3d'), true);
  assert.match(read('src/client/shared/session.ts'), /'\/pixel' \| '\/office3d'/);
  // / and /index.html still go where they went: the 3D view has an address of its own.
  assert.deepEqual(pageRoutes.office.path, ['/', '/index.html']);
  assert.match(read('vite.config.ts'), /office3d: resolve\(import\.meta\.dirname, 'src\/client\/office3d\.html'\)/);
});

test('View in 3D on the 2D Office view’s ⋯, and Back to 2D and Return to Project on the 3D view’s bar, the floor kept', () => {
  assert.equal(office3dUrl('mx-spike'), '/office3d?floor=mx-spike');
  assert.equal(office3dUrl('a b'), '/office3d?floor=a%20b');
  assert.equal(office3dUrl(null), '/home', 'no project: Home');
  const pixel = read('src/client/pixel.ts');
  assert.match(pixel, /\{ id: 'view3d', icon: '🧊', label: 'View in 3D', section: 'Open', run: \(\) => location\.assign\(office3dUrl\(store\.floor\)\) \}/);
  const page = read('src/client/office3d.ts');
  assert.match(page, /\$\('view-pick'\)\.replaceWith\(backTo2dButton\(\(\) => store\.floor\), returnToProjectButton\(\(\) => store\.floor\)\)/);
  assert.match(page, /flatSession\('\/office3d', /);
  assert.match(read('src/client/office3d/notice.ts'), /'aria-label': 'Back to 2D', onclick: \(\) => location\.assign\(officeUrl\(floor\(\)\)\)/);
  // The ☰ and the boards open the same windows as on the 2D Office view (shared/office-actions.ts), not copies.
  for (const f of ['src/client/pixel.ts', 'src/client/office3d.ts']) assert.match(read(f), /const \{ boardActions, showMeeting, hotspotActions \} = officeActions\(net, workers\);/, f);
});

test('clicking someone, a desk or a thing in the 3D view does what it does on the 2D Office view, with the same hover cards', () => {
  const page = read('src/client/office3d.ts'), pixel = read('src/client/pixel.ts');
  // The things about the room from the same list, with the same actions: Jeff's desk, then the hotspots (pixel/router-room.ts, hotspots.ts, shared/office-actions.ts).
  assert.match(page, /return \[routerSpot\(f, stage\), \.\.\.hotspots\(f, hotspotActions\(\)\)\];/);
  assert.match(pixel, /routerSpot\(f, stage\),\n  \.\.\.hotspots\(f, hotspotActions\(/);
  // A worker: its terminal; a free desk: new work there; right-click or the list's Shift+F10: the worker's menu (pixel/hud.ts).
  assert.match(page, /if \(w\) workers\.open\(w\.id\);\n  else if \(p\.kind === 'desk'\) workers\.send\('✨ New task', \{\}, undefined, p\.id\);/);
  assert.match(pixel, /else if \(s\.kind === 'desk'\) workers\.send\('✨ New task', \{\}, undefined, s\.id\);/);
  assert.match(page, /openWorkerMenu\(stage, id, x, y, workers, closed\)/);
  // The hover cards are one module for both (pixel/tips.ts).
  for (const src of [page, pixel]) assert.match(src, /import \{ deskTip, hotspotTip, workerTip \} from '\.\/pixel\/tips';/);
  // The names, the hover card, the list Tab reaches and the legend are on the page.
  const html = read('src/client/office3d.html');
  for (const id of ['o3d-labels', 'px-tip', 'o3d-list', 'o3d-people', 'o3d-things']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /<div id="o3d-labels" class="o3d-labels" aria-hidden="true">/, 'the names are for the eye; the list is for a screen reader');
  assert.match(html, /<nav id="o3d-list" class="o3d-list px-panel" aria-label="Who's here and what's in the room">/);
  assert.match(read('src/client/office3d.css'), /\.o3d-list:not\(:focus-within\) \{ clip-path: inset\(50%\);/, 'out of sight, not display: none, until it has focus');
});

test("the 3D view's top bar is the 2D Office view's shape, with the notice for when it can't draw", () => {
  const html = read('src/client/office3d.html');
  const bar = html.slice(html.indexOf('<header class="lite-bar px-bar">'), html.indexOf('</header>'));
  assert.ok(bar.length > 0, 'the bar is there');
  for (const id of ['to-home', 'floor', 'px-floor-label', 'view-pick', 'theme', 'menu']) assert.match(bar, new RegExp(`id="${id}"`), `the bar has #${id}`);
  assert.match(bar, /<span id="px-floor-label" class="lite-floor-label">Office 3D<\/span>/);
  const toolbar = html.slice(html.indexOf('<div class="px-toolbar"'), html.indexOf('</main>'));
  for (const id of ['px-summary', 'px-zoom-out', 'px-zoom-fit', 'px-zoom-in', 'px-more']) assert.match(toolbar, new RegExp(`id="${id}"`), `the toolbar has #${id}`);
  // Not a window (nothing to close): an alert in the canvas's place, with the way to the 2D Office view.
  assert.match(html, /<div id="o3d-fallback" class="o3d-fallback px-panel" role="alert" hidden>/);
  assert.match(html, /<a class="o3d-go btn primary" href="\/pixel">Open the 2D Office view<\/a>/);
  assert.match(html, /<body class="lite pixel office3d">/);
  assert.match(read('src/client/office3d.css'), /^@import '\.\/pixel\.css';/);
});

test('the 3D view hands over to the 2D Office view without WebGL, or with less motion asked for, unless ?fallback=off', () => {
  assert.equal(fallbackReason({ webgl: true, reducedMotion: false, off: false }), null);
  assert.equal(fallbackReason({ webgl: false, reducedMotion: false, off: false }), 'no-webgl');
  assert.equal(fallbackReason({ webgl: true, reducedMotion: true, off: false }), 'reduced-motion');
  assert.equal(fallbackReason({ webgl: true, reducedMotion: true, off: true }), null, 'off skips the motion check');
  assert.equal(fallbackReason({ webgl: false, reducedMotion: false, off: true }), 'no-webgl', 'nothing to draw with: off or not');
  assert.equal(fallbackOff('?floor=f1&fallback=off'), true);
  assert.equal(fallbackOff('?floor=f1'), false);
  assert.equal(fallbackOff('?fallback=no'), false);
  // The same floor, on the 2D Office view.
  assert.equal(fallbackUrl('mx-spike'), '/pixel?floor=mx-spike');
  assert.equal(fallbackUrl('a b'), officeUrl('a b'));
  assert.equal(fallbackUrl(null), '/home');
  for (const r of ['no-webgl', 'reduced-motion', 'slow', 'context-lost'] satisfies FallbackReason[]) assert.ok(FALLBACK_WORDS[r].length > 10, r);
});

/** Feeds `watch` frames `dt` ms apart for `ms` of drawing from `start`; true when it fired. */
function run(watch: FrameWatch, start: number, ms: number, dt: number): { fired: boolean; end: number } {
  let t = start;
  let fired = watch.frame(t);
  while (t - start < ms) {
    t += dt;
    fired = watch.frame(t) || fired;
  }
  return { fired, end: t };
}

test('too slow to draw: under 20 fps for about 3 s of drawing, after the warm-up, fires once', () => {
  const opts = { slowMs: 50, spanMs: 3000, warmupMs: 1500, stallMs: 250 };
  // 60 fps for a long while: never.
  assert.equal(run(new FrameWatch(opts), 0, 20_000, 16).fired, false);
  // 25 fps (40 ms) is above the line: never.
  assert.equal(run(new FrameWatch(opts), 0, 20_000, 40).fired, false);
  // 10 fps: not in the warm-up, nor before 3 s of it, then it fires.
  const slow = new FrameWatch(opts);
  assert.equal(run(slow, 0, 1500 + 2800, 100).fired, false, 'warm-up plus under 3 s');
  assert.equal(run(slow, 4300, 400, 100).fired, true, 'past 3 s of slow drawing');
  assert.equal(slow.fired, true);
  assert.equal(slow.frame(99_000), false, 'once only');
  // The warm-up's slow frames (shaders compiling) don't count.
  const warm = new FrameWatch(opts);
  assert.equal(run(warm, 0, 1400, 700).fired, false);
  assert.equal(run(warm, 1400, 10_000, 16).fired, false);
});

test('an idle office is not a slow one: the time between runs never counts, and slow runs add up', () => {
  const opts = { slowMs: 50, spanMs: 3000, warmupMs: 0, stallMs: 250 };
  const w = new FrameWatch(opts);
  // Fast runs a minute apart (the camera turned now and then): never slow.
  let t = 0;
  for (let i = 0; i < 10; i++) {
    t = run(w, t, 500, 16).end;
    w.pause();
    t += 60_000;
  }
  assert.equal(w.fired, false);
  // Short slow runs (100 ms frames, 1 s each) with pauses between: they add up to 3 s, then it fires.
  const s = new FrameWatch(opts);
  t = 0;
  const fired: boolean[] = [];
  for (let i = 0; i < 4; i++) {
    const r = run(s, t, 1000, 100);
    fired.push(r.fired);
    s.pause();
    t = r.end + 30_000;
  }
  assert.deepEqual(fired, [false, false, true, false]);
  // A slow patch amid fast drawing that's gone by the time 3 s are counted: never.
  const m = new FrameWatch(opts);
  t = run(m, 0, 1000, 100).end;
  assert.equal(run(m, t, 10_000, 16).fired, false);
});

test('the page held up once mid-run (a lid shut, a confirm left open) is not slow drawing, but a frame a second still is', () => {
  assert.equal(FRAME_WATCH.stallMs, 250);
  // Past the warm-up, smooth frames, then one gap of 3 to 5 s inside the same run, then smooth again: never.
  for (const gap of [3000, 3200, 5000]) {
    const w = new FrameWatch();
    let t = run(w, 0, 1600, 16).end;
    w.pause();
    t = run(w, t + 10_000, 48, 16).end;
    assert.equal(w.frame(t + gap), false, `a ${gap} ms gap`);
    assert.equal(run(w, t + gap, 5000, 16).fired, false, `and smooth after the ${gap} ms gap`);
  }
  // A computer drawing a frame a second: each counts as a long one, and it fires after about 3 s of them.
  const crawl = new FrameWatch();
  assert.equal(run(crawl, 0, 30_000, 1000).fired, true);
});

/** A canvas that gives only the contexts in `has` (and lets go of them). */
const canvasWith = (...has: string[]) => ({ getContext: (k: string) => (has.includes(k) ? { getExtension: () => ({ loseContext() {} }) } : null) }) as unknown as HTMLCanvasElement;

test('WebGL 1 alone is no WebGL to the 3D view: three.js draws only with WebGL 2 since r163', () => {
  assert.equal(webglAvailable(canvasWith('webgl2', 'webgl')), true);
  assert.equal(webglAvailable(canvasWith('webgl2')), true);
  assert.equal(webglAvailable(canvasWith('webgl')), false, 'WebGL 2 off or blocklisted, WebGL 1 still on');
  assert.equal(webglAvailable(canvasWith()), false);
  assert.equal(webglAvailable({ getContext: () => { throw new Error('nope'); } } as unknown as HTMLCanvasElement), false);
  // A renderer that can't be made after all (the probe passed, the context didn't): the notice and the 2D Office view, never a stuck loading screen.
  const page = read('src/client/office3d.ts');
  assert.match(page, /try \{\n    return officeRenderer\(canvas, cam, /);
  assert.match(page, /\} catch \{\n    cam\.dispose\(\);\n    showFallback\('no-webgl', floorNow\(\)\);/);
  assert.match(page, /const view = newRenderer\(\) \?\? \(await new Promise<never>\(\(\) => \{\}\)\);/);
});

test("the camera's fit sees the whole floor, the back office's rows included", () => {
  assert.deepEqual(floorBounds(0), { minX: FLOOR.minX, maxX: FLOOR.maxX, minZ: FLOOR.minZ, maxZ: FLOOR.maxZ });
  assert.equal(floorBounds(2).minZ, wingMinZ(2));
  assert.ok(floorBounds(2).minZ < floorBounds(0).minZ, 'built out north');
  assert.deepEqual(centreOf(floorBounds(0)), { x: 0, z: 0 });
  const b = floorBounds(0);
  const wide = fitDistance(b, 42, 16 / 9), tall = fitDistance(b, 42, 9 / 16);
  // The floor's round (its corners) inside the narrower field of view.
  const radius = Math.hypot(36, 26) / 2;
  assert.ok(wide > radius, 'far enough back to see the corners');
  assert.ok(tall > wide, 'a narrow window stands further back');
  assert.ok(fitDistance(floorBounds(2), 42, 16 / 9) > wide, 'a bigger floor, further back');
  const l = zoomLimits(b, 42, 16 / 9);
  assert.ok(l.min < wide && wide < l.max, 'the fit is within the zoom limits');
});

/** Its lines, as `wc -l` counts them (tests/size.test.ts). */
function linesOf(file: string): number {
  const text = readFileSync(path.join(root, file), 'utf8');
  if (!text) return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

test("the 3D view stays lean: each of its files at most 300 lines, 2000 in all", () => {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'src/client'], { cwd: root, encoding: 'utf8' });
  const files = [...new Set(out.split('\0'))].filter((f) => /^src\/client\/office3d(\.|\/)/.test(f) && /\.(ts|css|html)$/.test(f) && existsSync(path.join(root, f)));
  assert.ok(files.includes('src/client/office3d.ts') && files.includes('src/client/office3d/fallback.ts'), `found ${files.join(', ')}`);
  let total = 0;
  for (const f of files) {
    const n = linesOf(f);
    total += n;
    // The page's inline loading screen is the same block as every flat page's, so the HTML isn't counted per file.
    if (!f.endsWith('.html')) assert.ok(n <= 300, `${f} has ${n} lines (at most 300): split it`);
  }
  assert.ok(total <= 2000, `the 3D view has ${total} lines in all (at most 2000)`);
});

test('what the 3D view added outside office3d/ stays small, and the 2D Office view gave up more than it took', () => {
  // The modules both views share since the 3D view came (moved out of pixel.ts, not copied), and its route.
  const ceilings: Record<string, number> = {
    'src/client/shared/office-actions.ts': 120,
    'src/client/pixel/tips.ts': 80,
    'src/server/http/routes/office3d.ts': 20,
    'scripts/office3d-shots.mjs': 200,
    // pixel.ts was 496 lines before the 3D view: its ⋯ View in 3D came with the boards' actions and the hover cards moved out.
    'src/client/pixel.ts': 496,
  };
  for (const [f, max] of Object.entries(ceilings)) {
    assert.ok(existsSync(path.join(root, f)), `${f} is there`);
    const n = linesOf(f);
    assert.ok(n <= max, `${f} has ${n} lines (at most ${max})`);
  }
});
