// When the 3D view (office3d.ts) hands over to the 2D Office view instead of drawing: no WebGL to draw
// with, less motion asked for, the drawing too slow (under 20 frames a second for about 3 s of drawing),
// or the graphics card taking the drawing away. Pure rules, no three.js, so the tests run them in Node.
// `?fallback=off` skips the speed and motion checks (a software renderer in a headless browser, say);
// nothing skips the WebGL one, since there's nothing to draw with then.

import { officeUrl } from '../ui/viewpick';

export type FallbackReason = 'no-webgl' | 'reduced-motion' | 'slow' | 'context-lost';

/** Why, in a line, on the notice before the 2D Office view opens. */
export const FALLBACK_WORDS: Record<FallbackReason, string> = {
  'no-webgl': "This browser can't draw in 3D here (WebGL 2 is off or not supported).",
  'reduced-motion': 'Your system asks for less motion, so the office opens in 2D.',
  slow: 'The 3D view was drawing too slowly on this computer.',
  'context-lost': 'The graphics card stopped drawing the 3D view.',
};

/** How long the notice shows before the 2D Office view opens by itself (ms). */
export const FALLBACK_DELAY_MS = 2500;

/** Whether the address turns the speed and motion checks off (`?fallback=off`). */
export const fallbackOff = (search: string): boolean => new URLSearchParams(search).get('fallback') === 'off';

/** Why the page shouldn't draw at all, before it starts; null when it can. */
export function fallbackReason(c: { webgl: boolean; reducedMotion: boolean; off: boolean }): FallbackReason | null {
  if (!c.webgl) return 'no-webgl';
  if (c.off) return null;
  return c.reducedMotion ? 'reduced-motion' : null;
}

/** Where the fallback goes: the 2D Office view of the same floor (`?floor=` kept), Home with none. */
export const fallbackUrl = (floor: string | null | undefined): string => officeUrl(floor);

/** Whether this browser gives a WebGL 2 context (a throwaway canvas, let go of at once): three.js has drawn with nothing else since r163, so WebGL 1 alone is none. */
export function webglAvailable(canvas: Pick<HTMLCanvasElement, 'getContext'> = document.createElement('canvas')): boolean {
  try {
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export interface FrameWatchOptions {
  /** A frame slower than this on average is under 20 fps (ms). */
  slowMs: number;
  /** For this much drawing time (ms). */
  spanMs: number;
  /** The first drawing time not counted: shaders compiling, the first upload (ms). */
  warmupMs: number;
  /** The most one gap between two frames counts for (ms): the page held up once (a lid shut, a confirm left open, a debugger) isn't slow drawing, while a frame a second still adds up. */
  stallMs: number;
}

export const FRAME_WATCH: FrameWatchOptions = { slowMs: 50, spanMs: 3000, warmupMs: 1500, stallMs: 250 };

/**
 * Watches how fast the 3D view draws. It only draws when something changed (the camera moving, someone
 * walking to a desk), so it's fed the frames of a continuous run and told when a run ends (`pause`): the
 * time between runs, an idle office, never counts as a slow frame. The runs add up, so a slow computer
 * is found over a few short turns of the camera too. Fires once.
 */
export class FrameWatch {
  private last: number | undefined;
  private warm = 0;
  private recent: number[] = [];
  private sum = 0;
  fired = false;

  constructor(private readonly o: FrameWatchOptions = FRAME_WATCH) {}

  /** A frame drawn at `now` (ms): true the once the drawing has been too slow for long enough. */
  frame(now: number): boolean {
    const last = this.last;
    this.last = now;
    if (last === undefined || this.fired) return false;
    const dt = Math.min(Math.max(0, now - last), this.o.stallMs);
    if (this.warm < this.o.warmupMs) {
      this.warm += dt;
      return false;
    }
    this.recent.push(dt);
    this.sum += dt;
    // Only the last `spanMs` of drawing.
    while (this.recent.length > 1 && this.sum - this.recent[0] >= this.o.spanMs) this.sum -= this.recent.shift()!;
    if (this.sum >= this.o.spanMs && this.sum / this.recent.length > this.o.slowMs) return (this.fired = true);
    return false;
  }

  /** The run ended (nothing more to draw, or the page hidden): the next frame starts a new one. */
  pause() {
    this.last = undefined;
  }
}
