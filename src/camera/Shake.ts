// Camera shake (SPEC 6.3): trauma model. offset = MAX_OFFSET·trauma²·noise(t·FREQ), rotation
// MAX_ROT·trauma²·noise; trauma decays in real time. No Three.js dependency (tests/shake.test.ts).
import { SHAKE } from '../config/fx';
import { clamp01, DEG } from '../physics/math2d';

/** Hash of an integer lattice point → [−1, 1]. */
function hash(i: number, ch: number): number {
  let h = (i * 374761393 + ch * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Smooth 1D value noise in [−1, 1] (channel = independent stream). */
export function noise1(t: number, ch: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  const a = hash(i, ch);
  return a + (hash(i + 1, ch) - a) * u;
}

export class Shake {
  trauma = 0;
  /** User setting `shake` (0..1), multiplies the result (SPEC 5.6 / 4-9). */
  intensity = 1;
  /** Camera-local offset (m) and rotation (rad) of this frame. */
  readonly offset = { x: 0, y: 0, z: 0 };
  readonly rot = { x: 0, y: 0, z: 0 };
  private t = 0;

  constructor(private cfg = SHAKE) {}

  add(amount: number): void {
    this.trauma = Math.min(1, this.trauma + Math.max(0, amount));
  }

  /** trauma ← max(trauma, min) (scraping, high-speed rumble). */
  floor(min: number): void {
    if (min > this.trauma) this.trauma = Math.min(1, min);
  }

  /** Trauma for the high-speed rumble at speed v (m/s). */
  speedFloor(v: number): number {
    const c = this.cfg;
    return c.SPEED_FLOOR * clamp01((v - c.SPEED_FROM) / c.SPEED_RANGE);
  }

  /** Advance in real time and compute this frame's offset / rotation. */
  update(realDt: number): void {
    const c = this.cfg;
    this.t += realDt;
    const k = this.trauma * this.trauma * this.intensity;
    const n = this.t * c.FREQ;
    const o = c.MAX_OFFSET * k;
    const r = c.MAX_ROT * DEG * k;
    this.offset.x = o * noise1(n, 1);
    this.offset.y = o * noise1(n, 2);
    this.offset.z = o * 0.5 * noise1(n, 3);
    this.rot.x = r * noise1(n, 4);
    this.rot.y = r * noise1(n, 5);
    this.rot.z = r * noise1(n, 6);
    this.trauma = Math.max(0, this.trauma - c.DECAY * realDt);
  }

  reset(): void {
    this.trauma = 0;
    this.t = 0;
    this.offset.x = this.offset.y = this.offset.z = 0;
    this.rot.x = this.rot.y = this.rot.z = 0;
  }
}
