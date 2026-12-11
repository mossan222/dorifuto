import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import {
  addSpeed,
  carSpeed,
  createCarState,
  forwardSpeed,
  resetCarState,
  stepCar,
  type CarState,
  type DriveInput,
  type PhysicsMods,
} from '../src/physics/CarPhysics';
import { DEG } from '../src/physics/math2d';

const input = (o: Partial<DriveInput> = {}): DriveInput => ({
  throttle: 0,
  brake: 0,
  steer: 0,
  drift: false,
  ...o,
});

function run(s: CarState, inp: DriveInput, seconds: number, mods?: PhysicsMods): void {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) stepCar(s, inp, FIXED_DT, TUNING, mods);
}

function carAt(speed: number): CarState {
  const s = createCarState();
  resetCarState(s, 0, 0, 0, speed);
  return s;
}

/** Path radius over `seconds`: travelled distance / change of the velocity direction. */
function measureRadius(s: CarState, inp: DriveInput, seconds: number): number {
  let phiPrev = Math.atan2(s.vx, s.vz);
  let turned = 0;
  let dist = 0;
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) {
    stepCar(s, inp, FIXED_DT, TUNING);
    const phi = Math.atan2(s.vx, s.vz);
    let d = phi - phiPrev;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    turned += d;
    phiPrev = phi;
    dist += carSpeed(s) * FIXED_DT;
  }
  return dist / Math.abs(turned);
}

