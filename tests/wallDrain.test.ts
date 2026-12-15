// v1.5 wall drain (SPEC_DRIFT_AND_SKINS 2): a wall hit while drifting drains the mini-turbo charge by
// BASE + PER_SEV·sev (≤ MAX) instead of cancelling the drift; hits within the 0.4 s cooldown drain only
// the largest one; at 0 the drift goes on and charges again from 0.
import { describe, expect, it } from 'vitest';
import { MINI_TURBO, type MiniTurboConfig } from '../src/config/boost';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { MiniTurbo } from '../src/gameplay/MiniTurbo';
import { createCarState, resetCarState, stepCar, type CarState, type DriveInput } from '../src/physics/CarPhysics';
import { DEG } from '../src/physics/math2d';
import { createTrackFrame, Track } from '../src/physics/track/Track';
import { collideWalls, createWallHit } from '../src/physics/WallCollision';
import { straightSource } from './fixtures';

const C = MINI_TURBO;
/** No charging: the drain alone moves the gauge. */
const NO_CHARGE: MiniTurboConfig = { ...MINI_TURBO, CHARGE_RATE_BASE: 0, CHARGE_RATE_ANGLE: 0 };
const input = (o: Partial<DriveInput> = {}): DriveInput => ({ throttle: 0, brake: 0, steer: 0, drift: false, ...o });

function driftingCar(): CarState {
  const s = createCarState();
  resetCarState(s, 0, 0, 0, 50);
  s.drifting = true;
  s.driftDir = 1;
  return s;
}

function charged(charge: number, cfg = NO_CHARGE): MiniTurbo {
  const mt = new MiniTurbo(cfg);
  mt.addCharge(charge);
  mt.levelUp = 0;
  return mt;
}

describe('wall drain amount', () => {
  it('config: 0.30 + 0.90·sev, at most 1.2, 0.4 s cooldown; the old cancel is off', () => {
    expect(C.WALL_DRAIN_BASE).toBe(0.3);
    expect(C.WALL_DRAIN_PER_SEV).toBe(0.9);
    expect(C.WALL_DRAIN_MAX).toBe(1.2);
    expect(C.WALL_DRAIN_COOLDOWN).toBe(0.4);
    expect(TUNING.WALL_DRIFT_CANCEL_ENABLED).toBe(false);
  });

  it('is proportional to sev, capped, and 0 below WALL_DRAIN_MIN_SEV', () => {
    const mt = new MiniTurbo();
    expect(mt.drainAmount(0)).toBe(0);
    expect(mt.drainAmount(C.WALL_DRAIN_MIN_SEV - 0.01)).toBe(0);
    expect(mt.drainAmount(0.5)).toBeCloseTo(0.75, 9);
    expect(mt.drainAmount(1)).toBeCloseTo(1.2, 9);
    expect(mt.drainAmount(5)).toBeCloseTo(1.2, 9);
  });
});

