// E2E skyline (SPEC 8.4 v3, TASKS 4-5 / 5-14 / 5-15): the bot drives the four-lane junction course — JCT
// hairpin, the 360° loop over its own approach, two merges — on an empty deck and through traffic.
// v1.1: the chicane hazard is passed in the lanes, no damage, and the bosozoku 'on' runs finish (overtaking
// an early trio). v2 (SPEC 13.8 / 13.6, TASKS 6-8): the road gap after G6 is cleared straight with
// ≥ GAP_BOT_MARGIN to spare on every seed. v3 (SPEC 13.10): 65 m gap, goal 2790 — the bot keeps only
// GAP_BOT_MARGIN … GAP_BOT_MARGIN_MAX.
import { describe, expect, it } from 'vitest';
import { AP_CRUISE_FINISH } from '../src/config/autopilot';
import { GAP, JUMP } from '../src/config/jump';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { autopilot } from '../src/gameplay/Autopilot';
import { RaceSim, type RaceSimOptions } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';
import { gangPassed, runBot, runGapBot } from './bot';

const skyline = getCourseById('skyline')!;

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
    expect(sim.run.outcome).toBe('goal');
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
    runBot(sim, false, 110);
    const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    for (let i = 0; i < 30 / FIXED_DT; i++) {
      autopilot(sim.car, sim.tracker.frame, sim.track, null, inp, AP_CRUISE_FINISH, undefined, undefined, sim.tracker.sU, sim.jumps);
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
    const r = runBot(sim, true, 110);
    expect(sim.timing.finished).toBe(true);
    expect(sim.run.outcome).toBe('goal');
    expect(sim.timing.finishTime).toBeLessThan(80);
    expect(sim.run.contactsTraffic).toBeLessThanOrEqual(3);
    expect(sim.run.contactsWall).toBe(0);
    expect(sim.run.damageTaken).toBe(0);
    expect(r.breaches).toBe(0);
    expect(sim.run.gatesHit).toBeGreaterThanOrEqual(1);
    expect(sim.run.nearMissCount).toBeGreaterThanOrEqual(1);
  });

  it('random layouts (5 seeds) finish well inside the limit, no damage, no course-out', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const sim = new RaceSim(skyline, undefined, { trafficSeed: seed });
      const r = runBot(sim, true, 110);
      expect(sim.timing.finished, `seed ${seed}`).toBe(true);
      expect(sim.run.outcome, `seed ${seed}`).toBe('goal');
      expect(sim.timing.finishTime, `seed ${seed}`).toBeLessThan(95); // dense four-lane traffic can hold the bot up for a while
      expect(sim.run.contactsTraffic, `seed ${seed}`).toBeLessThanOrEqual(3);
      expect(sim.run.contactsWall, `seed ${seed}`).toBeLessThanOrEqual(1);
      expect(sim.run.damageTaken, `seed ${seed}`).toBe(0);
      expect(r.breaches, `seed ${seed}`).toBe(0);
    }
  }, 60000);
});

