// Start intro path (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 3): keyframes, the full / short (retry) / room-race
// timelines, the orbit side and the wall / car corrections on synthetic roads.
import { describe, expect, it } from 'vitest';
import {
  arrivalLeft,
  chaseWeight,
  checkPlan,
  chooseSide,
  createIntroPoint,
  introDuration,
  introPoint,
  introQ,
  introStartQ,
  planIntro,
  shotAt,
  type IntroEnv,
  type IntroKind,
  type IntroTarget,
} from '../src/camera/introPath';
import { INTRO } from '../src/config/introCam';
import { MP } from '../src/config/mp';
import { RACE } from '../src/config/race';
import { countdownAt } from '../src/online/mp/RaceClock';

const TARGETS: IntroTarget[] = ['chase', 'cockpit'];

/** Straight flat road along +Z, walls at ±half, car at (s0, d0) facing +Z; +d = right = −X. */
function straightEnv(half: number, d0: number, obstacles: { x: number; z: number }[] = []): IntroEnv {
  return {
    x: -d0,
    y: 0,
    z: 50,
    heading: 0,
    s0: 50,
    d0,
    project: (x, z) => ({ s: z, d: -x }),
    wallLeft: () => -half,
    wallRight: () => half,
    surface: () => 0,
    ground: null,
    obstacles,
  };
}

describe('intro timeline (3.1 / 3.4)', () => {
  it('the solo intro fits the countdown: 3 × COUNT_STEP = 1.35 s, q 0 → 1 (GO at q = 1)', () => {
    expect(introDuration('full')).toBeCloseTo(3 * RACE.COUNT_STEP, 12);
    expect(introDuration('short')).toBeCloseTo(1.35, 12);
    for (const t of TARGETS) {
      expect(introQ('full', t, 0)).toBe(0);
      expect(introQ('full', t, 1.35)).toBe(1);
      expect(introQ('full', t, 5)).toBe(1);
    }
  });

  it('"3" shows the front mask: φ 25° at q 0, 38° at q 0.25 (inside the first count), then the orbit only grows', () => {
    for (const t of TARGETS) {
      expect(shotAt(0, t).phi).toBeCloseTo(25, 9);
      expect(shotAt(INTRO.A_END, t).phi).toBeCloseTo(38, 9);
      expect(INTRO.A_END * INTRO.T).toBeLessThan(RACE.COUNT_STEP);
      let prev = -Infinity;
      for (let q = 0; q <= 1; q += 0.01) {
        const phi = shotAt(q, t).phi;
        expect(phi).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = phi;
      }
    }
  });

  it('peak orbit speed ≤ 270°/s; the chase path ends behind the car, blended to weight 1 at GO', () => {
    for (const t of TARGETS) {
      let peak = 0;
      const dq = 0.001;
      for (let q = 0; q < 1; q += dq) peak = Math.max(peak, (shotAt(q + dq, t).phi - shotAt(q, t).phi) / (dq * INTRO.T));
      expect(peak).toBeLessThanOrEqual(270);
    }
    expect(shotAt(1, 'chase').phi).toBeCloseTo(INTRO.PHI_B, 9);
    expect(chaseWeight(INTRO.BLEND_FROM)).toBe(0);
    expect(chaseWeight(1)).toBe(1);
    expect(chaseWeight(0.99)).toBeGreaterThan(0.99);
  });

  it('cockpit: crossfade at q 0.78 (1.05 s), seated by q 0.96 (arrival offset 0) before GO', () => {
    expect(INTRO.C_END * INTRO.T).toBeCloseTo(1.053, 3);
    expect(arrivalLeft(INTRO.C_END)).toBe(1);
    expect(arrivalLeft(INTRO.ARRIVE_END)).toBe(0);
    expect(arrivalLeft(1)).toBe(0);
    expect(INTRO.ARRIVE_END * INTRO.T + INTRO.FADE * 0).toBeLessThan(INTRO.T);
    expect(INTRO.C_END * INTRO.T + INTRO.FADE).toBeLessThan(INTRO.T); // the fade is over before GO
  });

  it('retry (short): starts from the side (φ 70°), plays only the second half, same 1.35 s, ends like the full one', () => {
    for (const t of TARGETS) {
      const q0 = introStartQ('short', t);
      expect(shotAt(q0, t).phi).toBeCloseTo(INTRO.SHORT_PHI, 4);
      expect(q0).toBeGreaterThan(INTRO.A_END);
      expect(introQ('short', t, 0)).toBeCloseTo(q0, 12);
      expect(introQ('short', t, INTRO.T)).toBe(1);
      expect(introQ('short', t, INTRO.T / 2)).toBeCloseTo(q0 + (1 - q0) / 2, 12);
      // slower than the full orbit over the same part
      const tFull = (q: number) => q * INTRO.T;
      const tShort = (q: number) => ((q - q0) / (1 - q0)) * INTRO.T;
      expect(tShort(1) - tShort(q0)).toBeGreaterThan(tFull(1) - tFull(q0));
    }
  });

  it('room race: a long pre-roll fills the ~3.6 s before the countdown; the last 1.35 s is the solo path, synced to the shared clock', () => {
    const T = MP.MP_START_DELAY / 1000;
    expect(introDuration('mp')).toBe(T);
    const pre = T - INTRO.T;
    expect(pre).toBeCloseTo(3.65, 9);
    for (const tg of TARGETS) {
      expect(introQ('mp', tg, 0)).toBe(-1);
      expect(introQ('mp', tg, pre / 2)).toBeCloseTo(-0.5, 12);
      expect(introQ('mp', tg, pre)).toBeCloseTo(0, 12);
      // raceTime −1.35 (the countdown "3" appears) = q 0; GO (raceTime 0) = q 1
      expect(countdownAt(-INTRO.T + 1e-6, RACE.COUNT_STEP)).toBe(3);
      expect(introQ('mp', tg, -INTRO.T + T)).toBeCloseTo(0, 9);
      expect(introQ('mp', tg, T)).toBe(1);
      // a client that entered READY late lands on the same q for the same raceTime
      for (const tr of [-4.2, -2.0, -0.6]) {
        const q = introQ('mp', tg, tr + T);
        expect(q).toBeCloseTo(introQ('mp', tg, tr + T), 12);
        if (tr + T >= pre) expect(q).toBeCloseTo(introQ('full', tg, tr + T - pre), 12);
      }
      // pre-roll: slow (≤ 15°/s), from φ 10° to the solo start, continuous at the join
      expect(shotAt(-1, tg).phi).toBeCloseTo(INTRO.MP_PHI0, 9);
      expect(shotAt(-1e-9, tg).phi).toBeCloseTo(shotAt(0, tg).phi, 4);
      expect(shotAt(-1e-9, tg).r).toBeCloseTo(shotAt(0, tg).r, 4);
      let peak = 0;
      for (let q = -1; q < -0.001; q += 0.001) peak = Math.max(peak, (shotAt(q + 0.001, tg).phi - shotAt(q, tg).phi) / (0.001 * pre));
      expect(peak).toBeLessThanOrEqual(15);
    }
  });
});

