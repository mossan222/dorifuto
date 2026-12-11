import { describe, expect, it } from 'vitest';
import { MINI_TURBO, MT_SOURCES } from '../src/config/boost';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { Boost } from '../src/gameplay/Boost';
import { MiniTurbo } from '../src/gameplay/MiniTurbo';
import { createCarState, endDrift, resetCarState, stepCar, type CarState, type DriveInput } from '../src/physics/CarPhysics';
import { DEG, wrapPi } from '../src/physics/math2d';

const input = (o: Partial<DriveInput> = {}): DriveInput => ({ throttle: 0, brake: 0, steer: 0, drift: false, ...o });

function driftingCar(speed: number, dir: 1 | -1): CarState {
  const s = createCarState();
  resetCarState(s, 0, 0, 0, speed);
  stepCar(s, input({ drift: true, steer: dir, throttle: 1 }), FIXED_DT, TUNING);
  return s;
}

/** Time from drift start until each level is reached (full throttle, steer held). */
function levelTimes(steer: number, dir: 1 | -1 = 1, startSpeed = 50): number[] {
  const car = driftingCar(startSpeed, dir);
  const mt = new MiniTurbo();
  const times: number[] = [];
  let t = 0;
  mt.update(car, FIXED_DT, false);
  t += FIXED_DT;
  while (times.length < 3 && t < 10) {
    stepCar(car, input({ drift: true, steer: steer * dir, throttle: 1 }), FIXED_DT, TUNING);
    mt.update(car, FIXED_DT, false);
    t += FIXED_DT;
    if (mt.levelUp) times.push(t);
  }
  return times;
}

