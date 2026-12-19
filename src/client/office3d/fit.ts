// Fitting the floor in the 3D view's camera (office3d/camera.ts): a floor's extent, how far back the
// camera stands to see all of it, and the limits of zooming in and out. Pure arithmetic in metres, no three.js.

import { FLOOR, wingMinZ } from '../../shared/layout';

/** A floor's extent on the ground, in metres (shared/layout.ts: x east, z south). */
export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A floor's extent, built out `level` rows (the back office goes north through the old north wall). */
export const floorBounds = (level: number): Bounds => ({ minX: FLOOR.minX, maxX: FLOOR.maxX, minZ: wingMinZ(level), maxZ: FLOOR.maxZ });

export const centreOf = (b: Bounds) => ({ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 });

/**
 * How far from the floor's middle the camera stands so the whole floor shows, whichever way it's turned:
 * the floor's round (its corners, with `margin` to spare) inside the narrower of the two fields of view.
 * `fovDeg` is the vertical field of view, `aspect` width over height.
 */
export function fitDistance(b: Bounds, fovDeg: number, aspect: number, margin = 1.08): number {
  const radius = (Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2) * margin;
  const v = (fovDeg * Math.PI) / 180;
  const hz = 2 * Math.atan(Math.tan(v / 2) * Math.max(0.1, aspect));
  return radius / Math.sin(Math.min(v, hz) / 2);
}

/** How close and how far the camera may go for `b`: a desk filling the view, to the floor small in the middle. */
export function zoomLimits(b: Bounds, fovDeg: number, aspect: number): { min: number; max: number } {
  const fit = fitDistance(b, fovDeg, aspect);
  return { min: 4, max: Math.max(8, fit * 2) };
}
