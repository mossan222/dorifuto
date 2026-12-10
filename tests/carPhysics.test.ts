import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import {
  carSpeed,
  createCarState,
  forwardSpeed,
  resetCarState,
  stepCar,
  type CarState,
  type DriveInput,
} from '../src/physics/CarPhysics';
import { DEG } from '../src/physics/math2d';

const input = (o: Partial<DriveInput> = {}): DriveInput => ({
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  ...o,
});

function run(s: CarState, inp: DriveInput, seconds: number): void {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) stepCar(s, inp, FIXED_DT, TUNING);
}

function carAt(speed: number): CarState {
  const s = createCarState();
  resetCarState(s, 0, 0, 0, speed);
  return s;
}

describe('CarPhysics – grip', () => {
  it('full throttle for 10s stays at or below max speed', () => {
    const s = carAt(0);
    let max = 0;
    for (let i = 0; i < 10 / FIXED_DT; i++) {
      stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING);
      max = Math.max(max, carSpeed(s));
    }
    expect(max).toBeLessThanOrEqual(TUNING.MAX_SPEED_FWD);
    expect(max).toBeGreaterThan(20);
  });

  it('braking never makes the car go backwards on its own', () => {
    const s = carAt(20);
    let minVF = Infinity;
    // brake until stop, then release immediately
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

  it('normal cornering does not start a drift', () => {
    const s = carAt(12);
    run(s, input({ throttle: 0.5, steer: 0.5 }), 2);
    expect(s.drifting).toBe(false);
  });
});

describe('CarPhysics – drift', () => {
  it('handbrake + full steer at 15 m/s for 0.5s starts a big drift', () => {
    const s = carAt(15);
    run(s, input({ handbrake: true, steer: 1 }), 0.5);
    expect(s.drifting).toBe(true);
    expect(Math.abs(s.slip)).toBeGreaterThan(20 * DEG);
  });

  it('a short handbrake flick drift ends within 1.2s after releasing all inputs', () => {
    const s = carAt(15);
    run(s, input({ handbrake: true, steer: 1 }), 0.25);
    expect(s.drifting).toBe(true);
    let endedAt = -1;
    for (let i = 0; i < 2 / FIXED_DT; i++) {
      stepCar(s, input(), FIXED_DT, TUNING);
      if (!s.drifting) {
        endedAt = i * FIXED_DT;
        break;
      }
    }
    expect(endedAt).toBeGreaterThanOrEqual(0);
    expect(endedAt).toBeLessThanOrEqual(1.2); // v0.2: stronger handbrake yaw → bigger slip to recover
  });

  it('power drift: slip angle never exceeds MAX_SLIP once the handbrake is released', () => {
    const s = carAt(25);
    run(s, input({ handbrake: true, steer: 1 }), 0.2);
    let maxSlip = 0;
    for (let i = 0; i < 3 / FIXED_DT; i++) {
      stepCar(s, input({ steer: 1, throttle: 1 }), FIXED_DT, TUNING);
      maxSlip = Math.max(maxSlip, Math.abs(s.slip));
    }
    expect(maxSlip).toBeLessThanOrEqual(TUNING.MAX_SLIP * DEG + 1e-6);
  });

  it('with the handbrake held the slip is bounded by MAX_SLIP_HANDBRAKE', () => {
    const s = carAt(25);
    let maxSlip = 0;
    for (let i = 0; i < 3 / FIXED_DT; i++) {
      stepCar(s, input({ handbrake: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
      maxSlip = Math.max(maxSlip, Math.abs(s.slip));
    }
    expect(maxSlip).toBeLessThanOrEqual(TUNING.MAX_SLIP_HANDBRAKE * DEG + 1e-6);
  });

  it('grip fully recovers after the drift', () => {
    const s = carAt(15);
    run(s, input({ handbrake: true, steer: 1 }), 0.4);
    run(s, input({ throttle: 0.5 }), 2);
    expect(s.drifting).toBe(false);
    expect(s.gripBlend).toBe(1);
  });
});

/** Run until stopped (or `max` s); returns elapsed time. */
function runToStop(s: CarState, inp: (t: number) => DriveInput, max = 6, onStep?: (s: CarState) => void): number {
  let t = 0;
  while (t < max) {
    stepCar(s, inp(t), FIXED_DT, TUNING);
    t += FIXED_DT;
    onStep?.(s);
    if (carSpeed(s) < 0.05 && Math.abs(s.yawRate) < 1 * DEG) break;
  }
  return t;
}

describe('CarPhysics – handbrake turn & sideways slide (drift parking)', () => {
  it('Space + full steer swings the nose 90° in well under a second while the car keeps sliding straight on', () => {
    const s = carAt(15);
    let t = 0;
    while (s.heading > -85 * DEG && t < 2) {
      stepCar(s, input({ handbrake: true, steer: 1 }), FIXED_DT, TUNING);
      t += FIXED_DT;
    }
    expect(t).toBeLessThan(0.8);
    // still travelling mostly along the original direction (+Z) → sideways relative to the car
    expect(s.vz).toBeGreaterThan(3 * Math.abs(s.vx));
    expect(Math.abs(s.slip)).toBeGreaterThan(75 * DEG);
  });

  it('holding the steer longer keeps rotating to 180°', () => {
    const s = carAt(15);
    let t = 0;
    while (s.heading > -175 * DEG && t < 3) {
      stepCar(s, input({ handbrake: true, steer: 1 }), FIXED_DT, TUNING);
      t += FIXED_DT;
    }
    expect(t).toBeLessThan(1.6);
  });

  it('releasing the steer (handbrake held) stops the rotation quickly', () => {
    const s = carAt(15);
    run(s, input({ handbrake: true, steer: 1 }), 0.4);
    const before = s.heading;
    run(s, input({ handbrake: true }), 0.4);
    expect(Math.abs(s.yawRate)).toBeLessThan(10 * DEG);
    expect(Math.abs(s.heading - before)).toBeLessThan(25 * DEG); // overshoot after letting go
  });

  it('the sideways slide stops by itself; the foot brake shortens it and never engages reverse', () => {
    const slide = (brake: boolean) => {
      const s = carAt(15);
      run(s, input({ handbrake: true, steer: 1 }), 0.45);
      const z0 = s.z;
      let minVF = Infinity;
      const t = runToStop(
        s,
        () => input({ handbrake: true, brake: brake ? 1 : 0 }),
        6,
        (c) => (minVF = Math.min(minVF, forwardSpeed(c))),
      );
      return { s, dist: s.z - z0, t, minVF };
    };
    const free = slide(false);
    const braked = slide(true);
    expect(carSpeed(free.s)).toBeLessThan(0.05);
    expect(free.t).toBeLessThan(3);
    expect(braked.dist).toBeLessThan(free.dist * 0.8);
    expect(braked.s.reverseEngaged).toBe(false);
    expect(braked.minVF).toBeGreaterThan(-0.5);
  });

  it('a slow sideways slide is not pushed along the nose when the handbrake is released', () => {
    const s = carAt(15);
    run(s, input({ handbrake: true, steer: 1 }), 0.45);
    while (carSpeed(s) > 2.5) stepCar(s, input({ handbrake: true }), FIXED_DT, TUNING);
    const hx = Math.sin(s.heading);
    const hz = Math.cos(s.heading);
    const x0 = s.x;
    const z0 = s.z;
    runToStop(s, () => input());
    const alongNose = (s.x - x0) * hx + (s.z - z0) * hz;
    expect(Math.abs(alongNose)).toBeLessThan(0.15);
    expect(carSpeed(s)).toBeLessThan(0.05);
  });
});
