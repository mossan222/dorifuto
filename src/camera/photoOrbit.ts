// Photo mode orbit (docs/SPEC_REPLAY_AND_PHOTO.md 3.2). Pure TS: azimuth / elevation / distance / FOV /
// look-point lift round the car, limited, with the shown values following the targets (TAU) so a shaky
// finger does not shake the picture. The guard (cameraGuard, pull mode) is applied by the caller.
import { PHOTO } from '../config/photo';
import { clamp, DEG, wrapPi } from '../physics/math2d';
import type { Vec3Like } from './cameraClearance';

export type OrbitConfig = typeof PHOTO.ORBIT;

interface OrbitValues {
  yaw: number; // rad, world azimuth of the camera seen from the car (0 = +Z side)
  pitch: number; // rad
  dist: number;
  fov: number; // deg
  lift: number; // m
}

export class PhotoOrbit {
  /** Targets (input). */
  readonly goal: OrbitValues = { yaw: 0, pitch: 0.3, dist: 7, fov: 60, lift: PHOTO.ORBIT.LIFT_DEFAULT };
  /** Shown values. */
  readonly cur: OrbitValues = { ...this.goal };
  private home: OrbitValues = { ...this.goal };

  constructor(private readonly cfg: OrbitConfig = PHOTO.ORBIT) {}

  /** Start from the current camera (no jump): its position seen from the look point, its FOV. */
  init(cam: Vec3Like, car: Vec3Like, fov: number): void {
    const lift = this.cfg.LIFT_DEFAULT;
    const dx = cam.x - car.x;
    const dy = cam.y - (car.y + lift);
    const dz = cam.z - car.z;
    const h = Math.hypot(dx, dz);
    const v: OrbitValues = {
      yaw: Math.atan2(dx, dz),
      pitch: Math.atan2(dy, Math.max(h, 1e-6)),
      dist: Math.hypot(h, dy),
      fov,
      lift,
    };
    this.clampValues(v);
    Object.assign(this.goal, v);
    Object.assign(this.cur, v);
    this.home = { ...v };
  }

  private clampValues(v: OrbitValues): void {
    const c = this.cfg;
    v.pitch = clamp(v.pitch, c.PITCH[0] * DEG, c.PITCH[1] * DEG);
    v.dist = clamp(v.dist, c.DIST[0], c.DIST[1]);
    v.fov = clamp(v.fov, c.FOV[0], c.FOV[1]);
    v.lift = clamp(v.lift, c.LIFT[0], c.LIFT[1]);
  }

  /** Drag (px): right → the camera goes round to the left of the picture, up → higher. */
  rotate(dxPx: number, dyPx: number): void {
    const k = this.cfg.DRAG_DEG_PER_PX * DEG;
    this.goal.yaw -= dxPx * k;
    this.goal.pitch += dyPx * k;
    this.clampValues(this.goal);
  }

  /** Mouse wheel (deltaY > 0: farther). */
  zoom(wheel: number): void {
    this.goal.dist *= Math.exp(wheel * this.cfg.WHEEL_K);
    this.clampValues(this.goal);
  }

  /** Pinch: fingers apart (scale > 1) → closer. */
  pinch(scale: number): void {
    if (scale > 0) this.goal.dist /= scale;
    this.clampValues(this.goal);
  }

  liftBy(m: number): void {
    this.goal.lift += m;
    this.clampValues(this.goal);
  }

  fovBy(deg: number): void {
    this.goal.fov += deg;
    this.clampValues(this.goal);
  }

  setFov(deg: number): void {
    this.goal.fov = deg;
    this.clampValues(this.goal);
  }

  /** Back to where the photo mode started. */
  reset(): void {
    Object.assign(this.goal, this.home);
  }

  update(dt: number): void {
    const a = this.cfg.TAU <= 0 ? 1 : 1 - Math.exp(-Math.max(0, dt) / this.cfg.TAU);
    const g = this.goal;
    const c = this.cur;
    c.yaw += wrapPi(g.yaw - c.yaw) * a;
    c.pitch += (g.pitch - c.pitch) * a;
    c.dist += (g.dist - c.dist) * a;
    c.fov += (g.fov - c.fov) * a;
    c.lift += (g.lift - c.lift) * a;
  }

  /** Look point (car + lift) and camera point of the shown values. */
  place(car: Vec3Like, look: Vec3Like, cam: Vec3Like): void {
    const c = this.cur;
    look.x = car.x;
    look.y = car.y + c.lift;
    look.z = car.z;
    const h = Math.cos(c.pitch) * c.dist;
    cam.x = look.x + Math.sin(c.yaw) * h;
    cam.y = look.y + Math.sin(c.pitch) * c.dist;
    cam.z = look.z + Math.cos(c.yaw) * h;
  }
}
