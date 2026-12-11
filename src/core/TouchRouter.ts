// Multi-touch routing for the on-screen controls (SPEC 3.8). Pure TS (no DOM): the UI forwards
// pointer events here by pointerId, so "steer with the left thumb while holding / releasing DRIFT with
// the right" is just two independent entries. Steer pointers can slide across the pad: the side of the
// pad centre they are on decides left / right (a small dead zone in the middle is neutral).
import { TOUCH } from '../config/touch';

export type TouchZone = 'steer' | 'drift' | 'brake';

interface Tracked {
  zone: TouchZone;
  /** Steer only: −1 left, 0 neutral, +1 right. */
  dir: -1 | 0 | 1;
}

function steerDir(xFrac: number, deadzone: number): -1 | 0 | 1 {
  const off = xFrac - 0.5;
  if (Math.abs(off) <= deadzone) return 0;
  return off < 0 ? -1 : 1;
}

export class TouchRouter {
  left = false;
  right = false;
  drift = false;
  brake = false;
  private pointers = new Map<number, Tracked>();

  constructor(private deadzone: number = TOUCH.STEER_DEADZONE) {}

  /** Pointer pressed in a zone. xFrac: x within the zone (0 = left edge, 1 = right edge; steer only). */
  down(id: number, zone: TouchZone, xFrac = 0.5): void {
    this.pointers.set(id, { zone, dir: zone === 'steer' ? steerDir(xFrac, this.deadzone) : 0 });
    this.recompute();
  }

  /** Pointer moved (only steer pointers react; others stay held until up). */
  move(id: number, xFrac: number): void {
    const p = this.pointers.get(id);
    if (!p || p.zone !== 'steer') return;
    const dir = steerDir(xFrac, this.deadzone);
    if (dir === p.dir) return;
    p.dir = dir;
    this.recompute();
  }

  /** Pointer released or cancelled. Unknown ids are ignored. */
  up(id: number): void {
    if (this.pointers.delete(id)) this.recompute();
  }

  has(id: number): boolean {
    return this.pointers.has(id);
  }

  /** Forget every pointer (pointercancel storms, blur, retry, state changes). */
  reset(): void {
    this.pointers.clear();
    this.recompute();
  }

  get count(): number {
    return this.pointers.size;
  }

  private recompute(): void {
    let l = false;
    let r = false;
    let d = false;
    let b = false;
    for (const p of this.pointers.values()) {
      if (p.zone === 'drift') d = true;
      else if (p.zone === 'brake') b = true;
      else if (p.dir < 0) l = true;
      else if (p.dir > 0) r = true;
    }
    this.left = l;
    this.right = r;
    this.drift = d;
    this.brake = b;
  }
}

/**
 * Tap-to-retry while WRECKED (SPEC 3.8 / 11.6): only a pointer pressed *after* arming (and at least
 * `guard` seconds after it) retries, on its release. A finger held since the run (e.g. on DRIFT) that is
 * lifted after the crash does nothing. Times are in seconds (any clock).
 */
export class WreckTap {
  private armedAt = -1;
  private readonly ids = new Set<number>();

  constructor(private guard: number = TOUCH.WRECK_TAP_GUARD) {}

  get armed(): boolean {
    return this.armedAt >= 0;
  }

  arm(now: number): void {
    this.armedAt = now;
    this.ids.clear();
  }

  disarm(): void {
    this.armedAt = -1;
    this.ids.clear();
  }

  down(id: number, now: number): void {
    if (this.armedAt >= 0 && now - this.armedAt >= this.guard) this.ids.add(id);
  }

  /** @returns true when this release is a retry tap. */
  up(id: number): boolean {
    return this.armedAt >= 0 && this.ids.delete(id);
  }
}
