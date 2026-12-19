// Getting about the 3D view (src/client/office3d/): which way + and − zoom (camera.ts), what a click is for
// when a person and a thing's box are both under the pointer (pointer.ts pickOf, the 2D Office view's
// order), and the focus coming back to the list's button a window or a worker's menu was opened from
// (list.ts, pixel/hud.ts openWorkerMenu's onClose).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { officeCamera } from '../src/client/office3d/camera.js';
import { centreOf, floorBounds } from '../src/client/office3d/fit.js';
import { pickOf, type Picked } from '../src/client/office3d/pointer.js';

const root = path.join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');

/** Enough of a canvas for OrbitControls to hook into, in Node. */
function fakeCanvas(): HTMLCanvasElement {
  const quiet = { addEventListener() {}, removeEventListener() {} };
  return { ...quiet, style: {}, getRootNode: () => quiet, ownerDocument: quiet, clientWidth: 1600, clientHeight: 900 } as unknown as HTMLCanvasElement;
}

test('+ zooms in (the camera closer to what it looks at) and − zooms out, as on the 2D Office view', () => {
  const cam = officeCamera(fakeCanvas(), () => {});
  cam.resize(1600, 900);
  const b = floorBounds(0), c = centreOf(b);
  cam.fit(b);
  const dist = () => Math.hypot(cam.camera.position.x - c.x, cam.camera.position.y, cam.camera.position.z - c.z);
  const fitted = dist();
  cam.zoom(1);
  assert.ok(dist() < fitted, `zoom(1) comes closer (${dist()} from ${fitted})`);
  cam.zoom(-1);
  assert.ok(Math.abs(dist() - fitted) < 1e-6, 'zoom(-1) goes back out');
  cam.zoom(-1);
  assert.ok(dist() > fitted, 'and further out');
  cam.dispose();
});

test('a click is for the person under the pointer first, even behind a thing’s box; then the nearest thing; a desk last', () => {
  const ada: Picked = { kind: 'worker', id: 'w-ada' }, meeting: Picked = { kind: 'hotspot', id: 'meeting' }, gong: Picked = { kind: 'hotspot', id: 'gong' }, desk: Picked = { kind: 'desk', id: 'desk-1' };
  // Nearest first: the meeting table's box, then the agent seated behind it on its north side.
  assert.deepEqual(pickOf([meeting, ada]), ada);
  assert.deepEqual(pickOf([desk, undefined, ada, meeting]), ada);
  assert.deepEqual(pickOf([desk, meeting, gong]), meeting, 'no one there: the nearest thing');
  assert.deepEqual(pickOf([undefined, desk]), desk, 'a desk only when nothing else is');
  assert.equal(pickOf([undefined]), undefined);
  assert.equal(pickOf([]), undefined);
});

test('a window or menu opened from the 3D view’s list gives the focus back to that button when it closes', () => {
  const list = read('src/client/office3d/list.ts');
  // The opener's id, refocused as the list is now (it may have been built again while the window was open).
  assert.match(list, /onModalChange\(\(open\) => open \|\| refocus\(\)\);/);
  assert.match(list, /ul\.querySelector<HTMLElement>\(`\[data-id="\$\{CSS\.escape\(was\)\}"\]`\)\?\.focus\(\)/);
  assert.match(list, /onclick: \(\) => from\(w\.id, \(\) => a\.open\(w\.id\)\) \}/, 'a person: their terminal');
  assert.match(list, /onclick: \(\) => from\(t\.id, \(\) => a\.use\(t\)\) \}/, 'a thing: its window');
  assert.match(list, /from\(at, \(\) => a\.menu\(at, b, menuClosed\)\);/, 'Shift+F10: their menu');
  assert.match(list, /const menuClosed = \(\) => setTimeout\(\(\) => modalOpen\(\) \|\| refocus\(\)\);/, 'the menu gone (Esc, or a pick that opened no window): back now; else when its window closes');
  // The worker's menu tells whoever opened it that it went, however it went (Esc, a pick, a click elsewhere).
  const hud = read('src/client/pixel/hud.ts');
  assert.match(hud, /export function openWorkerMenu\(host: HTMLElement, id: string, x: number, y: number, actions: WorkerActions, onClose\?: \(\) => void\)/);
  assert.match(hud, /export function closeMenu\(\) \{\n  const was = menu, done = closed;\n  menu\?\.remove\(\);\n  menu = null;\n  closed = undefined;\n  if \(was\) done\?\.\(\);\n\}/);
  assert.match(read('src/client/office3d.ts'), /menu\(id, b\.left - r\.left \+ 24, b\.bottom - r\.top, closed\);/);
});
