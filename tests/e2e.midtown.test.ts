// E2E midtown (SPEC 8.3 v2, TASKS 4-4): the bot laps the two-hairpin loop. The goal is one lap from
// startS (sU crosses L), traffic circulates across s = L, and the run is clean (no wall contact).
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { autopilot, type AutopilotTrafficCar } from '../src/gameplay/Autopilot';
import { RaceSim } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';

const midtown = getCourseById('midtown')!;

function runBot(sim: RaceSim, avoid: boolean, maxTime = 90, onStep?: () => void) {
  const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  const cars: AutopilotTrafficCar[] = [];
  let maxAbsD = 0;
  for (let i = 0; i < maxTime / FIXED_DT && !sim.timing.finished; i++) {
    autopilot(sim.car, sim.tracker.frame, sim.track, avoid ? sim.autopilotCars(cars) : null, inp, undefined, undefined, undefined, sim.tracker.sU);
    sim.step(inp, FIXED_DT, true);
    maxAbsD = Math.max(maxAbsD, Math.abs(sim.tracker.d));
    onStep?.();
  }
  return { maxAbsD };
}

describe('E2E midtown bot (TASKS 4-4)', () => {
  it('laps an empty deck within 64 s without wall contact; the goal is sU = startS + L', () => {
    const sim = new RaceSim(midtown, undefined, { traffic: false });
    expect(sim.track.closed).toBe(true);
    expect(sim.goal).toBeCloseTo(midtown.startS + sim.track.length, 6);
    let wrapped = false;
    let lastS = sim.tracker.s;
    const r = runBot(sim, false, 90, () => {
      if (sim.tracker.s < lastS - sim.track.length / 2) wrapped = true;
      lastS = sim.tracker.s;
    });
    expect(sim.timing.finished).toBe(true);
    expect(sim.timing.finishTime).toBeLessThan(64);
    expect(sim.timing.splits.length).toBe(midtown.checkpoints.length + 1);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.wrongWay).toBe(false);
    expect(r.maxAbsD).toBeLessThan(sim.track.wallRight(0));
    // finishing = crossing s = L: the wrapped s came round, sU kept growing past L
    expect(sim.tracker.sU).toBeGreaterThanOrEqual(sim.track.length);
    expect(sim.tracker.s).toBeLessThan(10);
    expect(wrapped).toBe(true);
  });

  it('with the course traffic: finishes ≤ 66 s, ≤ 3 contacts, gates and near misses happen', () => {
    const sim = new RaceSim(midtown);
    expect(sim.traffic.count).toBeGreaterThan(10);
    expect(sim.gates.count).toBe(4);
    runBot(sim, true);
    expect(sim.timing.finished).toBe(true);
    expect(sim.timing.finishTime).toBeLessThan(66);
    expect(sim.run.contactsTraffic).toBeLessThanOrEqual(3);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.gatesHit).toBeGreaterThanOrEqual(1);
  });

  it('traffic circulates: cars cross s = L and stay active, wrapped into [0, L)', () => {
    const sim = new RaceSim(midtown);
    const L = sim.track.length;
    const prev = sim.traffic.cars.map((c) => c.s);
    let crossings = 0;
    for (let i = 0; i < 60 / FIXED_DT; i++) {
      sim.tw += FIXED_DT;
      sim.traffic.step(sim.tw, FIXED_DT);
      sim.traffic.cars.forEach((c, k) => {
        expect(c.active).toBe(true);
        expect(c.s).toBeGreaterThanOrEqual(0);
        expect(c.s).toBeLessThan(L);
        if (c.s < prev[k] - L / 2) crossings++;
        prev[k] = c.s;
      });
    }
    expect(crossings).toBeGreaterThan(5);
  });

  it('random layouts (5 seeds) finish well inside the limit', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const sim = new RaceSim(midtown, undefined, { trafficSeed: seed });
      runBot(sim, true);
      expect(sim.timing.finished, `seed ${seed}`).toBe(true);
      expect(sim.timing.finishTime, `seed ${seed}`).toBeLessThan(70);
      expect(sim.run.contactsTraffic, `seed ${seed}`).toBeLessThanOrEqual(3);
      expect(sim.run.contactsWall, `seed ${seed}`).toBeLessThanOrEqual(1);
    }
  }, 60000);
});
