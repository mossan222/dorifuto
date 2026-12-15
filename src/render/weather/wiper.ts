// v1.7 wiper timing (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.3 R-4): pure reference of what the windshield shader
// computes (render/fx/Windshield.ts ports the same formulas to GLSL). One cycle: out 0 → SWEEP (eased), back
// SWEEP → 0 (eased), rest. wipeAge(θ, t): seconds since the blade last passed angle θ — the drops reappear
// where it is old enough, so the glass fills again from the spots wiped first.
import { WIPER } from '../../config/weather';

export interface WiperConfig {
  PERIOD: number;
  OUT: number;
  BACK: number;
  SWEEP_DEG: number;
}

/** smoothstep ease 3u² − 2u³ on 0..1. */
export function ease(u: number): number {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
}

/** Inverse of ease on 0..1. */
export function easeInv(y: number): number {
  const x = Math.min(1, Math.max(0, y));
  return 0.5 - Math.sin(Math.asin(1 - 2 * x) / 3);
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Blade angle (deg, 0 = rest) at time t (s). */
export function wiperAngle(t: number, c: WiperConfig = WIPER): number {
  const p = mod(t, c.PERIOD);
  if (p < c.OUT) return c.SWEEP_DEG * ease(p / c.OUT);
  if (p < c.OUT + c.BACK) return c.SWEEP_DEG * (1 - ease((p - c.OUT) / c.BACK));
  return 0;
}

/**
 * Seconds since the blade last passed angle theta (deg) at time t; Infinity outside the swept range (never
 * wiped). Within a cycle it passes theta once on the way out and once on the way back.
 */
export function wipeAge(theta: number, t: number, c: WiperConfig = WIPER): number {
  if (!(theta >= 0 && theta <= c.SWEEP_DEG)) return Infinity;
  const k = theta / c.SWEEP_DEG;
  const t1 = c.OUT * easeInv(k);
  const t2 = c.OUT + c.BACK * easeInv(1 - k);
  const p = mod(t, c.PERIOD);
  if (p >= t2) return p - t2;
  if (p >= t1) return p - t1;
  return p + (c.PERIOD - t2);
}

/** Number of blade turnarounds (at the top of the sweep and back at rest) in (t0, t1] — the squeak SE. */
export function wiperTurns(t0: number, t1: number, c: WiperConfig = WIPER): number {
  if (!(t1 > t0)) return 0;
  const count = (marker: number) => Math.floor((t1 - marker) / c.PERIOD) - Math.floor((t0 - marker) / c.PERIOD);
  return count(c.OUT) + count(c.OUT + c.BACK);
}
