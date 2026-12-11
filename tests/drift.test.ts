import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import {
  addSpeed,
  carSpeed,
  createCarState,
  endDrift,
  gripEase,
  resetCarState,
  stepCar,
  type CarState,
  type DriveInput,
} from '../src/physics/CarPhysics';
import { DEG, wrapPi } from '../src/physics/math2d';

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

  it('gripEase is a smoothstep on [0, 1]', () => {
    expect(gripEase(-1)).toBe(0);
    expect(gripEase(0)).toBe(0);
    expect(gripEase(0.5)).toBeCloseTo(0.5, 12);
    expect(gripEase(1)).toBe(1);
    expect(gripEase(2)).toBe(1);
    expect(gripEase(0.1)).toBeLessThan(0.1); // slow start: the sideways momentum lingers
  });
});

describe('drift – exit recovery (SPEC 3.3)', () => {
  /** Hold a tight drift at 40 m/s, then release into `after` and report the exit. */
  function exit(tuning: typeof TUNING, after: DriveInput, seconds = 0.5) {
    const s = carAt(40);
    for (let i = 0; i < 1.5 / FIXED_DT; i++) stepCar(s, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, tuning);
    const slip0 = Math.abs(s.slip);
    const phi0 = Math.atan2(s.vx, s.vz);
    const x0 = s.x;
    const z0 = s.z;
    const slipAt: number[] = [];
    for (let i = 0; i < seconds / FIXED_DT; i++) {
      stepCar(s, after, FIXED_DT, tuning);
      slipAt.push(Math.abs(s.slip));
    }
    const turn = -wrapPi(Math.atan2(s.vx, s.vz) - phi0) / DEG; // > 0 = toward the inside (right)
    const inside = (s.x - x0) * -Math.cos(phi0) + (s.z - z0) * Math.sin(phi0); // m right of the release line
    return { s, slip0, slipAt, turn, inside };
  }
  const legacy = { ...TUNING, DRIFT_EXIT_ALIGN: 0, DRIFT_EXIT_STEER_SCALE: 1, DRIFT_EXIT_THRUST_HEADING: 1, LAT_DRIFT_EXIT: 6, GRIP_RECOVERY_TIME: 0.25 };

  it('neutral release: the line keeps most of its direction while the nose swings out to meet it', () => {
    const r = exit(TUNING, input({ throttle: 1 }));
    expect(r.slip0).toBeGreaterThan(25 * DEG);
    expect(r.turn).toBeGreaterThan(0); // still carries through the corner a little
    expect(r.turn).toBeLessThan(16);
    expect(r.inside).toBeLessThan(4.5);
    expect(r.slipAt[Math.round(0.15 / FIXED_DT)]).toBeLessThan(r.slip0 * 0.5); // smooth, quick convergence
    expect(r.slipAt[r.slipAt.length - 1]).toBeLessThan(1 * DEG);
    const old = exit(legacy, input({ throttle: 1 }));
    expect(old.turn).toBeGreaterThan(r.turn + 15);
    expect(old.inside).toBeGreaterThan(r.inside * 2);
  });

  it('the nose aligns toward the velocity during recovery (DRIFT_EXIT_ALIGN)', () => {
    const noAlign = exit({ ...TUNING, DRIFT_EXIT_ALIGN: 0 }, input({ throttle: 1 }), 0.25);
    const aligned = exit(TUNING, input({ throttle: 1 }), 0.25);
    expect(aligned.turn).toBeLessThan(noAlign.turn - 5);
  });

  it('steer held in after the release bites gradually (DRIFT_EXIT_STEER_SCALE)', () => {
    const soft = exit(TUNING, input({ throttle: 1, steer: 1 }), 0.3);
    const full = exit({ ...TUNING, DRIFT_EXIT_STEER_SCALE: 1 }, input({ throttle: 1, steer: 1 }), 0.3);
    expect(soft.turn).toBeLessThan(full.turn);
    expect(soft.turn).toBeLessThan(18);
    // after the recovery the steering is back to full grip
    expect(soft.s.gripBlend).toBeLessThan(1);
    run(soft.s, input({ throttle: 1, steer: 1 }), TUNING.GRIP_RECOVERY_TIME);
    expect(soft.s.gripBlend).toBe(1);
  });

  it('addSpeed right after a release kicks between the velocity and the nose', () => {
    const s = carAt(40);
    for (let i = 0; i < 1.5 / FIXED_DT; i++) stepCar(s, input({ drift: true, steer: 1, throttle: 1 }), FIXED_DT, TUNING);
    stepCar(s, input({ throttle: 1 }), FIXED_DT, TUNING); // release step
    const phiV = Math.atan2(s.vx, s.vz);
    const vx = s.vx;
    const vz = s.vz;
    addSpeed(s, 5, TUNING);
    const kick = Math.atan2(s.vx - vx, s.vz - vz);
    const fromV = Math.abs(wrapPi(kick - phiV));
    const fromNose = Math.abs(wrapPi(kick - s.heading));
    expect(Math.hypot(s.vx - vx, s.vz - vz)).toBeCloseTo(5, 9);
    expect(fromV).toBeLessThan(fromNose); // mostly along the velocity at gripBlend ≈ 0
    expect(fromV + fromNose).toBeCloseTo(Math.abs(wrapPi(s.heading - phiV)), 9); // in between
  });
});

describe('drift – end (SPEC 3.4) cont.', () => {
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
