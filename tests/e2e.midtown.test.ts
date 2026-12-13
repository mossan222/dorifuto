// E2E midtown (SPEC 8.3 v2, TASKS 4-4 / 5-14 / 5-15): the bot laps the two-hairpin loop. The goal is one
// lap from startS (sU crosses L), traffic circulates across s = L, and the run is clean (no wall contact).
// v1.1: the S-bend hazard is passed in the lanes, no damage / course-out, and the bosozoku 'on' runs finish
// too. v2 (SPEC 13.8 / 13.6, TASKS 6-8): the road gap on the 2nd-half straight is cleared straight with
// ≥ GAP_BOT_MARGIN to spare on every seed, and the untimed run-out cruise laps over it without a respawn.
// v3 (SPEC 13.10): the gap is 62 m — the bot keeps only GAP_BOT_MARGIN … GAP_BOT_MARGIN_MAX, 5 m/s less falls.
import { describe, expect, it } from 'vitest';
import { AP_CRUISE_FINISH } from '../src/config/autopilot';
import { GAP } from '../src/config/jump';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { autopilot } from '../src/gameplay/Autopilot';
import { RaceSim, type RaceSimOptions } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';
import { runBot, runGapBot } from './bot';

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

  it('traffic circulates: cars cross s = L, wrapped into [0, L), active except in the gap window (v2)', () => {
    const sim = new RaceSim(midtown);
    const L = sim.track.length;
    const prev = sim.traffic.cars.map((c) => c.s);
    let crossings = 0;
    for (let i = 0; i < 60 / FIXED_DT; i++) {
      sim.tw += FIXED_DT;
      sim.traffic.step(sim.tw, FIXED_DT);
      sim.traffic.cars.forEach((c, k) => {
        // v3 (SPEC 13.5 / 13.10): inactive inside the closed window lip − 200 … gapEnd + 150 = 740 … 1152
        if (c.s < 739 || c.s > 1153) expect(c.active).toBe(true);
        else if (c.s > 741 && c.s < 1151) expect(c.active).toBe(false);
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

describe('E2E midtown v3: road gap, hazard, bosozoku (TASKS 5-14 / 5-15 / 6-8)', () => {
  it('the course data (SPEC 13.8 / 13.10): version 3, L 1862.8, a 62 m gap at s 940, CP / gates shifted +50, bosozoku clear of the window', () => {
    expect(midtown.version).toBe(3);
    expect(new RaceSim(midtown, undefined, { traffic: false }).track.length).toBeCloseTo(1862.8, 0);
    expect(midtown.jumps).toEqual([{ s: 940, kind: 'gap', gap: 62 }]);
    expect(midtown.checkpoints).toEqual([600, 1250]);
    expect(midtown.gates.map((g) => g.s)).toEqual([300, 590, 1232, 1520]);
    expect(midtown.hazards).toEqual([{ sStart: 760, sEnd: 840, side: 'left' }]);
    expect(midtown.bosozoku).toEqual({ sRange: [150, 700] });
    // the clear distance ends on the S/F straight, before the 2nd-half chicane (931.4 + 160)
    expect(940 + GAP.GAP_CLEAR_AFTER).toBeLessThanOrEqual(1091.4);
  });

  it('the bot clears the gap straight: one jump, a clean landing ≥ GAP_BOT_MARGIN past the far edge, keeps off the hazard lane', () => {
    const sim = new RaceSim(midtown);
    let minDHazard = Infinity; // closest the car centre came to the open (left) edge in the hazard
    const r = runGapBot(sim, 90, () => {
      const s = sim.tracker.s;
      if (s >= 760 && s <= 840) minDHazard = Math.min(minDHazard, sim.tracker.d - sim.track.wallLeft(s));
    });
    expect(sim.run.outcome).toBe('goal');
    expect(sim.run.jumps).toBe(1);
    expect(sim.run.gapClears).toBe(1);
    expect(sim.run.cleanLandings).toBe(1);
    expect(r.margins[0]).toBeGreaterThanOrEqual(GAP.GAP_BOT_MARGIN);
    expect(r.margins[0]).toBeLessThanOrEqual(GAP.GAP_BOT_MARGIN_MAX); // 13.10: tight
    expect(r.takeoffTauDeg[0]).toBeLessThanOrEqual(1);
    expect(sim.run.maxAirTime).toBeGreaterThan(1.2);
    expect(minDHazard).toBeGreaterThan(3); // never in the outermost (left) lane there
  });

  it('SPEC 13.6 / 13.10: default + 10 seeds × bosozoku off / on — goal, no damage, landing margin 3 … 12 m, take-off |τ| ≤ 1°', () => {
    const runs: [string, RaceSimOptions][] = [['default', {}]];
    for (let seed = 1; seed <= 10; seed++) {
      runs.push([`seed ${seed} off`, { trafficSeed: seed }]);
      runs.push([`seed ${seed} on`, { trafficSeed: seed, bosozoku: 'on' }]);
    }
    for (const [name, opts] of runs) {
      const sim = new RaceSim(midtown, undefined, opts);
      const r = runGapBot(sim, 90, () => {
        // no active traffic inside the closed window 740–1130 (SPEC 13.5)
        for (const c of sim.traffic.cars) if (c.active) expect(c.s < 740 || c.s > 1130, name).toBe(true);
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
  }, 120000);

  it('the RESULT run-out cruise (untimed, 18 m/s) laps twice over the gap without a respawn', () => {
    const sim = new RaceSim(midtown);
    const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    const L = sim.track.length;
    let respawns = 0;
    let clears = 0;
    for (let i = 0; i < 300 / FIXED_DT && sim.tracker.sU < 2 * L + 100; i++) {
      autopilot(sim.car, sim.tracker.frame, sim.track, null, inp, AP_CRUISE_FINISH, undefined, undefined, sim.tracker.sU, sim.jumps);
      sim.step(inp, FIXED_DT, false);
      if (sim.gapRespawned) respawns++;
      if (sim.air.gapPhase === 'clear') clears++;
    }
    expect(sim.tracker.sU).toBeGreaterThanOrEqual(2 * L + 100);
    expect(clears).toBe(2);
    expect(respawns).toBe(0);
    expect(sim.gapRespawns).toBe(0);
  }, 60000);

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
