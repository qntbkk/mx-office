// The 3D view's drawing: one WebGL renderer for the page, its scene and lights, drawn only when something
// changed (the camera moving or easing, the floor rebuilt, someone moving), so an idle office draws
// nothing at all. The pixel ratio is capped and there are no shadows, to keep laptops cool. How fast the
// frames come is watched (office3d/fallback.ts FrameWatch); too slow, or the drawing lost, hands over to
// the 2D Office view (`onFail`). Everything it made is let go of with `dispose`.

import { Color, HemisphereLight, DirectionalLight, InstancedMesh, Material, Mesh, Scene, Texture, WebGLRenderer, type Object3D } from 'three';
import { FrameWatch, type FallbackReason } from './fallback';
import type { OfficeCamera } from './camera';

/** The most device pixels a CSS pixel is drawn with. */
export const MAX_PIXEL_RATIO = 1.5;

export interface OfficeRenderer {
  scene: Scene;
  /** One more frame, soon (more asks before it comes are the same frame). */
  requestRender(): void;
  /** The canvas's size in CSS pixels. */
  resize(width: number, height: number): void;
  /** The background behind the floor (the theme's). */
  setBackground(css: string): void;
  /** Runs `fn` just before each frame is drawn (the walls cut down for where the camera is now). */
  beforeFrame(fn: () => void): void;
  dispose(): void;
}

/** Lets go of every geometry, material and texture under `root` (shared ones too: once is enough) and takes it out of its parent. */
export function disposeTree(root: Object3D) {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    for (const m of ([] as Material[]).concat(o.material)) {
      for (const v of Object.values(m)) if (v instanceof Texture) v.dispose();
      m.dispose();
    }
    if (o instanceof InstancedMesh) o.dispose();
  });
  root.removeFromParent();
}

export function officeRenderer(canvas: HTMLCanvasElement, cam: OfficeCamera, onFail: (why: FallbackReason) => void, watchSpeed = true): OfficeRenderer {
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  // Smoothed edges only where the pixels are big enough to show them; never wake a second graphics card.
  const renderer = new WebGLRenderer({ canvas, antialias: ratio < 1.5, powerPreference: 'default', alpha: false });
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = false;
  const scene = new Scene();
  const sky = new HemisphereLight(0xffffff, 0x8a7f72, 1.6);
  const sun = new DirectionalLight(0xffffff, 1.4);
  sun.position.set(12, 30, 18);
  scene.add(sky, sun);

  const watch = new FrameWatch();
  const before: (() => void)[] = [];
  let raf = 0;
  let gone = false;

  function frame(now: number) {
    raf = 0;
    if (gone) return;
    // The camera's easing asks for the next frame itself (its 'change'), while it's still moving.
    cam.update();
    for (const fn of before) fn();
    renderer.render(scene, cam.camera);
    if (watchSpeed && watch.frame(now)) return fail('slow');
    // Nothing asked for another: the run ends, and the time until the next one isn't a slow frame.
    if (!raf) watch.pause();
  }
  function requestRender() {
    if (!raf && !gone && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function fail(why: FallbackReason) {
    dispose();
    onFail(why);
  }
  const onLost = (e: Event) => {
    e.preventDefault();
    fail('context-lost');
  };
  const onVisible = () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
      watch.pause();
    } else requestRender();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  document.addEventListener('visibilitychange', onVisible);

  function dispose() {
    if (gone) return;
    gone = true;
    cancelAnimationFrame(raf);
    canvas.removeEventListener('webglcontextlost', onLost);
    document.removeEventListener('visibilitychange', onVisible);
    for (const child of [...scene.children]) disposeTree(child);
    cam.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return {
    scene,
    requestRender,
    resize(width, height) {
      renderer.setSize(Math.max(1, width), Math.max(1, height), false);
      cam.resize(width, height);
      requestRender();
    },
    setBackground(css) {
      try {
        scene.background = new Color(css);
      } catch {
        scene.background = new Color('#0d1828');
      }
      requestRender();
    },
    beforeFrame: (fn) => void before.push(fn),
    dispose,
  };
}
