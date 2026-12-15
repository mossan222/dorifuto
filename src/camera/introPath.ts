// Start intro camera path (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 3). Pure TS (no three.js).
// Path parameter q: 0..1 = the solo countdown (front mask → orbit → chase / cockpit), −1..0 = the room-race
// pre-roll. The car, traffic and bosozoku stand still during READY, so the path is checked once when the
// intro starts — 25 samples against the wall lines, the road / terrain (+ sight line) and nearby cars — the
// radius / height corrections are smoothed and the fixed path is replayed (no per-frame jitter).
import { INTRO } from '../config/introCam';
import { DECK } from '../config/highwayCity';
import { clamp, clamp01, DEG, lerp, smoothstep01 as S } from '../physics/math2d';
import type { Track, TrackFrame } from '../physics/track/Track';
import { clearCamera, type HeightFn } from './cameraClearance';

export type IntroKind = 'full' | 'short' | 'mp';
export type IntroTarget = 'chase' | 'cockpit';
export type IntroConfig = typeof INTRO;

/** Camera around the car: azimuth φ (deg from the nose), radius r, height h, look point (car-local), vFOV. */
export interface IntroShot {
  phi: number;
  r: number;
  h: number;
  lx: number;
  ly: number;
  lz: number;
  fov: number;
}

export function createShot(): IntroShot {
  return { phi: 0, r: 0, h: 0, lx: 0, ly: 0, lz: 0, fov: 0 };
}

/** q at which the path ends (cockpit: the crossfade into the car). */
export function introEndQ(target: IntroTarget, c: IntroConfig = INTRO): number {
  return target === 'cockpit' ? c.C_END : 1;
}

/** Keyframed shot at q (car-local, before the wall / terrain corrections). */
export function shotAt(q: number, target: IntroTarget, fallback = false, out: IntroShot = createShot(), c: IntroConfig = INTRO): IntroShot {
  const F = c.LOOK_FRONT;
  const C = c.LOOK_CHASE;
  if (fallback) {
    // degraded intro: a short dolly round behind the car
    const t = S(clamp01(q / introEndQ(target, c)));
    out.phi = lerp(c.FB_PHI0, 180, t);
    out.r = c.R_B;
    out.h = c.H_B;
    out.lx = C.x;
    out.ly = C.y;
    out.lz = C.z;
    out.fov = c.FOV_B;
    return out;
  }
  let look = 0;
  if (q < 0) {
    // room race pre-roll: a slow push round the front (ends at the solo start, rising speed)
    const t = clamp01(q + 1);
    out.phi = c.MP_PHI0 + (c.PHI_A[0] - c.MP_PHI0) * t * t * (2 - t);
    out.r = lerp(c.MP_R0, c.R_A[0], S(t));
    out.h = c.H_A[0];
    out.fov = c.FOV_A;
  } else if (q < c.A_END) {
    const a = q / c.A_END;
    out.phi = lerp(c.PHI_A[0], c.PHI_A[1], a);
    out.r = lerp(c.R_A[0], c.R_A[1], a);
    out.h = lerp(c.H_A[0], c.H_A[1], a);
    out.fov = c.FOV_A;
  } else {
    const ck = target === 'cockpit';
    const b = clamp01((q - c.A_END) / ((ck ? c.C_END : c.B_END) - c.A_END));
    const sb = S(b);
    out.phi = c.PHI_A[1] + ((ck ? c.C_PHI : c.PHI_B) - c.PHI_A[1]) * sb;
    out.r = c.R_A[1] + ((ck ? c.C_R : c.R_B) - c.R_A[1]) * S((b - c.R_DELAY) / (1 - c.R_DELAY));
    out.h = c.H_A[1] + ((ck ? c.C_H : c.H_B) - c.H_A[1]) * S((b - c.H_DELAY) / (1 - c.H_DELAY));
    out.fov = c.FOV_A + ((ck ? c.C_FOV : c.FOV_B) - c.FOV_A) * sb;
    look = S((b - c.LOOK_DELAY) / (1 - c.LOOK_DELAY));
  }
  out.lx = lerp(F.x, C.x, look);
  out.ly = lerp(F.y, C.y, look);
  out.lz = lerp(F.z, C.z, look);
  return out;
}