describe('intro orbit side (3.5-1)', () => {
  it('the wider side: moonridge left lane (d0 −1.8, half 5.6) → right; centre lane → right; mirrored → left', () => {
    expect(chooseSide(-1.8, -5.6, 5.6)).toBe(1);
    expect(chooseSide(0, -6.8, 6.8)).toBe(1);
    expect(chooseSide(1.8, -5.6, 5.6)).toBe(-1);
  });

  it('the camera passes the car on that side (car-local −X = right)', () => {
    const plan = planIntro('full', 'chase', straightEnv(5.6, -1.8));
    expect(plan.side).toBe(1);
    const p = introPoint(plan, 0.45, createIntroPoint());
    expect(p.x).toBeLessThan(0);
  });
});

describe('intro corrections (3.5-3 … 7)', () => {
  const kinds: IntroKind[] = ['full', 'short', 'mp'];

  it('wide road: no correction at all (k = 1, lift 0)', () => {
    const plan = planIntro('full', 'chase', straightEnv(12, 0));
    expect(plan.valid).toBe(true);
    expect(plan.fallback).toBe(false);
    expect(plan.k.every((k) => k === 1)).toBe(true);
    expect(plan.lift.every((l) => l === 0)).toBe(true);
  });

  it('narrow road (half width 3.0): every sample stays WALL_MARGIN inside the walls, r shrinks smoothly', () => {
    for (const kind of kinds) {
      for (const tg of TARGETS) {
        const env = straightEnv(3.0, 0);
        const plan = planIntro(kind, tg, env);
        expect(plan.fallback).toBe(false);
        expect(plan.valid).toBe(true);
        expect(checkPlan(plan, env)).toBe(true);
        expect(Math.min(...plan.k)).toBeLessThan(1);
        for (let i = 1; i < plan.k.length; i++) {
          const r = plan.k[i] / plan.k[i - 1];
          expect(Math.max(r, 1 / r)).toBeLessThanOrEqual(1.25);
        }
        // between the samples too (with a small tolerance)
        const p = createIntroPoint();
        for (let j = 0; j <= 200; j++) {
          const q = plan.q0 + ((plan.q1 - plan.q0) * j) / 200;
          introPoint(plan, q, p);
          const d = -(env.x + p.x); // heading 0: world x = car x + local x; d = −x
          expect(Math.abs(d)).toBeLessThanOrEqual(3.0 - INTRO.WALL_MARGIN + 0.15);
        }
      }
    }
  });

  it('a car standing on the path pushes the camera in (≥ 3 m away)', () => {
    // a car 4.5 m to the right of the grid, beside the front wheels
    const env = straightEnv(12, 0, [{ x: -4.5, z: 51 }]);
    const plan = planIntro('full', 'chase', env);
    expect(plan.valid).toBe(true);
    expect(Math.min(...plan.k)).toBeLessThan(1);
    expect(checkPlan(plan, env)).toBe(true);
  });

  it('nothing fits (cars all round) → the short dolly behind instead', () => {
    const ring = Array.from({ length: 16 }, (_, i) => ({ x: Math.sin(i) * 2.2, z: 50 + Math.cos(i) * 2.2 }));
    const plan = planIntro('full', 'chase', straightEnv(12, 0, ring));
    expect(plan.fallback).toBe(true);
    expect(shotAt(1, 'chase', true).phi).toBe(180);
  });

  it('height: a road rising ahead lifts the camera ≥ MIN_CLEAR over it', () => {
    const env = { ...straightEnv(12, 0), surface: (_x: number, z: number) => Math.max(0, (z - 50) * 0.3) };
    const plan = planIntro('full', 'chase', env);
    expect(plan.valid).toBe(true);
    expect(Math.max(...plan.lift)).toBeGreaterThan(0);
    const p = createIntroPoint();
    for (let i = 0; i < plan.k.length; i++) {
      const q = plan.q0 + ((plan.q1 - plan.q0) * i) / (plan.k.length - 1);
      introPoint(plan, q, p);
      expect(env.y + p.y).toBeGreaterThanOrEqual(env.surface(0, env.z + p.z) + INTRO.MIN_CLEAR - 1e-6);
    }
  });
});
