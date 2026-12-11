// E2E (SPEC 10.5): the autopilot bot drives Bayside from the grid to the goal on Node.
import { describe, expect, it } from 'vitest';
import { AP_CRUISE_FINISH } from '../src/config/autopilot';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { autopilot } from '../src/gameplay/Autopilot';
import { RaceSim } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';

const bayside = getCourseById('bayside')!;
// The bot learns to avoid traffic in TASKS 2-10; until then it races an empty highway.
const NO_TRAFFIC = { traffic: false };

function runBot(sim: RaceSim, maxTime = 120) {
  const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  let hardHits = 0;
  let maxAbsD = 0;
  for (let i = 0; i < maxTime / FIXED_DT && !sim.timing.finished; i++) {
    autopilot(sim.car, sim.tracker.frame, sim.track, null, inp);
    sim.step(inp, FIXED_DT, true);
    if (sim.wallHit.sev > 0.5) hardHits++;
    maxAbsD = Math.max(maxAbsD, Math.abs(sim.tracker.d));
  }
  return { hardHits, maxAbsD };
}

describe('E2E bayside bot (TASKS 1-15)', () => {
  it('finishes within 68 s without any wall contact', () => {
    const sim = new RaceSim(bayside, undefined, NO_TRAFFIC);
    const r = runBot(sim);
    expect(sim.timing.finished).toBe(true);
    expect(sim.timing.finishTime).toBeLessThan(68);
    expect(sim.timing.splits.length).toBe(bayside.checkpoints.length + 1);
    expect(r.hardHits).toBe(0);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.wrongWay).toBe(false);
    expect(r.maxAbsD).toBeLessThan(sim.track.wallRight(0));
  });

  it('after the goal the finish autopilot slows down and stops before the deck end', () => {
    const sim = new RaceSim(bayside, undefined, NO_TRAFFIC);
    runBot(sim);
    const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    for (let i = 0; i < 30 / FIXED_DT; i++) {
      autopilot(sim.car, sim.tracker.frame, sim.track, null, inp, AP_CRUISE_FINISH);
      sim.step(inp, FIXED_DT, false);
    }
    expect(Math.hypot(sim.car.vx, sim.car.vz)).toBeLessThan(1);
    expect(sim.tracker.s).toBeLessThan(sim.track.length - 2);
    expect(sim.wallHit.impact).toBe(0);
  });
});