const tmpShot = createShot();

/** First q of a kind: full 0, short where the orbit passes SHORT_PHI, room race −1 (pre-roll). */
export function introStartQ(kind: IntroKind, target: IntroTarget, c: IntroConfig = INTRO): number {
  if (kind === 'full') return 0;
  if (kind === 'mp') return -1;
  let lo = c.A_END;
  let hi = introEndQ(target, c);
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (shotAt(m, target, false, tmpShot, c).phi < c.SHORT_PHI) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** Length (s) of a kind's timeline: the countdown (solo) or READY → GO (room race). */
export function introDuration(kind: IntroKind, c: IntroConfig = INTRO): number {
  return kind === 'mp' ? c.MP_T : c.T;
}

/**
 * q at `t` s into the intro. Solo: the countdown maps onto [q0, 1] (short = the second half of the orbit at
 * a lower speed, same 1.35 s). Room race: the pre-roll fills the wait before the countdown shows, then the
 * last T is the solo path — every client computes the same q from the shared clock.
 */
export function introQ(kind: IntroKind, target: IntroTarget, t: number, c: IntroConfig = INTRO): number {
  const tt = Math.max(0, t);
  if (kind === 'mp') {
    const pre = c.MP_T - c.T;
    return tt < pre ? -1 + tt / pre : Math.min(1, (tt - pre) / c.T);
  }
  const q0 = introStartQ(kind, target, c);
  return q0 + (1 - q0) * clamp01(tt / c.T);
}

/** Weight of the live chase camera (0 → 1 over BLEND_FROM..1; 1 exactly at GO). */
export function chaseWeight(q: number, c: IntroConfig = INTRO): number {
  return S((q - c.BLEND_FROM) / (1 - c.BLEND_FROM));
}

/** Remaining share of the cockpit arrival offset (1 at the switch → 0 at ARRIVE_END, ease-out cubic). */
export function arrivalLeft(q: number, c: IntroConfig = INTRO): number {
  const t = clamp01((q - c.C_END) / (c.ARRIVE_END - c.C_END));
  return Math.pow(1 - t, 3);
}

/** Side to orbit: the one with more room to the wall (right on a tie). +1 = right (−X car-local). */
export function chooseSide(d0: number, wallLeft: number, wallRight: number): 1 | -1 {
  return wallRight - d0 >= d0 - wallLeft ? 1 : -1;
}

// ---------------------------------------------------------------- the checked path

export interface IntroEnv {
  /** Car draw pose on the grid. */
  x: number;
  y: number;
  z: number;
  heading: number;
  s0: number;
  d0: number;
  project(x: number, z: number): { s: number; d: number };
  wallLeft(s: number): number;
  wallRight(s: number): number;
  /** Road (or ground off the road) height under a point; null = none. */
  surface: HeightFn | null;
  /** Terrain only (touge), else null. */
  ground: HeightFn | null;
  /** Other cars standing near the grid (traffic, bosozoku). */
  obstacles: readonly { x: number; z: number }[];
}

export interface IntroPlan {
  kind: IntroKind;
  target: IntroTarget;
  side: 1 | -1;
  q0: number;
  q1: number;
  /** Radius share per sample (≤ 1). */
  k: number[];
  /** Height lift per sample (m, ≥ 0). */
  lift: number[];
  /** The path collided even after the corrections: degraded to the dolly behind. */
  fallback: boolean;
  /** Every sample passes the checks. */
  valid: boolean;
}

/** Car-local (heading frame) camera point and look point of a plan at q. */
export interface IntroPoint {
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
  fov: number;
}

export function createIntroPoint(): IntroPoint {
  return { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, fov: 0 };
}

/** Heading-frame (x left, z forward) → world. */
export function localToWorld(env: { x: number; y: number; z: number; heading: number }, lx: number, ly: number, lz: number, out: { x: number; y: number; z: number }): void {
  const s = Math.sin(env.heading);
  const c = Math.cos(env.heading);
  out.x = env.x + lx * c + lz * s;
  out.y = env.y + ly;
  out.z = env.z - lx * s + lz * c;
}

function sampleQ(plan: { q0: number; q1: number }, i: number, n: number): number {
  return plan.q0 + ((plan.q1 - plan.q0) * i) / n;
}

const wp = { x: 0, y: 0, z: 0 };

function xzOk(env: IntroEnv, shot: IntroShot, side: number, k: number, c: IntroConfig): boolean {
  const r = shot.r * k;
  const a = shot.phi * DEG;
  localToWorld(env, -side * r * Math.sin(a), shot.h, r * Math.cos(a), wp);
  const f = env.project(wp.x, wp.z);
  if (f.d < env.wallLeft(f.s) + c.WALL_MARGIN || f.d > env.wallRight(f.s) - c.WALL_MARGIN) return false;
  for (const o of env.obstacles) if (Math.hypot(o.x - wp.x, o.z - wp.z) < c.OBSTACLE_CLEAR) return false;
  return true;
}

const K_STEP = 0.02;

/**
 * Largest radius share k in [MIN_K, 1] such that every share in [MIN_K, k] keeps the point inside the walls
 * and away from cars (so the smoothing, which only lowers k, never brings a collision back). NaN = none.
 */
function fitK(env: IntroEnv, shot: IntroShot, side: number, c: IntroConfig): number {
  if (!xzOk(env, shot, side, c.MIN_K, c)) return NaN;
  let lo = c.MIN_K;
  while (lo + K_STEP < 1 && xzOk(env, shot, side, lo + K_STEP, c)) lo += K_STEP;
  let hi = Math.min(1, lo + K_STEP);
  if (xzOk(env, shot, side, hi, c)) {
    if (hi === 1) return 1;
    lo = hi;
    hi = 1;
  }
  for (let i = 0; i < 16; i++) {
    const m = (lo + hi) / 2;
    if (xzOk(env, shot, side, m, c)) lo = m;
    else hi = m;
  }
  return lo;
}

/**
 * ±w window min (or max), then (w − 1) passes of a 3-point average: every average only mixes values whose
 * window covers the sample, so each sample keeps at least its own correction.
 */
function smooth(v: number[], w: number, useMin: boolean): number[] {
  const n = v.length;
  let f = v.map((_, i) => {
    let m = v[i];
    for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) m = useMin ? Math.min(m, v[j]) : Math.max(m, v[j]);
    return m;
  });
  for (let pass = 1; pass < w; pass++) {
    const g = f;
    f = g.map((x, i) => (g[Math.max(0, i - 1)] + x + g[Math.min(n - 1, i + 1)]) / 3);
  }
  return f;
}

