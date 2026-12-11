// Post-crash slide (SPEC 11.1 / 11.7, TASKS 5-4): the speed falls monotonically to a stop, the spin
// decays, and the wreck is deterministic.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { RaceSim } from '../src/gameplay/RaceSim';
import { Wreck } from '../src/gameplay/Wreck';
import { carSpeed, createCarState, resetCarState, type DriveInput } from '../src/physics/CarPhysics';

const DT = FIXED_DT;

describe('Wreck.step (SPEC 11.1)', () => {
  it('speed decreases monotonically and stops; the spin decays', () => {
    const car = createCarState();
    resetCarState(car, 0, 0, 0, 50);
    const w = new Wreck();
    w.begin(car, 1);
    let v = carSpeed(car);
    let spin = Infinity;
    for (let i = 0; i < 8 / DT; i++) {
      w.step(car, DT);
      const nv = carSpeed(car);
      expect(nv).toBeLessThanOrEqual(v);
      expect(Math.abs(car.yawRate)).toBeLessThanOrEqual(spin);
      v = nv;
      spin = Math.abs(car.yawRate);
    }
    expect(v).toBe(0);
    expect(spin).toBeLessThan(0.01);
    expect(car.drifting).toBe(false);
  });

  it('spins toward the crash side', () => {
    const a = createCarState();
    const b = createCarState();
    resetCarState(a, 0, 0, 0, 40);
    resetCarState(b, 0, 0, 0, 40);
    const wa = new Wreck();
    const wb = new Wreck();
    wa.begin(a, 1);
    wb.begin(b, -1);
    for (let i = 0; i < 60; i++) {
      wa.step(a, DT);
      wb.step(b, DT);
    }
    expect(a.heading).toBeGreaterThan(0);
    expect(b.heading).toBeLessThan(0);
  });

  it('a crashed RaceSim slides the same way twice (determinism) and ignores the input', () => {
    const bayside = getCourseById('bayside')!;
    const run = (inpAfter: DriveInput) => {
      const sim = new RaceSim(bayside, undefined, { trafficSeed: 5 });
      const full: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };
      for (let i = 0; i < 300; i++) sim.step(full, DT, true);
      sim.crash('van', -1);
      for (let i = 0; i < 360; i++) sim.step(inpAfter, DT, true);
      return [sim.car.x, sim.car.z, sim.car.heading, carSpeed(sim.car), sim.tw];
    };
    const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    const mash: DriveInput = { throttle: 1, brake: 0, steer: 1, drift: true };
    const a = run(idle);
    expect(run(idle)).toEqual(a);
    expect(run(mash)).toEqual(a);
  });
});
