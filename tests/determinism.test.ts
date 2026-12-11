// Determinism (SPEC 0.3 / 10.5): the same input sequence gives exactly the same state.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { autopilot } from '../src/gameplay/Autopilot';
import { RaceSim } from '../src/gameplay/RaceSim';
import { mulberry32 } from '../src/render/builders/layoutUtils';
import type { DriveInput } from '../src/physics/CarPhysics';

const bayside = getCourseById('bayside')!;

/** Bot driving with pseudo-random drift bursts (exercises drift, mini turbo, boost and walls). */
function recordInputs(seconds: number): DriveInput[] {
  const sim = new RaceSim(bayside);
  const rnd = mulberry32(1234);
  const list: DriveInput[] = [];
  const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  let burst = 0;
  for (let i = 0; i < seconds / FIXED_DT; i++) {
    autopilot(sim.car, sim.tracker.frame, sim.track, null, inp);
    if (burst <= 0 && rnd() < 0.004) burst = 0.5 + rnd() * 1.5;
    if (burst > 0) {
      burst -= FIXED_DT;
      inp.drift = true;
      inp.throttle = 1;
      inp.steer = sim.tracker.frame.kappa < 0 ? 1 : -1;
    }
    list.push({ ...inp });
    sim.step(inp, FIXED_DT, true);
  }
  return list;
}

function replay(inputs: readonly DriveInput[]): RaceSim {
  const sim = new RaceSim(bayside);
  for (const inp of inputs) sim.step(inp, FIXED_DT, true);
  return sim;
}

describe('determinism', () => {
  it('replaying the same inputs twice gives an identical final state', () => {
    const inputs = recordInputs(40);
    const a = replay(inputs);
    const b = replay(inputs);
    expect(a.run.driftCount).toBeGreaterThan(0);
    expect(a.car).toEqual(b.car);
    expect({ s: a.tracker.s, sU: a.tracker.sU, d: a.tracker.d }).toEqual({ s: b.tracker.s, sU: b.tracker.sU, d: b.tracker.d });
    expect(a.miniTurbo.charge).toBe(b.miniTurbo.charge);
    expect(a.boost.remaining).toBe(b.boost.remaining);
    expect(a.timing.splits).toEqual(b.timing.splits);
    expect(a.run).toEqual(b.run);
  });

  it('reset() then replay reproduces a fresh run', () => {
    const inputs = recordInputs(10);
    const a = replay(inputs);
    a.reset();
    for (const inp of inputs) a.step(inp, FIXED_DT, true);
    const b = replay(inputs);
    expect(a.car).toEqual(b.car);
    expect(a.t).toBe(b.t);
  });
});