const cam = { x: 0, y: 0, z: 0 };

/** Lift (m) the clearance needs at a world point, or NaN when it would pull the camera in (does not fit). */
function needLift(env: IntroEnv, x: number, y: number, z: number, c: IntroConfig): number {
  cam.x = x;
  cam.y = y;
  cam.z = z;
  clearCamera(cam, env, env.surface, env.ground, c.MIN_CLEAR);
  if (Math.abs(cam.x - x) > 1e-9 || Math.abs(cam.z - z) > 1e-9) return NaN;
  return cam.y - y;
}

function buildPlan(kind: IntroKind, target: IntroTarget, env: IntroEnv, fallback: boolean, c: IntroConfig): IntroPlan {
  const side = chooseSide(env.d0, env.wallLeft(env.s0), env.wallRight(env.s0));
  const q0 = fallback ? Math.max(0, introStartQ(kind, target, c)) : introStartQ(kind, target, c);
  const q1 = introEndQ(target, c);
  const n = c.SAMPLES;
  const plan: IntroPlan = { kind, target, side, q0, q1, k: [], lift: [], fallback, valid: true };
  const raw: number[] = [];
  for (let i = 0; i <= n; i++) {
    const k = fitK(env, shotAt(sampleQ(plan, i, n), target, fallback, tmpShot, c), side, c);
    if (Number.isNaN(k)) plan.valid = false;
    raw.push(Number.isNaN(k) ? c.MIN_K : k);
  }
  plan.k = smooth(raw, c.SMOOTH_WIN, true);
  const lifts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = shotAt(sampleQ(plan, i, n), target, fallback, tmpShot, c);
    const r = s.r * plan.k[i];
    const a = s.phi * DEG;
    localToWorld(env, -side * r * Math.sin(a), s.h, r * Math.cos(a), wp);
    const l = needLift(env, wp.x, wp.y, wp.z, c);
    if (Number.isNaN(l)) plan.valid = false;
    lifts.push(Number.isNaN(l) ? 0 : Math.max(0, l));
  }
  plan.lift = smooth(lifts, c.SMOOTH_WIN, false);
  if (plan.valid) plan.valid = checkPlan(plan, env, c);
  return plan;
}

