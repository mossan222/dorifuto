// TrafficSim: position, lane change, bump, nearby, reset (SPEC 4.3, TASKS 2-3).
import { describe, expect, it } from 'vitest';
import { TRAFFIC } from '../src/config/traffic';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import type { TrafficCarDef } from '../src/courses/CourseTypes';
import { TrafficSim, type TrafficCarState, type TrafficPose } from '../src/gameplay/Traffic';
import { Track } from '../src/physics/track/Track';
import { MIDTOWN_SOURCE, straightSource } from './fixtures';

const straight = Track.fromSource(straightSource(2000));
const loop = Track.fromSource(MIDTOWN_SOURCE);

function run(sim: TrafficSim, from: number, to: number): number {
  let t = from;
  const n = Math.round((to - from) / FIXED_DT);
  for (let i = 0; i < n; i++) {
    t += FIXED_DT;
    sim.step(t, FIXED_DT);
  }
  return t;
}

const CARS: TrafficCarDef[] = [
  { id: 0, type: 'sedan', lane: 0, s0: 200, v: 20 },
  { id: 1, type: 'truck', lane: 1, s0: 260, v: 24, change: { t: 3, toLane: 2, dur: 2.5 } },
  { id: 2, type: 'van', lane: 2, s0: 600, v: 28 },
];

describe('TrafficSim (SPEC 4.3)', () => {
  it('s(t) = s0 + v·t on the lane centre, heading along the track', () => {
    const sim = new TrafficSim(CARS, straight);
    const t = run(sim, 0, 2);
    const c = sim.cars[0];
    expect(c.s).toBeCloseTo(200 + 20 * t, 6);
    expect(c.d).toBeCloseTo(straight.laneCenter(0), 9);
    expect(c.x).toBeCloseTo(-straight.laneCenter(0), 6); // straight along +Z: d is −x
    expect(c.z).toBeCloseTo(c.s, 6);
    expect(c.heading).toBeCloseTo(0, 9);
    expect(c.vz).toBeCloseTo(20, 9);
    expect(c.active).toBe(true);
  });

  it('lap: s wraps mod L', () => {
    const L = loop.length;
    const sim = new TrafficSim([{ id: 0, type: 'sedan', lane: 1, s0: L - 30, v: 25 }], loop);
    const t = run(sim, 0, 4);
    const c = sim.cars[0];
    expect(c.s).toBeCloseTo(loop.wrapS(L - 30 + 25 * t), 6);
    expect(c.s).toBeLessThan(L);
    expect(c.s).toBeGreaterThanOrEqual(0);
  });

  it('lane change: smoothstep from lane to toLane, nose turns toward it, blinker 1 s ahead', () => {
    const sim = new TrafficSim(CARS, straight);
    const pose: TrafficPose = { active: false, s: 0, d: 0, heading: 0, x: 0, z: 0, signal: 0 };
    sim.poseAt(1, 3 - TRAFFIC.BLINK_LEAD - 0.01, pose);
    expect(pose.signal).toBe(0);
    sim.poseAt(1, 3 - TRAFFIC.BLINK_LEAD + 0.01, pose);
    expect(pose.signal).toBe(1); // right
    expect(pose.d).toBeCloseTo(straight.laneCenter(1), 9);
    sim.poseAt(1, 3 + 1.25, pose);
    expect(pose.d).toBeCloseTo((straight.laneCenter(1) + straight.laneCenter(2)) / 2, 9);
    expect(pose.heading).toBeLessThan(0); // moving right → heading decreases
    sim.poseAt(1, 3 + 2.5, pose);
    expect(pose.d).toBeCloseTo(straight.laneCenter(2), 9);
    expect(pose.signal).toBe(0);
    run(sim, 0, 5);
    expect(sim.cars[1].lane).toBe(2);
  });

  it('a 14 m/s bump decays with τ = 0.6 s and pushes the car ≈ 8.4 m ahead', () => {
    const sim = new TrafficSim(CARS, straight);
    let t = run(sim, 0, 1);
    sim.bump(0, 14, 0);
    t = run(sim, t, t + TUNING.TRAFFIC_BUMP_TAU);
    expect(sim.cars[0].vbS).toBeCloseTo(14 / Math.E, 1);
    expect(sim.cars[0].vLong).toBeCloseTo(20 + 14 / Math.E, 1);
    t = run(sim, t, t + 6);
    expect(sim.cars[0].vbS).toBeLessThan(0.01);
    expect(Math.abs(sim.cars[0].sb - 14 * TUNING.TRAFFIC_BUMP_TAU)).toBeLessThan(0.15); // ≈ 8.4 m
    expect(sim.cars[0].s).toBeCloseTo(200 + 20 * t + sim.cars[0].sb, 6);
  });

  it('lateral bumps stay within ±TRAFFIC_BUMP_MAX_LAT and return to the lane', () => {
    const sim = new TrafficSim(CARS, straight);
    let t = 0;
    let maxDb = 0;
    for (let k = 0; k < 5; k++) {
      sim.bump(0, 0, k % 2 ? -12 : 12);
      for (let i = 0; i < 30; i++) {
        t += FIXED_DT;
        sim.step(t, FIXED_DT);
        maxDb = Math.max(maxDb, Math.abs(sim.cars[0].db));
      }
    }
    expect(maxDb).toBeLessThanOrEqual(TUNING.TRAFFIC_BUMP_MAX_LAT + 1e-12);
    expect(maxDb).toBeGreaterThan(0.5);
    run(sim, t, t + 12);
    expect(Math.abs(sim.cars[0].db)).toBeLessThan(0.02);
  });

  it('nearby() returns exactly the active cars within the range', () => {
    const sim = new TrafficSim(CARS, straight);
    run(sim, 0, 1);
    const out: TrafficCarState[] = [];
    for (const [sU, range] of [
      [230, 40],
      [500, 100],
      [0, 50],
      [400, 1000],
    ]) {
      const n = sim.nearby(sU, range, out);
      const expected = sim.cars.filter((c) => Math.abs(c.s - sU) < range).map((c) => c.id);
      expect(n).toBe(out.length);
      expect(out.map((c) => c.id)).toEqual(expected);
    }
    // lap: folds across s = L
    const L = loop.length;
    const lap = new TrafficSim([{ id: 5, type: 'sedan', lane: 1, s0: 10, v: 0 }], loop);
    expect(lap.nearby(L - 5, 20, out)).toBe(1);
    expect(lap.nearby(L * 3 - 5, 20, out)).toBe(1); // unwrapped sU of a later lap
    expect(lap.nearby(L / 2, 20, out)).toBe(0);
  });

  it('open course: cars past the end barrier are inactive and not returned', () => {
    const L = straight.length;
    const sim = new TrafficSim([{ id: 0, type: 'sedan', lane: 1, s0: L - 20, v: 20 }], straight);
    run(sim, 0, 2);
    expect(sim.cars[0].active).toBe(false);
    expect(sim.nearby(L - 10, 100, [])).toBe(0);
  });

  it('reset() restores the initial state', () => {
    const fresh = new TrafficSim(CARS, straight);
    const sim = new TrafficSim(CARS, straight);
    run(sim, 0, 1);
    sim.bump(1, 10, -5);
    sim.cars[1].ignore = 0.4;
    run(sim, 1, 4);
    sim.reset();
    expect(sim.cars).toEqual(fresh.cars);
  });
});

