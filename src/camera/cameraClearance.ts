// Chase camera terrain clearance (SPEC 2.7 / SPEC_TOUGE_COURSE 3.6). Pure TS (no three.js): the camera
// keeps minClearance above the road / ground under it and around it, and the sight line from the camera to
// the car stays above the ground at every sample; a lift larger than maxLift pulls the camera in toward
// the car instead (it never climbs far up a cut slope or swings round into the mountain).
import { CAMERA } from '../config/camera';

/** Ground / road height under (x, z), or null where there is none. */
export type HeightFn = (x: number, z: number) => number | null;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type ClearanceConfig = typeof CAMERA.clearance;

/** Lowest camera height at (x, z) that clears the ground around it and the sight line to `tx, ty, tz`. */
function minHeight(x: number, z: number, tx: number, ty: number, tz: number, surface: HeightFn | null, ground: HeightFn | null, minClear: number, cfg: ClearanceConfig): number {
  let y = -Infinity;
  const sy = surface?.(x, z) ?? null;
  if (sy !== null) y = sy + minClear;
  if (!ground) return y;
  // the ground around the camera (near plane / a slope beside it)
  const r = cfg.RING;
  for (let k = 0; k <= 4; k++) {
    const a = (k * Math.PI) / 2;
    const g = ground(k === 4 ? x : x + Math.cos(a) * r, k === 4 ? z : z + Math.sin(a) * r);
    if (g !== null) y = Math.max(y, g + minClear);
  }
  // sight line: at fraction t (car → camera) the line is at ty + (Y − ty)·t ≥ ground + LOS_MARGIN
  const n = cfg.LOS_SAMPLES;
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const g = ground(tx + (x - tx) * t, tz + (z - tz) * t);
    if (g !== null) y = Math.max(y, ty + (g + cfg.LOS_MARGIN - ty) / t);
  }
  return y;
}

/**
 * Move `cam` (in place) so that it clears the road / ground and sees the car (`car` = car origin on the road).
 * surface: road (or ground off the road) under the camera point; ground: terrain only (null on city courses).
 */
export function clearCamera(cam: Vec3Like, car: Vec3Like, surface: HeightFn | null, ground: HeightFn | null, minClear: number, cfg: ClearanceConfig = CAMERA.clearance): void {
  if (!surface && !ground) return;
  const tx = car.x;
  const ty = car.y + cfg.LOS_TARGET_HEIGHT;
  const tz = car.z;
  const y0 = cam.y;
  let x = cam.x;
  let z = cam.z;
  let y = Math.max(y0, minHeight(x, z, tx, ty, tz, surface, ground, minClear, cfg));
  if (ground) {
    for (const k of cfg.PULL_STEPS) {
      if (y - y0 <= cfg.MAX_LIFT) break;
      x = tx + (cam.x - tx) * k;
      z = tz + (cam.z - tz) * k;
      y = Math.max(y0, minHeight(x, z, tx, ty, tz, surface, ground, minClear, cfg));
    }
  }
  cam.x = x;
  cam.y = y;
  cam.z = z;
}