describe('E2E skyline v3: hazard, road gap, bosozoku (TASKS 5-14 / 5-15 / 6-8)', () => {
  it('the course data (SPEC 13.8 / 13.10): version 3, a 65 m gap at s 2700 (ramp 65 m after G6, goal 25 m past the far edge)', () => {
    expect(skyline.version).toBe(3);
    expect(skyline.jumps).toEqual([{ s: 2700, kind: 'gap', gap: 65 }]);
    expect(skyline.hazards).toEqual([{ sStart: 2250, sEnd: 2330, side: 'right' }]);
    expect(skyline.bosozoku).toEqual({ sRange: [600, 2400] });
    const g6 = skyline.gates[skyline.gates.length - 1];
    expect(2700 - GAP.GAP_RAMP_LENGTH - g6.s).toBe(65);
    expect(skyline.goalS! - (2700 + 65)).toBe(25);
  });

  it('the bot clears the gap straight, lands clean ≥ GAP_BOT_MARGIN past the far edge and before the goal', () => {
    const sim = new RaceSim(skyline);
    let maxH = 0;
    let landS = 0;
    let minDHazard = Infinity; // closest the car centre came to the open (right) edge in the hazard
    const r = runGapBot(sim, 110, () => {
      const s = sim.tracker.s;
      if (sim.air.airborne) maxH = Math.max(maxH, sim.air.clearance(s));
      if (sim.air.landed) landS = s;
      if (s >= 2250 && s <= 2330) minDHazard = Math.min(minDHazard, sim.track.wallRight(s) - sim.tracker.d);
    });
    expect(sim.run.outcome).toBe('goal');
    expect(sim.run.jumps).toBe(1);
    expect(sim.run.gapClears).toBe(1);
    expect(sim.run.cleanLandings).toBe(1);
    expect(maxH).toBeGreaterThan(JUMP.PARAPET_CLEAR);
    expect(r.margins[0]).toBeGreaterThanOrEqual(GAP.GAP_BOT_MARGIN);
    expect(r.margins[0]).toBeLessThanOrEqual(GAP.GAP_BOT_MARGIN_MAX); // 13.10: tight
    expect(r.takeoffTauDeg[0]).toBeLessThanOrEqual(1);
    expect(landS).toBeGreaterThan(2765 + GAP.GAP_BOT_MARGIN);
    expect(landS).toBeLessThan(skyline.goalS!); // at the bot's ≈ 48 m/s it lands before the goal line
    expect(minDHazard).toBeGreaterThan(3); // never in the outermost (right) lane there
  });

  it('SPEC 13.6 / 13.10: default + 10 seeds × bosozoku off / on — goal, no damage, landing margin 3 … 12 m, take-off |τ| ≤ 1°', () => {
    const runs: [string, RaceSimOptions][] = [['default', {}]];
    for (let seed = 1; seed <= 10; seed++) {
      runs.push([`seed ${seed} off`, { trafficSeed: seed }]);
      runs.push([`seed ${seed} on`, { trafficSeed: seed, bosozoku: 'on' }]);
    }
    for (const [name, opts] of runs) {
      const sim = new RaceSim(skyline, undefined, opts);
      const r = runGapBot(sim, 110, () => {
        // no active traffic inside the closed window 2500–2915 (SPEC 13.5)
        for (const c of sim.traffic.cars) if (c.active) expect(c.s < 2500 || c.s > 2915, name).toBe(true);
      });
      expect(sim.run.outcome, name).toBe('goal');
      expect(sim.run.damageTaken, name).toBe(0);
      expect(r.breaches, name).toBe(0);
      expect(sim.run.gapClears, name).toBe(1);
      expect(r.margins.length, name).toBe(1);
      expect(Math.min(...r.margins), `${name} (v ${r.takeoffV[0]?.toFixed(1)})`).toBeGreaterThanOrEqual(GAP.GAP_BOT_MARGIN);
      expect(Math.max(...r.margins), `${name} (v ${r.takeoffV[0]?.toFixed(1)})`).toBeLessThanOrEqual(GAP.GAP_BOT_MARGIN_MAX);
      expect(Math.max(...r.takeoffTauDeg), name).toBeLessThanOrEqual(1);
    }
  }, 180000);

  it("bosozoku 'on' (3 seeds × snake / trio): finishes, no damage, no course-out", () => {
    for (const pattern of ['snake', 'trio'] as const) {
      for (const seed of [1, 2, 3]) {
        const sim = new RaceSim(skyline, undefined, { trafficSeed: seed, bosozoku: 'on', bosozokuPattern: pattern });
        expect(sim.bosozoku, `${pattern} ${seed}`).not.toBeNull();
        const r = runBot(sim, true, 110);
        expect(sim.run.outcome, `${pattern} ${seed}`).toBe('goal');
        expect(sim.run.damageTaken, `${pattern} ${seed}`).toBe(0);
        expect(r.breaches, `${pattern} ${seed}`).toBe(0);
        expect(sim.timing.finishTime, `${pattern} ${seed}`).toBeLessThan(95);
      }
    }
  }, 60000);

  it('the bot overtakes a trio met early on a free lane (band occupied, SPEC 5.8)', () => {
    const early = { ...skyline, bosozoku: { sRange: [300, 700] as [number, number] } };
    for (const seed of [3, 6, 11]) {
      const sim = new RaceSim(early, undefined, { trafficSeed: seed, bosozoku: 'on', bosozokuPattern: 'trio' });
      runBot(sim, true, 110);
      expect(sim.run.outcome, `seed ${seed}`).toBe('goal');
      expect(sim.run.damageTaken, `seed ${seed}`).toBe(0);
      expect(gangPassed(sim), `seed ${seed}`).toBe(3);
    }
  }, 60000);
});