describe('MiniTurbo charge (SPEC 3.6)', () => {
  it('rate formula: angle and speed factors', () => {
    const mt = new MiniTurbo();
    const c = MINI_TURBO;
    expect(mt.rate(c.CHARGE_ANGLE_FROM, 40, false)).toBeCloseTo(c.CHARGE_RATE_BASE, 12);
    expect(mt.rate(-c.CHARGE_ANGLE_TO, 40, false)).toBeCloseTo(c.CHARGE_RATE_BASE + c.CHARGE_RATE_ANGLE, 12);
    expect(mt.rate(c.CHARGE_ANGLE_TO, 15, false)).toBeCloseTo((c.CHARGE_RATE_BASE + c.CHARGE_RATE_ANGLE) * 0.5, 12);
    expect(mt.rate(c.CHARGE_ANGLE_TO, 40, true)).toBeCloseTo((c.CHARGE_RATE_BASE + c.CHARGE_RATE_ANGLE) * c.CHARGE_SCRAPE_MULT, 12);
  });

  // SPEC 3.6 table: start a drift at 50 m/s, full throttle, steer held. Times from the drift start.
  const table: [string, number, [number, number, number]][] = [
    ['outside (k=0)', -1, [1.58, 3.29, 5.31]],
    ['neutral (k=0.5)', 0, [1.04, 2.1, 3.34]],
    ['inside (k=1)', 1, [0.79, 1.55, 2.46]],
  ];
  for (const [name, steer, expected] of table) {
    it(`level times ${name}: ${expected.join(' / ')} s ± 0.05`, () => {
      for (const dir of [1, -1] as const) {
        const got = levelTimes(steer, dir);
        expect(got.length).toBe(3);
        for (let i = 0; i < 3; i++) expect(Math.abs(got[i] - expected[i])).toBeLessThan(0.05);
      }
    });
  }

  it('release at level ≥ 1 fires that level once and clears the charge', () => {
    const car = driftingCar(50, 1);
    const mt = new MiniTurbo();
    for (let i = 0; i < 1.6 / FIXED_DT; i++) {
      stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
      expect(mt.update(car, FIXED_DT, false)).toBe(0);
    }
    expect(mt.level).toBe(2);
    stepCar(car, input({ throttle: 1 }), FIXED_DT, TUNING);
    expect(mt.update(car, FIXED_DT, false)).toBe(2);
    expect(mt.charge).toBe(0);
    expect(mt.level).toBe(0);
    stepCar(car, input({ throttle: 1 }), FIXED_DT, TUNING);
    expect(mt.update(car, FIXED_DT, false)).toBe(0);
  });

  it('release below level 1 fires nothing', () => {
    const car = driftingCar(50, 1);
    const mt = new MiniTurbo();
    for (let i = 0; i < 0.3 / FIXED_DT; i++) {
      stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
      mt.update(car, FIXED_DT, false);
    }
    expect(mt.charge).toBeGreaterThan(0);
    stepCar(car, input({ throttle: 1 }), FIXED_DT, TUNING);
    expect(mt.update(car, FIXED_DT, false)).toBe(0);
    expect(mt.charge).toBe(0);
  });

  it('cancel: charge = 0 and nothing fires', () => {
    const car = driftingCar(50, 1);
    const mt = new MiniTurbo();
    for (let i = 0; i < 2 / FIXED_DT; i++) {
      stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
      mt.update(car, FIXED_DT, false);
    }
    expect(mt.level).toBe(2);
    endDrift(car, 'cancel'); // e.g. a hard wall hit in the same step
    expect(mt.update(car, FIXED_DT, false)).toBe(0);
    expect(mt.cancelled).toBe(true);
    expect(mt.charge).toBe(0);
    expect(mt.level).toBe(0);
  });

  it('a fired turbo pushes along the exit line, not into the inside (SPEC 3.3 recovery / 3.7)', () => {
    // release a tight right drift at LV2, boost applied as in RaceSim, steer neutral
    const exitTurn = (tuning: typeof TUNING) => {
      const car = driftingCar(50, 1);
      const mt = new MiniTurbo();
      const boost = new Boost(undefined, undefined, tuning);
      const mods = { capBonus: 0, boostAccel: 0 };
      for (let i = 0; i < 1.6 / FIXED_DT; i++) {
        stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, tuning);
        mt.update(car, FIXED_DT, false);
      }
      const phi0 = Math.atan2(car.vx, car.vz);
      const v0 = Math.hypot(car.vx, car.vz);
      for (let i = 0; i < 0.5 / FIXED_DT; i++) {
        boost.mods(mods);
        stepCar(car, input({ throttle: 1 }), FIXED_DT, tuning, mods);
        const lv = mt.update(car, FIXED_DT, false);
        if (lv) boost.apply(MT_SOURCES[lv - 1], car);
        boost.update(FIXED_DT);
      }
      expect(Math.hypot(car.vx, car.vz)).toBeGreaterThan(v0 + 3); // the turbo still lands
      return Math.abs(wrapPi(Math.atan2(car.vx, car.vz) - phi0)) / DEG;
    };
    const turn = exitTurn(TUNING);
    expect(turn).toBeLessThan(18);
    // without the recovery blend (nose-only thrust, no alignment) the car dives much further in
    const legacy = exitTurn({ ...TUNING, DRIFT_EXIT_ALIGN: 0, DRIFT_EXIT_THRUST_HEADING: 1, LAT_DRIFT_EXIT: 6, GRIP_RECOVERY_TIME: 0.25 });
    expect(legacy).toBeGreaterThan(turn + 10);
  });

  it('scraping halves the charge rate; charge saturates at LV3', () => {
    const car = driftingCar(50, 1);
    const a = new MiniTurbo();
    const b = new MiniTurbo();
    for (let i = 0; i < 0.5 / FIXED_DT; i++) {
      stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
      a.update(car, FIXED_DT, false);
      b.update(car, FIXED_DT, true);
    }
    expect(b.charge).toBeCloseTo(a.charge * MINI_TURBO.CHARGE_SCRAPE_MULT, 9);
    a.addCharge(100);
    expect(a.charge).toBe(MINI_TURBO.LV3_THRESHOLD);
    expect(a.level).toBe(3);
  });

  it('addCharge reports level ups and segment fill', () => {
    const mt = new MiniTurbo();
    mt.addCharge(1.0);
    expect(mt.levelUp).toBe(1);
    expect(mt.segmentFill(1)).toBe(1);
    expect(mt.segmentFill(2)).toBe(0);
    mt.addCharge(0.55);
    expect(mt.segmentFill(2)).toBeCloseTo(0.5, 9);
    mt.reset();
    expect(mt.charge).toBe(0);
    expect(mt.level).toBe(0);
  });

  it('steady drift angle is the target minus the follow lag (SPEC 3.4)', () => {
    const car = driftingCar(50, 1);
    for (let i = 0; i < 3 / FIXED_DT; i++) stepCar(car, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
    const v = Math.hypot(car.vx, car.vz);
    const lagDeg = TUNING.DRIFT_ALAT_TIGHT / v / TUNING.DRIFT_YAW_RESPONSE / DEG;
    expect(Math.abs(Math.abs(car.slip) / DEG - (TUNING.DRIFT_SLIP_TIGHT - lagDeg))).toBeLessThan(0.3);
  });
});

