import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import {
  addSpeed,
  carSpeed,
  createCarState,
  endDrift,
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
  drift: false,
  ...o,
});

function carAt(speed: number): CarState {
  const s = createCarState();
  resetCarState(s, 0, 0, 0, speed);
  return s;
}

function run(s: CarState, inp: DriveInput, seconds: number): void {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) stepCar(s, inp, FIXED_DT, TUNING);
}

/** Start a drift in direction `dir` with one step of full steer. */
function startDrift(s: CarState, dir: 1 | -1): void {
  stepCar(s, input({ drift: true, steer: dir, throttle: 1 }), FIXED_DT, TUNING);
}

function measureRadius(s: CarState, inp: DriveInput, seconds: number): number {
  let phiPrev = Math.atan2(s.vx, s.vz);
  let turned = 0;
  let dist = 0;
  for (let i = 0; i < Math.round(seconds / FIXED_DT); i++) {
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

describe('drift – start (SPEC 3.4)', () => {
  it('drift button + steer at speed starts a drift in the steer direction', () => {
    const s = carAt(40);
    startDrift(s, 1);
    expect(s.drifting).toBe(true);
    expect(s.driftDir).toBe(1);
    expect(s.driftTime).toBeCloseTo(FIXED_DT, 12);
    const t = carAt(40);
    startDrift(t, -1);
    expect(t.driftDir).toBe(-1);
  });

  it('does not start below DRIFT_MIN_SPEED (15 m/s)', () => {
    const s = carAt(14.5);
    run(s, input({ drift: true, steer: 1 }), 0.5);
    expect(s.drifting).toBe(false);
    const t = carAt(15.5);
    startDrift(t, 1);
    expect(t.drifting).toBe(true);
  });

  it('pressing without steer does not drift (hop only), even if steering after the buffer', () => {
    const s = carAt(40);
    run(s, input({ drift: true }), 0.2); // buffer (0.12 s) expires
    expect(s.drifting).toBe(false);
    expect(s.pressAge).toBeCloseTo(0.2 - FIXED_DT, 9);
    run(s, input({ drift: true, steer: 1 }), 0.5);
    expect(s.drifting).toBe(false);
  });

  it('steer within the input buffer after the press starts the drift', () => {
    const s = carAt(40);
    run(s, input({ drift: true }), 0.05);
    expect(s.drifting).toBe(false);
    run(s, input({ drift: true, steer: 1 }), 2 * FIXED_DT);
    expect(s.drifting).toBe(true);
  });

  it('steer below the dead zone does not pick a direction', () => {
    const s = carAt(40);
    run(s, input({ drift: true, steer: TUNING.DRIFT_STEER_DEADZONE * 0.9 }), 0.3);
    expect(s.drifting).toBe(false);
  });

  it('pressAge resets on every press and keeps counting', () => {
    const s = carAt(40);
    run(s, input(), 0.1);
    expect(s.pressAge).toBeGreaterThan(1);
    stepCar(s, input({ drift: true }), FIXED_DT, TUNING);
    expect(s.pressAge).toBe(0);
    run(s, input({ drift: true }), 0.1);
    expect(s.pressAge).toBeCloseTo(0.1, 9);
  });
});

describe('drift – hold (SPEC 3.4 / 3.5)', () => {
  // SPEC 3.5 table at 50 m/s: wide 313 m, neutral 147 m, tight 96 m
  const cases: [string, number, number][] = [
    ['tight (steer in)', 1, 96],
    ['neutral', 0, 147],
    ['wide (counter-steer)', -1, 313],
  ];
  for (const [name, steer, expected] of cases) {
    it(`50 m/s ${name}: radius ${expected} m ± 5%`, () => {
      for (const dir of [1, -1] as const) {
        const s = carAt(50);
        startDrift(s, dir);
        const r = measureRadius(s, input({ drift: true, steer: steer * dir, throttle: 1 }), 0.5);
        expect(s.drifting).toBe(true);
        expect(Math.abs(r - expected) / expected).toBeLessThan(0.05);
      }
    });
  }

  // θ follows the rotating target φ + βT with a first-order response, so it settles with a
  // steady lag of ω / DRIFT_YAW_RESPONSE (ω = aLat / v) toward a smaller drift angle.
  const settledSlipDeg = (targetDeg: number, aLat: number, v: number) =>
    targetDeg - (aLat / v / TUNING.DRIFT_YAW_RESPONSE) / DEG;

  it('right drift turns right with slip < 0 settling at the target angle (minus follow lag)', () => {
    const s = carAt(45);
    startDrift(s, 1);
    run(s, input({ drift: true, steer: 1, throttle: 1 }), 1);
    expect(s.heading).toBeLessThan(0);
    expect(s.slip).toBeLessThan(0);
    const exp = settledSlipDeg(TUNING.DRIFT_SLIP_TIGHT, TUNING.DRIFT_ALAT_TIGHT, carSpeed(s));
    expect(Math.abs(Math.abs(s.slip) / DEG - exp)).toBeLessThan(1);
    const t = carAt(45);
    startDrift(t, -1);
    run(t, input({ drift: true, steer: 0, throttle: 1 }), 1);
    expect(t.heading).toBeGreaterThan(0);
    expect(t.slip).toBeGreaterThan(0);
    const expN = settledSlipDeg(
      (TUNING.DRIFT_SLIP_WIDE + TUNING.DRIFT_SLIP_TIGHT) / 2,
      (TUNING.DRIFT_ALAT_WIDE + TUNING.DRIFT_ALAT_TIGHT) / 2,
      carSpeed(t),
    );
    expect(Math.abs(t.slip / DEG - expN)).toBeLessThan(1);
  });

  it('direction stays fixed while held (counter-steer only widens the line)', () => {
    const s = carAt(45);
    startDrift(s, 1);
    run(s, input({ drift: true, steer: -1, throttle: 1 }), 1);
    expect(s.drifting).toBe(true);
    expect(s.driftDir).toBe(1);
    expect(s.slip).toBeLessThan(0);
  });

  it('steady drift speed at full throttle ≈ 47.8 m/s', () => {
    const s = carAt(50);
    startDrift(s, 1);
    run(s, input({ drift: true, steer: 0, throttle: 1 }), 8);
    expect(s.drifting).toBe(true);
    expect(Math.abs(carSpeed(s) - 47.8)).toBeLessThan(0.3);
  });

  it('addSpeed while drifting adds along the velocity', () => {
    const s = carAt(40);
    startDrift(s, 1);
    run(s, input({ drift: true, steer: 1, throttle: 1 }), 0.5);
    const v = carSpeed(s);
    const dirX = s.vx / v;
    addSpeed(s, 4, TUNING);
    expect(carSpeed(s)).toBeCloseTo(v + 4, 9);
    expect(s.vx / carSpeed(s)).toBeCloseTo(dirX, 12);
  });
});

describe('drift – end (SPEC 3.4)', () => {
  it('release: driftEnd = release for one step, speed kept within 2% while the nose lines up', () => {
    const s = carAt(48);
    startDrift(s, 1);
    run(s, input({ drift: true, steer: 1, throttle: 1 }), 1.5);
    const before = carSpeed(s);
    stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING);
    expect(s.drifting).toBe(false);
    expect(s.driftEnd).toBe('release');
    expect(s.gripBlend).toBeCloseTo(FIXED_DT / TUNING.GRIP_RECOVERY_TIME, 9);
    let minSpeed = carSpeed(s);
    stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING);
    expect(s.driftEnd).toBe('none');
    for (let i = 0; i < 0.6 / FIXED_DT; i++) {
      stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING);
      minSpeed = Math.min(minSpeed, carSpeed(s));
    }
    expect(minSpeed).toBeGreaterThanOrEqual(before * 0.98);
    expect(s.gripBlend).toBe(1);
    expect(Math.abs(s.slip)).toBeLessThan(3 * DEG);
  });

  it('cancel below DRIFT_EXIT_SPEED; holding the button does not restart it', () => {
    const s = carAt(20);
    startDrift(s, 1);
    let ended = false;
    for (let i = 0; i < 3 / FIXED_DT && !ended; i++) {
      stepCar(s, input({ drift: true, steer: 1, brake: 1 }), FIXED_DT, TUNING);
      if (!s.drifting) {
        ended = true;
        expect(s.driftEnd).toBe('cancel');
        expect(carSpeed(s)).toBeLessThan(TUNING.DRIFT_EXIT_SPEED + 0.5);
      }
    }
    expect(ended).toBe(true);
    addSpeed(s, 20, TUNING);
    run(s, input({ drift: true, steer: 1, throttle: 1 }), 0.5);
    expect(s.drifting).toBe(false);
    // re-press starts a new drift
    stepCar(s, input({ steer: 1, throttle: 1 }), FIXED_DT, TUNING);
    startDrift(s, 1);
    expect(s.drifting).toBe(true);
  });

  it('switching direction needs a release and re-press', () => {
    const s = carAt(45);
    startDrift(s, 1);
    run(s, input({ drift: true, steer: 1, throttle: 1 }), 0.5);
    stepCar(s, input({ steer: -1, throttle: 1 }), FIXED_DT, TUNING);
    expect(s.driftEnd).toBe('release');
    startDrift(s, -1);
    expect(s.drifting).toBe(true);
    expect(s.driftDir).toBe(-1);
  });

  it('endDrift only acts while drifting', () => {
    const s = carAt(45);
    endDrift(s, 'cancel');
    expect(s.driftEnd).toBe('none');
    expect(s.gripBlend).toBe(1);
    startDrift(s, 1);
    endDrift(s, 'cancel');
    expect(s.drifting).toBe(false);
    expect(s.driftEnd).toBe('cancel');
    expect(s.gripBlend).toBe(0);
    endDrift(s, 'release');
    expect(s.driftEnd).toBe('cancel');
  });

  it('a drift never starts while rolling backwards', () => {
    const s = createCarState();
    resetCarState(s, 0, 0, Math.PI, -20); // heading +π, moving toward +Z → reversing
    run(s, input({ drift: true, steer: 1 }), 0.2);
    expect(s.drifting).toBe(false);
  });
});
