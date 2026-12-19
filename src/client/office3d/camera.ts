// The 3D view's camera: looking down on the floor from the south-east, turned, moved and zoomed with the
// mouse (drag to turn, right-drag or Shift-drag to move, the wheel to zoom), a finger or the keys, and
// fitted to the whole floor (office3d/fit.ts). Every change asks for one more frame (`onChange`); the
// easing after a drag keeps asking until it settles, then the drawing stops.

import { MathUtils, MOUSE, PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { centreOf, fitDistance, zoomLimits, type Bounds } from './fit';

const FOV = 42;
/** How the camera looks at the floor when fitted: from the south, a little east, about 50° down, the east wall (its TV and services board) still standing. */
const FIT_DIR = { x: 0.3, y: 1.1, z: 0.9 };

export interface OfficeCamera {
  camera: PerspectiveCamera;
  /** Whether the last pointer press moved the camera (a drag, not a click). */
  dragged(): boolean;
  /** Moves the controls' easing on a frame: true while it's still moving. */
  update(): boolean;
  /** The whole of `b` in view, from the usual side. */
  fit(b: Bounds): void;
  zoom(dir: 1 | -1): void;
  /** Moves across the floor by (dx, dy) screen pixels. */
  pan(dx: number, dy: number): void;
  /** Turns round the floor's middle, a step left (1) or right (-1). */
  orbit(dir: 1 | -1): void;
  /** Slides across the floor to look at (x, z), from the same angle and distance (N: whoever's waiting on you). */
  focus(x: number, z: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function officeCamera(canvas: HTMLCanvasElement, onChange: () => void): OfficeCamera {
  const camera = new PerspectiveCamera(FOV, 1, 0.5, 400);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  // Moving slides across the floor rather than up the screen, and the camera never goes under the floor.
  controls.screenSpacePanning = false;
  controls.maxPolarAngle = MathUtils.degToRad(82);
  controls.minPolarAngle = MathUtils.degToRad(8);
  controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
  controls.addEventListener('change', onChange);

  let bounds: Bounds | undefined;
  let aspect = 1;
  // A drag is more than a few pixels between the press and the release.
  let down: { x: number; y: number } | undefined;
  let moved = false;
  const onDown = (e: PointerEvent) => ((down = { x: e.clientX, y: e.clientY }), (moved = false));
  const onMove = (e: PointerEvent) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) moved = true;
  };
  const onUp = () => (down = undefined);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);

  function limits() {
    if (!bounds) return;
    const l = zoomLimits(bounds, FOV, aspect);
    controls.minDistance = l.min;
    controls.maxDistance = l.max;
  }

  return {
    camera,
    dragged: () => moved,
    update: () => controls.update(),
    fit(b) {
      bounds = b;
      limits();
      const c = centreOf(b);
      const d = fitDistance(b, FOV, aspect);
      const len = Math.hypot(FIT_DIR.x, FIT_DIR.y, FIT_DIR.z);
      controls.target.set(c.x, 0, c.z);
      camera.position.set(c.x + (FIT_DIR.x / len) * d, (FIT_DIR.y / len) * d, c.z + (FIT_DIR.z / len) * d);
      camera.lookAt(controls.target);
      controls.update();
      onChange();
    },
    // OrbitControls' dollyIn(s) multiplies the distance by s (its wheel zooms in with s under 1): in is closer, so 1 / 1.25.
    zoom: (dir) => controls.dollyIn(dir > 0 ? 1 / 1.25 : 1.25),
    pan: (dx, dy) => controls.pan(dx, dy),
    orbit: (dir) => controls.rotateLeft(dir * MathUtils.degToRad(15)),
    focus(x, z) {
      const dx = x - controls.target.x, dz = z - controls.target.z;
      controls.target.set(x, 0, z);
      camera.position.x += dx;
      camera.position.z += dz;
      controls.update();
      onChange();
    },
    resize(width, height) {
      aspect = width / Math.max(1, height);
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      limits();
      onChange();
    },
    dispose() {
      controls.removeEventListener('change', onChange);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
    },
  };
}
