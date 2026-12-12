// E2E (SPEC 10.5, TASKS 1-15 / 2-10): the autopilot bot drives Bayside from the grid to the goal on
// Node — on an empty highway, and through the course traffic with avoidance (gates live).
// v1.1 (TASKS 5-14): no damage, no course-out, outcome 'goal'; with the bosozoku 'on' too.
import { describe, expect, it } from 'vitest';
import { AP_CRUISE_FINISH } from '../src/config/autopilot';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { autopilot } from '../src/gameplay/Autopilot';
import { RaceSim } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';
import { gangPassed, runBot } from './bot';

const bayside = getCourseById('bayside')!;
const NO_TRAFFIC = { traffic: false };

describe('E2E bayside bot (TASKS 1-15)', () => {
  it('finishes within 68 s without any wall contact', () => {
    const sim = new RaceSim(bayside, undefined, NO_TRAFFIC);
    const r = runBot(sim, false, 120);
    expect(sim.timing.finished).toBe(true);
    expect(sim.run.outcome).toBe('goal');
    expect(sim.timing.finishTime).toBeLessThan(68);
    expect(sim.timing.splits.length).toBe(bayside.checkpoints.length + 1);
    expect(r.hardHits).toBe(0);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.wrongWay).toBe(false);
    expect(r.maxAbsD).toBeLessThan(sim.track.wallRight(0));
  });

  it('after the goal the finish autopilot slows down and stops before the deck end', () => {
    const sim = new RaceSim(bayside, undefined, NO_TRAFFIC);
    runBot(sim, false, 120);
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

describe('E2E bayside with traffic and gates (TASKS 2-10)', () => {
  // A grip-only bot (no drift / MT) is ≈ 65 s on an empty deck (SPEC 8.2); traffic costs a few s.
  it('course seed: finishes ≤ 70 s with ≤ 3 traffic contacts and no wall contact', () => {
    const sim = new RaceSim(bayside);
    expect(sim.traffic.count).toBeGreaterThan(15);
    expect(sim.gates.count).toBe(3);
    const r = runBot(sim, true, 120);
    expect(sim.timing.finished).toBe(true);
    expect(sim.timing.finishTime).toBeLessThan(70);
    expect(sim.run.contactsTraffic).toBeLessThanOrEqual(3);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.damageTaken).toBe(0); // v1.1 (TASKS 5-4): no damage, no crash
    expect(sim.run.outcome).toBe('goal'); // v1.1 (TASKS 5-14): no crash / course-out
    expect(r.breaches).toBe(0); // v1.1 (TASKS 5-8): no breach / course-out
    expect(sim.run.wallPins).toBe(0); // v1.1 (TASKS 5-10): the bot keeps to the lanes
    expect(sim.run.gatesHit).toBeGreaterThanOrEqual(1);
    expect(sim.run.nearMissCount).toBeGreaterThanOrEqual(1);
    expect(sim.run.wrongWay).toBe(false);
  });

  it('random layouts (10 seeds): every run finishes well inside the limit with ≤ 3 contacts', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const sim = new RaceSim(bayside, undefined, { trafficSeed: seed });
      const r = runBot(sim, true, 120);
      expect(r.breaches, `seed ${seed}`).toBe(0);
      expect(sim.run.outcome, `seed ${seed}`).toBe('goal');
      expect(sim.timing.finished, `seed ${seed}`).toBe(true);
      expect(sim.timing.finishTime, `seed ${seed}`).toBeLessThan(80);
      expect(sim.run.contactsTraffic, `seed ${seed}`).toBeLessThanOrEqual(3);
      expect(sim.run.contactsWall, `seed ${seed}`).toBeLessThanOrEqual(1);
      expect(sim.run.damageTaken, `seed ${seed}`).toBe(0);
    }
  }, 60000);

  it('without avoidance the bot is stuck behind traffic (avoidance is what makes it fast)', () => {
    const sim = new RaceSim(bayside);
    runBot(sim, false, 120);
    const blocked = sim.timing.finished ? sim.timing.finishTime : Infinity;
    const free = new RaceSim(bayside);
    runBot(free, true, 120);
    expect(free.timing.finishTime).toBeLessThan(blocked - 10);
  });
});

describe('E2E bayside with the bosozoku (TASKS 5-14)', () => {
  it("bosozoku 'on' (3 seeds × snake / trio): finishes, no damage, no course-out", () => {
    for (const pattern of ['snake', 'trio'] as const) {
      for (const seed of [1, 2, 3]) {
        const sim = new RaceSim(bayside, undefined, { trafficSeed: seed, bosozoku: 'on', bosozokuPattern: pattern });
        expect(sim.bosozoku, `${pattern} ${seed}`).not.toBeNull();
        const r = runBot(sim, true, 120);
        expect(sim.run.outcome, `${pattern} ${seed}`).toBe('goal');
        expect(sim.run.damageTaken, `${pattern} ${seed}`).toBe(0);
        expect(r.breaches, `${pattern} ${seed}`).toBe(0);
        expect(sim.timing.finishTime, `${pattern} ${seed}`).toBeLessThan(80);
      }
    }
  }, 60000);

  it('the bot overtakes a trio met early on the free lane (band occupied, SPEC 5.8)', () => {
    const early = { ...bayside, bosozoku: { sRange: [300, 700] as [number, number] } };
    for (const seed of [1, 2, 3]) {
      const sim = new RaceSim(early, undefined, { trafficSeed: seed, bosozoku: 'on', bosozokuPattern: 'trio' });
      runBot(sim, true, 120);
      expect(sim.run.outcome, `seed ${seed}`).toBe('goal');
      expect(sim.run.damageTaken, `seed ${seed}`).toBe(0);
      expect(gangPassed(sim), `seed ${seed}`).toBe(3);
    }
  }, 60000);
});
