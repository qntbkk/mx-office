// The 3D view (/office3d): the project's floor in three dimensions, beside the 2D Office view. It's reached
// from the 2D Office view's ⋯ View in 3D, and Back to 2D goes back there (office3d/notice.ts); its top bar is
// the 2D Office view's shape. three.js is loaded by this page alone (office3d/, tests/client-structure.test.ts).
// Every worker is a figure at its desk in its status colour, its name over its head; clicking one, a desk
// or a thing about the room does what it does on the 2D Office view, and Tab reaches a list of them all.
// It draws only when something changed, so an idle office costs the graphics card nothing; without WebGL,
// with less motion asked for, or too slow to draw (office3d/fallback.ts), it says so and opens the 2D
// Office view of the same floor instead. Like the other flat views, you're in the office without standing
// anywhere in it (PeerInfo.lite).

import { store } from './state';
import { lastFloor } from './state/persist';
import { $, h, toast } from './ui/dom';
import { flatSession } from './shared/session';
import { workerActions } from './shared/workers';
import { officeActions } from './shared/office-actions';
import { floorPicker } from './shared/floors';
import { askedFloor, followFloor, leaveForHome } from './shared/address';
import { renderTitle } from './shared/title';
import { flatMenu } from './shared/flatmenu';
import { waitingInOrder } from './nextup';
import { summaryLine } from './ui/summary';
import { colorThemes } from './ui/colortheme';
import { portalBar } from './ui/portal/topbar';
import { officeUrl, returnToProjectButton } from './ui/viewpick';
import { menuItem, openDropdown, type HudAction } from './ui/menu';
import type { Modal } from './ui/dom';
import { floorLoading } from './ui/loading/floor';
import { goToSettings } from './ui/settings/flat';
import { closeMenu, officeKeys, openWorkerMenu } from './pixel/hud';
import { hotspots, type Hotspot } from './pixel/hotspots';
import { frameFor } from './pixel/frame';
import { deskTip, hotspotTip, workerTip } from './pixel/tips';
import { refreshRoster } from './pixel/teams';
import { routerMessage, routerSpot, startRouter } from './pixel/router-room';
import './pixel/game.css';
import { floorPalette } from '../shared/floors';
import { wingLevel } from '../shared/layout';
import { fallbackOff, fallbackReason, webglAvailable } from './office3d/fallback';
import { backTo2dButton, showFallback } from './office3d/notice';
import { floorBounds } from './office3d/fit';
import { officeCamera } from './office3d/camera';
import { disposeTree, officeRenderer } from './office3d/renderer';
import { scenePlan } from './office3d/plan';
import { buildScene, type OfficeScene } from './office3d/build';
import { officePeople } from './office3d/people';
import { officeLabels } from './office3d/labels';
import { officeList } from './office3d/list';
import { officePointer, type Picked } from './office3d/pointer';
import './shared/perfwatch-on';

// No floor to open (or an old ?home link): the home page, where you pick one.
if (leaveForHome()) await new Promise(() => {});
const floorNow = () => store.floor ?? askedFloor ?? lastFloor();
// Nothing to draw with, or less motion asked for: the 2D Office view of the same floor, after a word why.
const off = fallbackOff(location.search);
const before = fallbackReason({ webgl: webglAvailable(), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, off });
if (before) {
  showFallback(before, floorNow());
  await new Promise(() => {});
}

colorThemes($('theme'), undefined, () => background());
// Back to 2D (the 2D Office view of this project) and Return to Project (its 1D view), as on the 2D Office view.
$('view-pick').replaceWith(backTo2dButton(() => store.floor), returnToProjectButton(() => store.floor));

const session = flatSession('/office3d', (id) => workers.open(id), (msg) => {
  // The floor's team changed (hired, benched, renamed): the hover cards' roles with it (pixel/teams.ts).
  if (msg.t === 'roster.changed' && msg.floor === store.floor) void refreshRoster(store.floor);
  // Jeff's judgements, for his card (pixel/router-room.ts).
  routerMessage(msg);
});
const { net } = session;
// Changing floor: the overlay with how far the page is (ui/loading/).
const loading = floorLoading(net, () => ['summary']);
const workers = workerActions(net);
const { boardActions, showMeeting, hotspotActions } = officeActions(net, workers);
floorPicker(net);
// The address follows the floor (?floor=), for bookmarks and links that open it straight away.
followFloor();
const stage = $('stage');

