// Determinism (SPEC 0.3 / 10.5): the same input sequence gives exactly the same state.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { autopilot, type AutopilotTrafficCar } from '../src/gameplay/Autopilot';
import { RaceSim, type RaceSimOptions } from '../src/gameplay/RaceSim';
import type { CourseDef } from '../src/courses/CourseTypes';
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

// v1.1 (SPEC 10.5, TASKS 5-14): bosozoku 'on' and a course jump — the bot's inputs (traffic avoidance,
// gang band, straight take-off) replayed twice give the same state, airborne and gang stats included.
describe('determinism v1.1 (bosozoku on, jumps)', () => {
  const skyline = getCourseById('skyline')!;
  const early: CourseDef = { ...skyline, bosozoku: { sRange: [300, 700] } };
  const opts: RaceSimOptions = { trafficSeed: 3, bosozoku: 'on', bosozokuPattern: 'trio' };

  function record(course: CourseDef, seconds: number): DriveInput[] {
    const sim = new RaceSim(course, undefined, opts);
    const cars: AutopilotTrafficCar[] = [];
    const list: DriveInput[] = [];
    const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    for (let i = 0; i < seconds / FIXED_DT && !sim.timing.finished; i++) {
      autopilot(sim.car, sim.tracker.frame, sim.track, sim.autopilotCars(cars), inp, undefined, undefined, undefined, sim.tracker.sU, sim.jumps);
      list.push({ ...inp });
      sim.step(inp, FIXED_DT, true);
    }
    return list;
  }

  function play(course: CourseDef, inputs: readonly DriveInput[]): RaceSim {
    const sim = new RaceSim(course, undefined, opts);
    for (const inp of inputs) sim.step(inp, FIXED_DT, true);
    return sim;
  }

  it('skyline v2 with an early trio and the 50 m road gap: two replays are identical', () => {
    const inputs = record(early, 110);
    const a = play(early, inputs);
    const b = play(early, inputs);
    expect(a.bosozoku?.pattern).toBe('trio');
    expect(a.timing.finished).toBe(true);
    expect(a.run.jumps).toBe(1);
    expect(a.run.gapClears).toBe(1);
    expect(a.car).toEqual(b.car);
    expect({ s: a.tracker.s, sU: a.tracker.sU, d: a.tracker.d }).toEqual({ s: b.tracker.s, sU: b.tracker.sU, d: b.tracker.d });
    expect(a.traffic.cars).toEqual(b.traffic.cars);
    expect(a.timing.splits).toEqual(b.timing.splits);
    expect(a.run).toEqual(b.run);
  }, 60000);
});
