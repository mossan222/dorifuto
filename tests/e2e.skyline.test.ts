// E2E skyline (SPEC 8.4 v3, TASKS 4-5): the bot drives the four-lane junction course — JCT hairpin,
// the 360° loop over its own approach, two merges — on an empty deck and through traffic.
import { describe, expect, it } from 'vitest';
import { AP_CRUISE_FINISH } from '../src/config/autopilot';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { autopilot, type AutopilotTrafficCar } from '../src/gameplay/Autopilot';
import { RaceSim } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';

const skyline = getCourseById('skyline')!;

function runBot(sim: RaceSim, avoid: boolean, maxTime = 110, onStep?: () => void) {
  const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  const cars: AutopilotTrafficCar[] = [];
  for (let i = 0; i < maxTime / FIXED_DT && !sim.timing.finished; i++) {
    autopilot(sim.car, sim.tracker.frame, sim.track, avoid ? sim.autopilotCars(cars) : null, inp, undefined, undefined, undefined, sim.tracker.sU);
    sim.step(inp, FIXED_DT, true);
    onStep?.();
  }
}

describe('E2E skyline bot (TASKS 4-5)', () => {
  it('finishes an empty deck within 78 s without wall contact; progress never jumps at the crossing', () => {
    const sim = new RaceSim(skyline, undefined, { traffic: false });
    let maxJump = 0;
    let last = sim.tracker.sU;
    let minLoopV = Infinity;
    const loop = findHairpins(skyline)[1];
    runBot(sim, false, 110, () => {
      maxJump = Math.max(maxJump, Math.abs(sim.tracker.sU - last));
      last = sim.tracker.sU;
      if (sim.tracker.s > loop.sStart && sim.tracker.s < loop.sEnd) minLoopV = Math.min(minLoopV, Math.hypot(sim.car.vx, sim.car.vz));
    });
    expect(sim.timing.finished).toBe(true);
    expect(sim.timing.finishTime).toBeLessThan(78);
    expect(sim.timing.splits.length).toBe(skyline.checkpoints.length + 1);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.wrongWay).toBe(false);
    expect(maxJump).toBeLessThan(1); // ≤ 75/120 m per step: never snapped to the other level
    // the loop is taken at hairpin pace (R65 grip limit ≈ 32 m/s)
    expect(minLoopV).toBeLessThan(33);
    expect(minLoopV).toBeGreaterThan(20);
  });

  it('after the goal the finish autopilot stops before the deck end', () => {
    const sim = new RaceSim(skyline, undefined, { traffic: false });
    runBot(sim, false);
    const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    for (let i = 0; i < 30 / FIXED_DT; i++) {
      autopilot(sim.car, sim.tracker.frame, sim.track, null, inp, AP_CRUISE_FINISH);
      sim.step(inp, FIXED_DT, false);
    }
    expect(Math.hypot(sim.car.vx, sim.car.vz)).toBeLessThan(1);
    expect(sim.tracker.s).toBeLessThan(sim.track.length - 2);
  });

  it('with the course traffic (four lanes, dense): finishes ≤ 80 s, ≤ 3 contacts, no wall contact', () => {
    const sim = new RaceSim(skyline);
    expect(sim.traffic.count).toBeGreaterThan(40);
    expect(sim.gates.count).toBe(6);
    expect(new Set(sim.traffic.defs.map((d) => d.lane)).size).toBe(4);
    runBot(sim, true);
    expect(sim.timing.finished).toBe(true);
    expect(sim.timing.finishTime).toBeLessThan(80);
    expect(sim.run.contactsTraffic).toBeLessThanOrEqual(3);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.gatesHit).toBeGreaterThanOrEqual(1);
    expect(sim.run.nearMissCount).toBeGreaterThanOrEqual(1);
  });

  it('random layouts (5 seeds) finish well inside the limit', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const sim = new RaceSim(skyline, undefined, { trafficSeed: seed });
      runBot(sim, true);
      expect(sim.timing.finished, `seed ${seed}`).toBe(true);
      expect(sim.timing.finishTime, `seed ${seed}`).toBeLessThan(95); // dense four-lane traffic can hold the bot up for a while
      expect(sim.run.contactsTraffic, `seed ${seed}`).toBeLessThanOrEqual(3);
      expect(sim.run.contactsWall, `seed ${seed}`).toBeLessThanOrEqual(1);
    }
  }, 60000);
});