// ---- Drawing ------------------------------------------------------------------------------------------------
const canvas = $('office3d') as HTMLCanvasElement;
const cam = officeCamera(canvas, () => view.requestRender());
/** The drawing, or none when the browser won't give one after all (WebGL 2 refused, too many contexts): the notice and the 2D Office view then. */
function newRenderer() {
  try {
    return officeRenderer(canvas, cam, (why) => showFallback(why, floorNow()), !off);
  } catch {
    cam.dispose();
    showFallback('no-webgl', floorNow());
    return undefined;
  }
}
const view = newRenderer() ?? (await new Promise<never>(() => {}));
let floor: OfficeScene | undefined;
/** What the floor was built for (the floor, its rows, its palette, its name), and what the camera was fitted to. */
let built = '';
let fitted = '';

/** Round the floor, the theme's (--px-void in pixel/game.css). */
function background() {
  view.setBackground(getComputedStyle(document.body).getPropertyValue('--px-void').trim() || '#0d1828');
}

/** The floor again (office3d/plan.ts, build.ts), in its palette, built out as far as its plan says and with its name, when any of that changed; fitted when it's another floor. */
function rebuild() {
  const level = wingLevel(store.floorPlan.wing);
  const info = store.currentFloor();
  const palette = info?.palette ?? 0;
  const name = info?.name ?? '';
  const key = `${store.floor}:${level}:${palette}:${name}`;
  if (floor && built === key) return;
  built = key;
  if (floor) disposeTree(floor.root);
  floor = buildScene(scenePlan(level, floorPalette(palette), name));
  view.scene.add(floor.root);
  if (`${store.floor}:${level}` !== fitted) {
    fitted = `${store.floor}:${level}`;
    cam.fit(floorBounds(level));
  }
  view.requestRender();
}

function resize() {
  view.resize(stage.clientWidth, stage.clientHeight);
}
new ResizeObserver(resize).observe(stage);
// The walls between the camera and the room cut down to a stub, for wherever it's turned to (office3d/blocks.ts).
view.beforeFrame(() => floor?.cut(cam.camera.position));
store.on('floorPlan', rebuild);
store.on('floors', rebuild);
store.on('floor', rebuild);
// Leaving the page: everything the drawing holds let go of at once; back to it from the browser's history, drawn afresh.
addEventListener('pagehide', () => view.dispose());
addEventListener('pageshow', (e) => e.persisted && location.reload());

// ---- The people, and pointing at them and at everything else -------------------------------------------------
const people = officePeople();
view.scene.add(people.root);
const labels = officeLabels($('o3d-labels'), (id) => workers.open(id));
/** The things about the room and what they do, as the 2D Office view has them: Jeff's desk, then the rest (pixel/router-room.ts, hotspots.ts, shared/office-actions.ts). */
const things = (): Hotspot[] => {
  const f = frameFor(store.floorPlan.wing);
  return [routerSpot(f, stage), ...hotspots(f, hotspotActions())];
};
const useSpot = (s: Hotspot) => (s.run ? s.run() : toast(`${s.title}: ${s.sub()}`));
const spotOf = (p: Picked) => (p.kind === 'hotspot' ? things().find((t) => t.id === p.id) : undefined);
/** Who's there: the worker picked, or at the desk or kiosk picked (a board agent once it's hired). */
const workerOf = (p: Picked) => (p.kind === 'worker' ? store.workers.get(p.id) : store.workerAtDesk(p.id));
/** What a click does, as on the 2D Office view: a worker's terminal, new work at a free desk, a thing's window. */
function use(p: Picked) {
  const s = spotOf(p);
  if (s) return useSpot(s);
  const w = workerOf(p);
  if (w) workers.open(w.id);
  else if (p.kind === 'desk') workers.send('✨ New task', {}, undefined, p.id);
}
function tipFor(p: Picked): HTMLElement[] | null {
  const s = spotOf(p), w = !s && workerOf(p);
  return s ? hotspotTip(s) : w ? workerTip(w) : p.kind === 'desk' ? deskTip(p.id) : null;
}
const menu = (id: string, x: number, y: number, closed?: () => void) => openWorkerMenu(stage, id, x, y, workers, closed);
const pointer = officePointer({ canvas, stage, tip: $('px-tip'), cam, layers: () => ({ people: people.root, scene: floor }), use, tipFor, menu, hover: (id) => labels.mark(id) });
// Who's here and what's in the room, for a keyboard or a screen reader (office3d/list.ts).
const list = officeList($('o3d-people'), $('o3d-things'), {
  open: (id) => workers.open(id),
  menu: (id, at, closed) => {
    const r = stage.getBoundingClientRect(), b = at.getBoundingClientRect();
    menu(id, b.left - r.left + 24, b.bottom - r.top, closed);
  },
  focus: (id) => labels.mark(id),
  use: useSpot,
});
/** The figures, their names and the list brought up to date: only who changed, never the scene built again. */
function syncPeople() {
  if (people.sync(store.workers.values(), wingLevel(store.floorPlan.wing), performance.now())) view.requestRender();
  labels.sync(store.workers.values());
  list.sync(store.workers.values(), things());
}
store.on('workers', syncPeople);
store.on('floorPlan', syncPeople);
// Someone walking to another seat keeps the frames coming until they're there; the names follow every frame drawn.
view.beforeFrame(() => {
  if (people.step(performance.now())) view.requestRender();
  labels.place(cam.camera, people.heads(), stage.clientWidth, stage.clientHeight);
});