describe('CarPhysics – high-speed grip (SPEC 3.3)', () => {
  it('full throttle for 10 s reaches the steady speed 50.1 ± 0.5 m/s', () => {
    const s = carAt(0);
    run(s, input({ throttle: 1 }), 10);
    expect(Math.abs(carSpeed(s) - 50.1)).toBeLessThan(0.5);
  });

  it('0 → 45 m/s in about 3.8 s', () => {
    const s = carAt(0);
    let t = 0;
    while (carSpeed(s) < 45 && t < 10) {
      stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING);
      t += FIXED_DT;
    }
    expect(t).toBeGreaterThan(3.3);
    expect(t).toBeLessThan(4.3);
  });

  it('full steer at 50 m/s turns no tighter than R 150 m (lateral-g limit)', () => {
    const s = carAt(50);
    run(s, input({ throttle: 1, steer: 1 }), 0.5); // settle
    const r = measureRadius(s, input({ throttle: 1, steer: 1 }), 2);
    expect(r).toBeGreaterThanOrEqual(150);
    expect(r).toBeLessThan(175);
    expect(s.drifting).toBe(false);
  });

  it('capBonus 0.2 lifts the cap to 62.4 m/s; removing it decays at OVERSPEED_DECEL', () => {
    const mods: PhysicsMods = { capBonus: 0.2, boostAccel: 0 };
    const s = carAt(0);
    addSpeed(s, 70, TUNING);
    // above the cap: overspeed decel + drag every step, stopping exactly at the cap
    let t = 0;
    while (carSpeed(s) > 62.4 + 1e-9) {
      const prev = carSpeed(s);
      stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING, mods);
      expect(prev - carSpeed(s)).toBeGreaterThanOrEqual(TUNING.OVERSPEED_DECEL * FIXED_DT - 1e-9);
      t += FIXED_DT;
    }
    expect(t).toBeLessThan(1.5);
    expect(carSpeed(s)).toBeCloseTo(62.4, 6);
    // then never above the boosted cap; throttle alone settles a bit below it (drag)
    let max = 0;
    for (let i = 0; i < 3 / FIXED_DT; i++) {
      stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING, mods);
      max = Math.max(max, carSpeed(s));
    }
    expect(max).toBeLessThanOrEqual(62.4 + 1e-9);
    expect(carSpeed(s)).toBeGreaterThan(59);
    // with boost accel (Lv3 values) the steady speed is ≈ 61 m/s (SPEC 3.5)
    run(s, input({ throttle: 1 }), 4, { capBonus: 0.2, boostAccel: 20 });
    expect(Math.abs(carSpeed(s) - 61)).toBeLessThan(0.5);

    // boost over: back toward the base cap at ≈ 6 m/s² (+ drag), not instantly
    const v0 = carSpeed(s);
    run(s, input({ throttle: 1 }), 0.5);
    const drop = v0 - carSpeed(s);
    expect(drop).toBeGreaterThan(TUNING.OVERSPEED_DECEL * 0.5);
    expect(drop).toBeLessThan((TUNING.OVERSPEED_DECEL + 2.5) * 0.5);
    run(s, input({ throttle: 1 }), 6);
    expect(Math.abs(carSpeed(s) - 50.1)).toBeLessThan(0.5);
  });

  it('boostAccel pushes the car without throttle, and is ignored while braking hard', () => {
    const mods: PhysicsMods = { capBonus: 0.2, boostAccel: 20 };
    const a = carAt(40);
    run(a, input(), 1, mods);
    expect(carSpeed(a)).toBeGreaterThan(45);
    const b = carAt(40);
    run(b, input({ brake: 1 }), 0.5, mods);
    expect(carSpeed(b)).toBeLessThan(30);
  });

  it('addSpeed adds along the heading and clamps at MAX_SPEED_ABS', () => {
    const s = carAt(30);
    addSpeed(s, 5, TUNING);
    expect(forwardSpeed(s)).toBeCloseTo(35, 9);
    addSpeed(s, 100, TUNING);
    expect(carSpeed(s)).toBeCloseTo(TUNING.MAX_SPEED_ABS, 9);
    run(s, input({ throttle: 1 }), 0.1);
    expect(carSpeed(s)).toBeLessThanOrEqual(TUNING.MAX_SPEED_ABS);
  });

  it('braking never makes the car go backwards on its own', () => {
    const s = carAt(20);
    let minVF = Infinity;
    for (let i = 0; i < 5 / FIXED_DT && forwardSpeed(s) > 0.05; i++) {
      stepCar(s, input({ brake: 1 }), FIXED_DT, TUNING);
      minVF = Math.min(minVF, forwardSpeed(s));
    }
    expect(minVF).toBeGreaterThanOrEqual(0);
    run(s, input(), 1);
    expect(forwardSpeed(s)).toBeGreaterThanOrEqual(0);
    expect(carSpeed(s)).toBeLessThan(0.05);
  });

  it('holding brake at standstill engages reverse after a short delay', () => {
    const s = carAt(0);
    run(s, input({ brake: 1 }), TUNING.REVERSE_ENGAGE_DELAY * 0.8);
    expect(forwardSpeed(s)).toBeCloseTo(0, 5);
    run(s, input({ brake: 1 }), 1.5);
    expect(forwardSpeed(s)).toBeLessThan(-1);
    expect(forwardSpeed(s)).toBeGreaterThanOrEqual(-TUNING.MAX_SPEED_REV);
  });

  it('right steer decreases heading', () => {
    const s = carAt(10);
    run(s, input({ throttle: 0.3, steer: 1 }), 0.5);
    expect(s.heading).toBeLessThan(0);
    const t = carAt(10);
    run(t, input({ throttle: 0.3, steer: -1 }), 0.5);
    expect(t.heading).toBeGreaterThan(0);
  });

  it('a stopped car does not yaw', () => {
    const s = carAt(3);
    run(s, input({ steer: 1, brake: 1 }), 0.2);
    run(s, input({ steer: 1 }), 0.5);
    expect(carSpeed(s)).toBeLessThan(0.05);
    expect(Math.abs(s.yawRate)).toBeLessThan(1 * DEG);
  });

  it('cornering without the drift button never drifts', () => {
    const s = carAt(50);
    run(s, input({ throttle: 1, steer: 1 }), 3);
    expect(s.drifting).toBe(false);
    expect(Math.abs(s.slip)).toBeLessThan(TUNING.MAX_SLIP * DEG);
  });
});
