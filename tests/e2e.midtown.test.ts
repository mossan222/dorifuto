// E2E midtown (SPEC 8.3 v2, TASKS 4-4 / 5-14 / 5-15): the bot laps the two-hairpin loop. The goal is one
// lap from startS (sU crosses L), traffic circulates across s = L, and the run is clean (no wall contact).
// v1.1: the fenced kicker on the 2nd-half straight is taken straight (clean landing), the S-bend hazard is
// passed in the lanes, no damage / course-out, and the bosozoku 'on' runs finish too.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { RaceSim } from '../src/gameplay/RaceSim';
import { runBot } from './bot';

const midtown = getCourseById('midtown')!;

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
    expect(sim.run.outcome).toBe('goal');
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
    const r = runBot(sim, true, 90);
    expect(sim.timing.finished).toBe(true);
    expect(sim.run.outcome).toBe('goal');
    expect(sim.timing.finishTime).toBeLessThan(66);
    expect(sim.run.contactsTraffic).toBeLessThanOrEqual(3);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.damageTaken).toBe(0);
    expect(r.breaches).toBe(0);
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

  it('random layouts (5 seeds) finish well inside the limit, no damage, no course-out', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const sim = new RaceSim(midtown, undefined, { trafficSeed: seed });
      const r = runBot(sim, true, 90);
      expect(sim.timing.finished, `seed ${seed}`).toBe(true);
      expect(sim.run.outcome, `seed ${seed}`).toBe('goal');
      expect(sim.timing.finishTime, `seed ${seed}`).toBeLessThan(70);
      expect(sim.run.contactsTraffic, `seed ${seed}`).toBeLessThanOrEqual(3);
      expect(sim.run.contactsWall, `seed ${seed}`).toBeLessThanOrEqual(1);
      expect(sim.run.damageTaken, `seed ${seed}`).toBe(0);
      expect(r.breaches, `seed ${seed}`).toBe(0);
    }
  }, 60000);
});

describe('E2E midtown v1.1: kicker, hazard, bosozoku (TASKS 5-14 / 5-15)', () => {
  it('the course data: a fenced kicker (no drop) on the 2nd-half straight, a left hazard in the S-bend', () => {
    expect(midtown.jumps).toEqual([{ s: 930, fence: true }]);
    expect(midtown.hazards).toEqual([{ sStart: 760, sEnd: 840, side: 'left' }]);
    expect(midtown.bosozoku).toEqual({ sRange: [250, 1500] });
  });

  it('the bot takes the kicker straight: one jump, a clean landing, and keeps off the hazard lane', () => {
    const sim = new RaceSim(midtown);
    let minDHazard = Infinity; // closest the car centre came to the open (left) edge in the hazard
    runBot(sim, true, 90, () => {
      const s = sim.tracker.s;
      if (s >= 760 && s <= 840) minDHazard = Math.min(minDHazard, sim.tracker.d - sim.track.wallLeft(s));
    });
    expect(sim.run.outcome).toBe('goal');
    expect(sim.run.jumps).toBe(1);
    expect(sim.run.cleanLandings).toBe(1);
    expect(sim.run.maxAirTime).toBeGreaterThan(0.8);
    expect(minDHazard).toBeGreaterThan(3); // never in the outermost (left) lane there
  });

  it("bosozoku 'on' (3 seeds × snake / trio): finishes, no damage, no course-out", () => {
    for (const pattern of ['snake', 'trio'] as const) {
      for (const seed of [1, 2, 3]) {
        const sim = new RaceSim(midtown, undefined, { trafficSeed: seed, bosozoku: 'on', bosozokuPattern: pattern });
        expect(sim.bosozoku, `${pattern} ${seed}`).not.toBeNull();
        const r = runBot(sim, true, 90);
        expect(sim.run.outcome, `${pattern} ${seed}`).toBe('goal');
        expect(sim.run.damageTaken, `${pattern} ${seed}`).toBe(0);
        expect(r.breaches, `${pattern} ${seed}`).toBe(0);
        expect(sim.timing.finishTime, `${pattern} ${seed}`).toBeLessThan(70);
      }
    }
  }, 60000);
});