// ---- The toolbar ---------------------------------------------------------------------------------------------
const fit = () => cam.fit(floorBounds(wingLevel(store.floorPlan.wing)));
$('px-zoom-in').addEventListener('click', () => cam.zoom(1));
$('px-zoom-out').addEventListener('click', () => cam.zoom(-1));
$('px-zoom-fit').addEventListener('click', fit);

/** The project in a line on the toolbar (ui/summary.ts): its stage, who's working, who needs you. */
async function renderSummary() {
  $('px-summary').textContent = store.floor ? await summaryLine(store.floor) : '';
}
store.on('floor', () => {
  const f = store.floor;
  void renderSummary().then(() => loading.done('summary', f));
  void refreshRoster(f);
});
setInterval(() => void renderSummary(), 60_000);
store.on('workers', () => renderTitle());

/** N: whoever's waited longest on you, their terminal open and the camera slid over to them. */
function nextWaiting() {
  const w = waitingInOrder(store.workers.values())[0];
  if (!w) return toast('Nobody is waiting on you ✨');
  const at = people.at(w.id);
  if (at) cam.focus(at.x, at.z);
  workers.open(w.id);
}

// ---- Keys: the arrows move, Q and E turn, + − zoom, 0 fits ---------------------------------------------------
addEventListener('keydown', (e) => {
  if (!officeKeys(e) || e.ctrlKey) return;
  const step = 60;
  const keys: Record<string, () => void> = {
    n: nextWaiting,
    q: () => cam.orbit(1),
    e: () => cam.orbit(-1),
    '+': () => cam.zoom(1),
    '=': () => cam.zoom(1),
    '-': () => cam.zoom(-1),
    '0': fit,
    ArrowLeft: () => cam.pan(step, 0),
    ArrowRight: () => cam.pan(-step, 0),
    ArrowUp: () => cam.pan(0, step),
    ArrowDown: () => cam.pan(0, -step),
    Escape: () => (more?.close(), closeMenu()),
  };
  const run = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!run) return;
  e.preventDefault();
  run();
});

// ---- The toolbar's ⋯: the next one waiting, fitting the floor, Back to 2D, and the keys -------------------------
let more: Modal | null = null;
const moreBtn = $('px-more');
moreBtn.addEventListener('click', () => {
  if (more) return more.close();
  const items: HudAction[] = [
    { id: 'waiting', icon: '🙋', label: 'Next agent waiting on you', section: 'Open', key: 'N', run: nextWaiting },
    { id: 'fit', icon: '🔍', label: 'Fit the whole floor', section: 'Open', key: '0', run: fit },
    { id: 'view2d', icon: '🗺️', label: 'Back to 2D', section: 'Open', run: () => location.assign(officeUrl(store.floor)) },
  ];
  const close = () => more?.close();
  const keys = h('p.menu-foot.px-keys', { 'aria-label': 'Keys' }, ...([['Click', 'open'], ['Right-click', 'menu'], ['Tab', 'list'], ['Drag', 'turn'], ['Right-drag', 'move'], ['+ −', 'zoom'], ['← →', 'move'], ['Q E', 'turn']] as const).map(([k, what]) => h('span', {}, h('kbd', {}, k), ` ${what}`)));
  const el = h('div.hud-menu.flat-menu.px-more-menu', { role: 'menu', 'aria-label': 'More' }, h('div.menu-col', {}, ...items.map((a) => h('div.menu-row', {}, menuItem(a, close)))), keys);
  more = openDropdown(moreBtn, el, () => (more = null));
});

// The ☰: the project's windows, the office's settings and the docs (shared/flatmenu.ts).
flatMenu($('menu'), { net, boardActions, openWorker: workers.open, meeting: showMeeting, nextWaiting, nKey: true, settings: () => goToSettings(session) });

// ---- In ------------------------------------------------------------------------------------------------------
session.bellBefore($('to-home'));
portalBar({ settings: () => goToSettings(session) }); // the Portal themes' top bar (ui/portal/)
session.start();
startRouter(() => store.floor);
background();
resize();
rebuild();
syncPeople();

// Debug handle for quick checks from the console and headless screenshots: ready() once the floor is in and drawn.
(window as any).__office3d = { store, net, view, cam, people, pick: pointer.pick, ready: () => !!store.floor && !!floor };