// v1.3 (SPEC 13.5 / 13.9, TASKS 6-4): closed windows of the gap jumps
describe('TrafficSim closed windows (SPEC 13.5)', () => {
  const WIN: [number, number] = [400, 790];

  it('cars inside the window are inactive: not in nearby / boxes; outside it everything matches the open sim', () => {
    const open = new TrafficSim(CARS, straight);
    const shut = new TrafficSim(CARS, straight, TUNING, TRAFFIC, [WIN]);
    const near: TrafficCarState[] = [];
    let t = 0;
    let seenInside = 0;
    for (let i = 0; i < 25 / FIXED_DT; i++) {
      t += FIXED_DT;
      open.step(t, FIXED_DT);
      shut.step(t, FIXED_DT);
      shut.cars.forEach((c, k) => {
        const o = open.cars[k];
        // the schedule itself is untouched
        expect(c.s).toBe(o.s);
        expect(c.d).toBe(o.d);
        const inside = c.s >= WIN[0] && c.s <= WIN[1];
        expect(c.active).toBe(o.active && !inside);
        expect(shut.isActive(k)).toBe(c.active);
        if (inside) seenInside++;
      });
      shut.nearby(600, 400, near);
      for (const c of near) expect(c.s < WIN[0] || c.s > WIN[1]).toBe(true);
    }
    expect(seenInside).toBeGreaterThan(100);
  });

  it('a lap window across s = L wraps', () => {
    const L = loop.length;
    const sim = new TrafficSim([{ id: 0, type: 'sedan', lane: 1, s0: L - 60, v: 20 }], loop, TUNING, TRAFFIC, [[L - 50, L + 40]]);
    expect(sim.inClosed(L - 49)).toBe(true);
    expect(sim.inClosed(30)).toBe(true);
    expect(sim.inClosed(41)).toBe(false);
    expect(sim.inClosed(L - 51)).toBe(false);
    run(sim, 0, 1);
    expect(sim.cars[0].active).toBe(false); // s ≈ L − 40: inside
    run(sim, 1, 6);
    expect(sim.cars[0].s).toBeCloseTo(60, 3); // past L + 40 → active again
    expect(sim.cars[0].active).toBe(true);
  });

  it('closureScale: 1 → 0 over the last fade seconds before the entry, 0 inside, 0 → 1 after the exit', () => {
    const sim = new TrafficSim(CARS, straight, TUNING, TRAFFIC, [WIN]);
    const fade = 0.3;
    expect(sim.closureScale(300, 20, fade)).toBe(1);
    expect(sim.closureScale(400 - 3, 20, fade)).toBeCloseTo(0.5, 9); // reach 6 m
    expect(sim.closureScale(500, 20, fade)).toBe(0);
    expect(sim.closureScale(790 + 3, 20, fade)).toBeCloseTo(0.5, 9);
    expect(sim.closureScale(900, 20, fade)).toBe(1);
    expect(new TrafficSim(CARS, straight).closureScale(500, 20, fade)).toBe(1);
  });
});