/** Every sample of the corrected path clears the walls, the cars and the road / terrain (+ sight line). */
export function checkPlan(plan: IntroPlan, env: IntroEnv, c: IntroConfig = INTRO): boolean {
  const n = plan.k.length - 1;
  const p = createIntroPoint();
  for (let i = 0; i <= n; i++) {
    const q = sampleQ(plan, i, n);
    const s = shotAt(q, plan.target, plan.fallback, tmpShot, c);
    if (!xzOk(env, s, plan.side, plan.k[i], c)) return false;
    introPoint(plan, q, p, c);
    localToWorld(env, p.x, p.y, p.z, wp);
    const l = needLift(env, wp.x, wp.y, wp.z, c);
    if (Number.isNaN(l) || l > 1e-6) return false;
  }
  return true;
}

/**
 * Check and correct the intro path once (READY start): the orbit side with more room, radius shrunk where a
 * sample leaves the walls − WALL_MARGIN or comes within OBSTACLE_CLEAR of a car, lifted where the road /
 * terrain / sight line needs it; both smoothed. If it still does not fit, the dolly behind is used instead.
 */
export function planIntro(kind: IntroKind, target: IntroTarget, env: IntroEnv, c: IntroConfig = INTRO): IntroPlan {
  const plan = buildPlan(kind, target, env, false, c);
  if (plan.valid) return plan;
  return buildPlan(kind, target, env, true, c);
}

/** Corrected camera / look point (heading frame, y over the car) and vFOV of a plan at q. */
export function introPoint(plan: IntroPlan, q: number, out: IntroPoint, c: IntroConfig = INTRO): IntroPoint {
  const s = shotAt(q, plan.target, plan.fallback, tmpShot, c);
  const n = plan.k.length - 1;
  const u = ((clamp(q, plan.q0, plan.q1) - plan.q0) / Math.max(1e-9, plan.q1 - plan.q0)) * n;
  const i = Math.min(n - 1, Math.floor(u));
  const f = u - i;
  const k = lerp(plan.k[i], plan.k[i + 1], f);
  const lift = lerp(plan.lift[i], plan.lift[i + 1], f);
  const r = s.r * k;
  const a = s.phi * DEG;
  out.x = -plan.side * r * Math.sin(a);
  out.y = s.h + lift;
  out.z = r * Math.cos(a);
  out.lx = s.lx;
  out.ly = s.ly;
  out.lz = s.lz;
  out.fov = s.fov;
  return out;
}

// ---------------------------------------------------------------- the road under a point

/**
 * Road surface height under (x, z) for the camera clearance (null off the deck); touge: the terrain where
 * it is higher, or off the road. Same rule as the chase camera (Game.surfaceY).
 */
export function trackSurfaceAt(track: Track, x: number, z: number, hintS: number, ground: HeightFn | null, frame: TrackFrame): number | null {
  const f = track.project(x, z, hintS, frame);
  const pw = DECK.PARAPET_WIDTH;
  const g = ground?.(x, z) ?? null;
  if (f.d < track.wallLeft(f.s) - pw || f.d > track.wallRight(f.s) + pw) return g;
  const road = f.y - f.d * Math.sin(f.bank);
  return g === null ? road : Math.max(road, g);
}