describe('MiniTurbo.update with a wall hit', () => {
  it('drains the charge, the level drops, the drift is not touched', () => {
    const car = driftingCar();
    const mt = charged(C.LV3_THRESHOLD);
    expect(mt.level).toBe(3);
    expect(mt.update(car, FIXED_DT, true, false, 0.5)).toBe(0);
    expect(mt.charge).toBeCloseTo(C.LV3_THRESHOLD - 0.75, 9);
    expect(mt.drained).toBeCloseTo(0.75, 9);
    expect(mt.level).toBe(2);
    expect(mt.levelDown).toBe(true);
    expect(mt.cancelled).toBe(false);
    expect(car.drifting).toBe(true);
  });

  it('a kiss below WALL_DRAIN_MIN_SEV drains nothing', () => {
    const mt = charged(2);
    mt.update(driftingCar(), FIXED_DT, true, false, 0.1);
    expect(mt.charge).toBe(2);
    expect(mt.drained).toBe(0);
  });

  it('cooldown: hits within 0.4 s drain only the largest one', () => {
    const car = driftingCar();
    const mt = charged(C.LV3_THRESHOLD);
    let total = 0;
    for (const sev of [0.3, 0.8, 0.5, 0.8, 0.2]) {
      mt.update(car, FIXED_DT, true, false, sev);
      total += mt.drained;
    }
    expect(total).toBeCloseTo(0.3 + 0.9 * 0.8, 9);
    expect(mt.charge).toBeCloseTo(C.LV3_THRESHOLD - (0.3 + 0.9 * 0.8), 9);
  });

  it('scraping along the wall for 2 s (a hit every step) never empties the gauge at once', () => {
    const car = driftingCar();
    const mt = charged(C.LV3_THRESHOLD);
    for (let i = 0; i < 2 / FIXED_DT; i++) mt.update(car, FIXED_DT, true, false, 0.5);
    expect(mt.charge).toBeCloseTo(C.LV3_THRESHOLD - 0.75, 9);
  });

  it('after the cooldown a new hit drains again', () => {
    const car = driftingCar();
    const mt = charged(C.LV3_THRESHOLD);
    mt.update(car, FIXED_DT, true, false, 1);
    for (let i = 0; i < Math.ceil(C.WALL_DRAIN_COOLDOWN / FIXED_DT) + 1; i++) mt.update(car, FIXED_DT, false, false, 0);
    mt.update(car, FIXED_DT, true, false, 1);
    expect(mt.charge).toBeCloseTo(C.LV3_THRESHOLD - 2 * 1.2, 9);
  });

  it('stops at 0, the drift goes on and charges again from 0', () => {
    const car = driftingCar();
    car.slip = 25 * DEG;
    const mt = charged(0.5, MINI_TURBO);
    mt.update(car, FIXED_DT, true, false, 1);
    expect(mt.drained).toBeCloseTo(0.5, 9);
    expect(mt.level).toBe(0);
    expect(car.drifting).toBe(true);
    const c0 = mt.charge;
    expect(c0).toBeLessThan(0.05); // 0 + one step of charging
    for (let i = 0; i < 30; i++) mt.update(car, FIXED_DT, false, false, 0);
    expect(mt.charge).toBeGreaterThan(c0);
  });

  it('no drain in the air or when not drifting', () => {
    const air = charged(2);
    air.update(driftingCar(), FIXED_DT, true, true, 1);
    expect(air.charge).toBe(2);
    const grip = charged(2);
    const car = driftingCar();
    car.drifting = false;
    grip.update(car, FIXED_DT, true, false, 1);
    expect(grip.drained).toBe(0);
  });

  it('a release on the step of a hit still fires the level held before (release first, no drain)', () => {
    const car = driftingCar();
    const mt = charged(C.LV2_THRESHOLD + 0.1);
    car.drifting = false;
    car.driftEnd = 'release';
    expect(mt.update(car, FIXED_DT, true, false, 1)).toBe(2);
  });
});

describe('a hard wall hit while drifting (physics + mini-turbo, RaceSim step 6 → 12)', () => {
  it('keeps the drift and only drains the charge', () => {
    const t = Track.fromSource(straightSource(600));
    const f = createTrackFrame();
    t.sampleAt(100, f);
    const car = createCarState();
    const w = { x: 0, y: 0, z: 0 };
    t.toWorld(100, 0, w);
    resetCarState(car, w.x, w.z, f.psi, 50);
    const mt = new MiniTurbo();
    // drift right for a while to charge up (as in a corner)
    stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
    for (let i = 0; i < 1.5 / FIXED_DT; i++) {
      stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
      mt.update(car, FIXED_DT, false);
    }
    expect(car.drifting).toBe(true);
    const before = mt.charge;
    expect(before).toBeGreaterThan(C.LV1_THRESHOLD);
    // then slam into the right wall (≈ 15° at 45 m/s → sev ≥ the old cancel threshold)
    const rel = -15 * DEG;
    const ed = (TUNING.CAR_LENGTH / 2) * Math.abs(Math.sin(rel)) + (TUNING.CAR_WIDTH / 2) * Math.abs(Math.cos(rel));
    t.toWorld(100, t.wallRight(100) - ed + 0.05, w);
    car.x = w.x;
    car.z = w.z;
    car.heading = f.psi + rel;
    car.vx = 45 * Math.sin(car.heading);
    car.vz = 45 * Math.cos(car.heading);
    t.project(car.x, car.z, 100, f);
    const hit = collideWalls(car, f, t, TUNING, createWallHit());
    expect(hit.sev).toBeGreaterThanOrEqual(TUNING.WALL_DRIFT_CANCEL_SEV);
    mt.update(car, FIXED_DT, hit.scraping, false, hit.sev);
    expect(car.drifting).toBe(true);
    expect(car.driftEnd).toBe('none');
    expect(mt.cancelled).toBe(false);
    expect(mt.drained).toBeCloseTo(Math.min(1.2, 0.3 + 0.9 * hit.sev), 9);
    expect(mt.charge).toBeLessThan(before);
    expect(mt.charge).toBeGreaterThan(0);
  });
});
