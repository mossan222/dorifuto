// E2E moonridge (SPEC_TOUGE_COURSE 6.1-3): the bot drives the two-lane night touge — four switchback
// hairpins, S-bend, the 120° left — on an empty road and through the left-lane-only slow traffic. The
// physics is unchanged (visual-only downhill), so the bot needs no touge-specific code.
import { describe, expect, it } from 'vitest';
import { getCourseById } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { RaceSim } from '../src/gameplay/RaceSim';
import { runBot } from './bot';

const moonridge = getCourseById('moonridge')!;

describe('E2E moonridge bot (SPEC_TOUGE_COURSE 6.1)', () => {
  it('empty road: finishes < 90 s, no wall contact / damage / course-out, never beyond the wall line', () => {
    const sim = new RaceSim(moonridge, undefined, { traffic: false });
    let minHairpinV = Infinity;
    const hps = findHairpins(moonridge);
    const r = runBot(sim, false, 130, () => {
      const s = sim.tracker.s;
      if (hps.some((h) => s > h.sStart && s < h.sEnd)) minHairpinV = Math.min(minHairpinV, Math.hypot(sim.car.vx, sim.car.vz));
    });
    expect(sim.timing.finished).toBe(true);
    expect(sim.run.outcome).toBe('goal');
    expect(sim.timing.finishTime).toBeLessThan(90);
    // the bot (grip only, 0.8 margin) is slower than every medal: the medals need drifting
    expect(sim.timing.finishTime).toBeGreaterThan(moonridge.medals.bronze * 0.9);
    expect(sim.timing.splits.length).toBe(moonridge.checkpoints.length + 1);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.damageTaken).toBe(0);
    expect(sim.run.wrongWay).toBe(false);
    expect(r.breaches).toBe(0);
    expect(r.maxAbsD).toBeLessThan(sim.track.halfWidth);
    // the hairpins are taken at hairpin pace (R45 grip limit ≈ 27 m/s)
    expect(minHairpinV).toBeLessThan(30);
    expect(minHairpinV).toBeGreaterThan(18);
  });

  it('course traffic, 10 seeds: 3–7 slow cars on the left lane only, finishes, no contact / damage', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const sim = new RaceSim(moonridge, undefined, { trafficSeed: seed });
      expect(sim.traffic.count, `seed ${seed}`).toBeGreaterThanOrEqual(3);
      expect(sim.traffic.count, `seed ${seed}`).toBeLessThanOrEqual(7);
      expect(new Set(sim.traffic.defs.map((d) => d.lane)), `seed ${seed}`).toEqual(new Set([0]));
      expect(sim.bosozoku, `seed ${seed}`).toBeNull();
      const r = runBot(sim, true, 130);
      expect(sim.timing.finished, `seed ${seed}`).toBe(true);
      expect(sim.run.outcome, `seed ${seed}`).toBe('goal');
      expect(sim.timing.finishTime, `seed ${seed}`).toBeLessThan(90);
      expect(sim.run.contactsTraffic, `seed ${seed}`).toBe(0);
      expect(sim.run.contactsWall, `seed ${seed}`).toBe(0);
      expect(sim.run.damageTaken, `seed ${seed}`).toBe(0);
      expect(r.breaches, `seed ${seed}`).toBe(0);
    }
  }, 60000);

  it("bosozoku 'auto' never appears on the two-lane touge (bosozoku: null)", () => {
    for (let seed = 1; seed <= 20; seed++) {
      expect(new RaceSim(moonridge, undefined, { trafficSeed: seed, bosozoku: 'auto' }).bosozoku, `seed ${seed}`).toBeNull();
    }
  });
});
