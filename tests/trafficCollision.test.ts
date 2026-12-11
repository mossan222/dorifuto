// Player vs traffic contact (SPEC 4.5, TASKS 2-5).
import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import type { CourseDef } from '../src/courses/CourseTypes';
import { RaceSim } from '../src/gameplay/RaceSim';
import { carSpeed, createCarState, resetCarState, type CarState } from '../src/physics/CarPhysics';
import { collideCarMoving, type BoxHit, type MovingObb } from '../src/physics/Collision';

const p = TUNING;
const pos = (d = 0) => ({ d, psi: 0 }); // straight along +Z: right normal = −X, d = −x
const never = () => false;

function car(x: number, z: number, vx: number, vz: number): CarState {
  const s = createCarState();
  resetCarState(s, x, z, 0, 0);
  s.vx = vx;
  s.vz = vz;
  return s;
}

const sedan = (x: number, z: number, vz: number): MovingObb => ({
  x,
  z,
  heading: 0,
  length: 4.4,
  width: 1.8,
  vx: 0,
  vz,
  d: -x,
});

describe('collideCarMoving (SPEC 4.5)', () => {
  it('50 vs 24 m/s rear-end: player ≈ 35.4 m/s, the traffic car gets a 14 m/s bump, they separate', () => {
    const s = car(0, -(p.CAR_LENGTH + 4.4) / 2 + 0.2, 0, 50);
    const b = sedan(0, 0, 24);
    const hits: BoxHit[] = [];
    expect(collideCarMoving(s, pos(), [b], 1, never, p, hits)).toBe(1);
    const h = hits[0];
    expect(h.impact).toBeCloseTo(26, 9);
    expect(h.sev).toBe(1);
    expect(h.dT).toBeCloseTo(14, 9);
    expect(carSpeed(s)).toBeGreaterThan(35.4 - 1);
    expect(carSpeed(s)).toBeLessThan(35.4 + 1);
    expect(s.vz).toBeCloseTo(50 - (1.1 * 26 - 14), 9);
    // separation: the player is out of the box and slower than the bumped car along n
    const vT = b.vz - h.nz * h.dT;
    expect((s.vz - vT) * h.nz).toBeGreaterThanOrEqual(0);
    expect(s.z + p.CAR_LENGTH / 2).toBeCloseTo(-2.2, 9);
    expect(h.pz).toBeCloseTo(-2.2, 9);
  });

  it('relative normal speed after any real contact is separating (restitution only)', () => {
    for (const [vx, vz, dz] of [
      [0, 60, 0.1],
      [4, 40, 0.3],
      [-6, 30, 0.05],
    ]) {
      const s = car(0, -(p.CAR_LENGTH + 4.4) / 2 + dz, vx, vz);
      const b = sedan(0, 0, 20);
      const hits: BoxHit[] = [];
      if (!collideCarMoving(s, pos(), [b], 1, never, p, hits)) continue;
      const h = hits[0];
      const rel = (s.vx - (b.vx - h.nx * h.dT)) * h.nx + (s.vz - (b.vz - h.nz * h.dT)) * h.nz;
      expect(rel).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it('while ignored only the closing speed is removed (no penalty, no hit)', () => {
    const s = car(0, -(p.CAR_LENGTH + 4.4) / 2 + 0.2, 0, 50);
    const hits: BoxHit[] = [];
    expect(collideCarMoving(s, pos(), [sedan(0, 0, 24)], 1, () => true, p, hits)).toBe(0);
    expect(s.vz).toBeCloseTo(24, 9);
    expect(s.yawRate).toBe(0);
  });

  it('a side scrape costs < 1.5 m/s of forward speed', () => {
    // traffic at x = 0 (d = 0); player on its right (d > 0 → x < 0), moving left into it at 3 m/s
    const s = car(-(p.CAR_WIDTH + 1.8) / 2 + 0.05, 1, 3, 40);
    const hits: BoxHit[] = [];
    const b = sedan(0, 0, 24);
    expect(collideCarMoving(s, pos(-s.x), [b], 1, never, p, hits)).toBe(1);
    const h = hits[0];
    expect(h.nx).toBeCloseTo(-1, 9);
    expect(40 - s.vz).toBeLessThan(1.5);
    // separating from the (bumped) traffic car, plus the side kick to the right (−X)
    expect((s.vx - (b.vx - h.nx * h.dT)) * h.nx).toBeGreaterThan(0);
    expect(s.vx).toBeLessThan(3 - h.impact * (1 + p.TRAFFIC_RESTITUTION) * (1 - p.TRAFFIC_SHARE));
  });

  it('sev ≥ TRAFFIC_DRIFT_CANCEL_SEV cancels a drift, a lighter hit does not', () => {
    const mk = (impact: number) => {
      const s = car(0, -(p.CAR_LENGTH + 4.4) / 2 + 0.1, 0, 24 + impact);
      s.drifting = true;
      s.driftDir = 1;
      collideCarMoving(s, pos(), [sedan(0, 0, 24)], 1, never, p, []);
      return s;
    };
    const hard = mk(p.TRAFFIC_FULL_IMPACT * p.TRAFFIC_DRIFT_CANCEL_SEV + 0.5);
    expect(hard.drifting).toBe(false);
    expect(hard.driftEnd).toBe('cancel');
    const soft = mk(p.TRAFFIC_FULL_IMPACT * p.TRAFFIC_DRIFT_CANCEL_SEV - 1);
    expect(soft.drifting).toBe(true);
  });
});

describe('RaceSim traffic contact (SPEC 1.4 step 7)', () => {
  const bayside = getCourseById('bayside')!;
  const course: CourseDef = {
    ...bayside,
    traffic: { seed: 1, laneChangeProb: 0, streams: [], handPlaced: [{ id: 0, type: 'sedan', lane: 1, s0: 160, v: 24 }] },
  };

  it('a rear-end bumps the traffic car forward, counts once and is not penalised again while ignored', () => {
    const sim = new RaceSim(course);
    const tc = sim.traffic.cars[0];
    // put the player right behind the traffic car at 50 m/s, flat out
    sim.traffic.step(0, 0);
    const p0 = sim.track.toWorld(tc.s - 4.5, tc.d, { x: 0, y: 0, z: 0 });
    const f = sim.track.sampleAt(tc.s - 4.5, sim.tracker.frame);
    resetCarState(sim.car, p0.x, p0.z, f.psi, 50);
    sim.tracker.reset(tc.s - 4.5, tc.d);
    sim.tracker.update(p0.x, p0.z);
    const inp = { throttle: 1, brake: 0, steer: 0, drift: false };
    const hitTimes: number[] = [];
    for (let i = 0; i < 3 / FIXED_DT; i++) {
      sim.step(inp, FIXED_DT, true);
      for (let k = 0; k < sim.trafficHitCount; k++) hitTimes.push(sim.t);
    }
    expect(hitTimes.length).toBeGreaterThanOrEqual(1);
    expect(sim.run.contactsTraffic).toBe(hitTimes.length);
    for (let i = 1; i < hitTimes.length; i++) {
      expect(hitTimes[i] - hitTimes[i - 1]).toBeGreaterThanOrEqual(p.TRAFFIC_IGNORE_TIME - 1e-9);
    }
    expect(tc.sb).toBeGreaterThan(3); // pushed ahead of its schedule
    expect(Math.abs(tc.db)).toBeLessThanOrEqual(p.TRAFFIC_BUMP_MAX_LAT);
  });
});
