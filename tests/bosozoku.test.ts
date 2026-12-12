// Bosozoku (SPEC 11.4 / 11.7, TASKS 5-12): the draw (determinism, chance, modes, pattern), the weave stays
// inside the 2-lane band, band traffic cleared, the 'boso' near miss and the instant crash on contact.
import { describe, expect, it } from 'vitest';
import { BOOST_SOURCES } from '../src/config/boost';
import { BOSOZOKU } from '../src/config/bosozoku';
import { TRAFFIC, TRAFFIC_TYPES } from '../src/config/traffic';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import type { CourseDef } from '../src/courses/CourseTypes';
import { Boost } from '../src/gameplay/Boost';
import { addBosozoku, placeBosozokuAhead, planBosozoku } from '../src/gameplay/Bosozoku';
import { MiniTurbo } from '../src/gameplay/MiniTurbo';
import { NearMiss, type NearMissCar } from '../src/gameplay/NearMiss';
import { courseTrack, courseTraffic, RaceSim } from '../src/gameplay/RaceSim';
import { occupies, scheduleSAt, TrafficSim } from '../src/gameplay/Traffic';
import { createCarState, resetCarState, type DriveInput } from '../src/physics/CarPhysics';
import { TRACK } from '../src/config/track';

const bayside = getCourseById('bayside')!;
const withData: CourseDef = { ...bayside, bosozoku: { sRange: [900, 1500] } };
const track = courseTrack(bayside);

describe('planBosozoku (SPEC 11.4 draw)', () => {
  it('same seed + course + mode → the same result', () => {
    for (const seed of [1, 7, 12345]) {
      const a = planBosozoku(withData, track, seed, 'on');
      const b = planBosozoku(withData, track, seed, 'on');
      expect(a).toEqual(b);
      const ta = addBosozoku(courseTraffic(bayside, track, seed), a!, withData, track);
      const tb = addBosozoku(courseTraffic(bayside, track, seed), b!, withData, track);
      expect(ta).toEqual(tb);
    }
  });

  it("'auto' appears in 9 ± 1 % of 10,000 fixed seeds (only on courses with data)", () => {
    let n = 0;
    let none = 0;
    for (let seed = 1; seed <= 10000; seed++) {
      if (planBosozoku(withData, track, seed, 'auto')) n++;
      if (planBosozoku(bayside, track, seed, 'auto')) none++;
    }
    expect(n / 10000).toBeGreaterThan(BOSOZOKU.BOSO_CHANCE - 0.01);
    expect(n / 10000).toBeLessThan(BOSOZOKU.BOSO_CHANCE + 0.01);
    expect(none).toBe(0);
  });

  it("'on' always, 'off' never; the pattern can be forced; trio = 3 cars in a column", () => {
    let trio = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const p = planBosozoku(bayside, track, seed, 'on')!;
      expect(p).not.toBeNull();
      expect(planBosozoku(withData, track, seed, 'off')).toBeNull();
      if (p.pattern === 'trio') trio++;
      expect(p.band).toBeGreaterThanOrEqual(0);
      expect(p.band).toBeLessThanOrEqual(track.lanes - 2);
      expect(p.v).toBeGreaterThanOrEqual(BOSOZOKU.BOSO_SPEED[0]);
      expect(p.v).toBeLessThanOrEqual(BOSOZOKU.BOSO_SPEED[1]);
      // no course data: sMeet in [startS + 400, goal − 300]
      expect(p.sMeet).toBeGreaterThanOrEqual(bayside.startS + BOSOZOKU.ON_AHEAD);
      expect(p.sMeet).toBeLessThanOrEqual(bayside.goalS! - BOSOZOKU.ON_BEFORE_GOAL);
    }
    expect(trio / 200).toBeGreaterThan(0.25);
    expect(trio / 200).toBeLessThan(0.55);
    const t = planBosozoku(withData, track, 3, 'on', 'trio')!;
    expect(t.cars.length).toBe(3);
    expect(t.cars[0].s0 - t.cars[1].s0).toBeCloseTo(BOSOZOKU.BOSO_TRIO_SPACING, 9);
    expect(t.cars[0].weave!.phase - t.cars[2].weave!.phase).toBeCloseTo(2 * BOSOZOKU.BOSO_TRIO_PHASE, 9);
    expect(planBosozoku(withData, track, 3, 'on', 'snake')!.cars.length).toBe(1);
    // the reference player (V_REF from startS) meets the leader at sMeet
    const lead = t.cars[0];
    expect(lead.s0 + lead.v * t.tMeet).toBeCloseTo(t.sMeet, 6);
    expect(t.sMeet).toBeGreaterThanOrEqual(900);
    expect(t.sMeet).toBeLessThanOrEqual(1500);
  });
});

describe('addBosozoku (SPEC 11.4 動き・整合)', () => {
  it('the weave stays inside the band; the other lane stays clear of them', () => {
    for (const seed of [2, 5, 9, 21]) {
      const plan = planBosozoku(withData, track, seed, 'on', 'trio')!;
      const defs = addBosozoku([], plan, withData, track);
      const sim = new TrafficSim(defs, track, TUNING);
      const k = plan.band;
      const lo = track.laneCenter(k) - TRACK.LANE_WIDTH / 2;
      const hi = track.laneCenter(k + 1) + TRACK.LANE_WIDTH / 2;
      const halfW = TRAFFIC_TYPES.bosozoku.width / 2;
      let maxLat = 0;
      for (let t = 0; t < 60; t += 0.05) {
        sim.step(t, 0.05);
        for (const c of sim.cars) {
          expect(c.d - halfW).toBeGreaterThan(lo);
          expect(c.d + halfW).toBeLessThan(hi);
          maxLat = Math.max(maxLat, Math.abs(c.vLat));
        }
      }
      // lateral speed ≈ AMP·2π·freq ≤ 3.6 m/s
      expect(maxLat).toBeLessThan(BOSOZOKU.BOSO_AMP * 2 * Math.PI * BOSOZOKU.BOSO_FREQ[1] + 1e-6);
    }
  });

  it('band traffic near a gang car before t_meet + CLEAR_AFTER is removed (the rest is kept)', () => {
    let removedAny = false;
    for (let seed = 1; seed <= 12; seed++) {
      const base = courseTraffic(bayside, track, seed);
      const plan = planBosozoku(withData, track, seed, 'on')!;
      const out = addBosozoku(base, plan, withData, track);
      const gang = out.filter((c) => c.type === 'bosozoku');
      const cars = out.filter((c) => c.type !== 'bosozoku');
      expect(gang.length).toBe(plan.cars.length);
      if (cars.length < base.length) removedAny = true;
      expect(base.length).toBeGreaterThan(0);
      // the input schedule is not modified
      expect(courseTraffic(bayside, track, seed)).toEqual(base);
      const end = plan.tMeet + BOSOZOKU.BOSO_CLEAR_AFTER;
      for (const c of cars) {
        for (let t = 0; t <= end; t += TRAFFIC.VALIDATE_DT) {
          if (!occupies(c, plan.band, t) && !occupies(c, plan.band + 1, t)) continue;
          const a = scheduleSAt(track, c, t);
          if (!a.active) continue;
          for (const g of gang) {
            const b = scheduleSAt(track, g, t);
            if (b.active) expect(Math.abs(a.s - b.s), `seed ${seed} car ${c.id} t ${t.toFixed(1)}`).toBeGreaterThanOrEqual(BOSOZOKU.BOSO_CLEAR);
          }
        }
      }
      // ids stay unique
      expect(new Set(out.map((c) => c.id)).size).toBe(out.length);
    }
    expect(removedAny).toBe(true);
  });
});

describe('bosozoku in the race (SPEC 11.4 接触・ニアミス)', () => {
  it("'boso' near miss: own gap 1.5 m, BOSOZOKU boost and charge", () => {
    const nm = new NearMiss(2);
    const boost = new Boost();
    const mt = new MiniTurbo();
    const car = createCarState();
    resetCarState(car, 0, 0, 0, 50);
    const cars: NearMissCar[] = [
      { index: 0, id: 10, ds: 30, dd: 1.4 + 0.9 + 0.9, length: 4.4, width: 1.8, vLong: 36, boso: true }, // gap 1.4
      { index: 1, id: 11, ds: 30, dd: -(1.4 + 0.9 + 0.9), length: 4.4, width: 1.8, vLong: 24 }, // gap 1.4: too wide
    ];
    const p = { speed: 50, vTrack: 50, psiRel: 0, drifting: true };
    const events: string[] = [];
    for (let ds = 30; ds > -10; ds -= 0.5) {
      cars[0].ds = cars[1].ds = ds;
      const n = nm.update(p, cars, 2, 0, boost, mt, car);
      for (let i = 0; i < n; i++) events.push(nm.events[i].tier);
    }
    expect(events).toEqual(['boso']);
    expect(boost.source).toBe('boso');
    expect(boost.remaining).toBeCloseTo(BOOST_SOURCES.boso.duration, 9);
    expect(mt.charge).toBeCloseTo(BOSOZOKU.BOSO_DRIFT_CHARGE, 9);
  });

  it('a real contact with a bosozoku crashes at once (HP 2 → 0)', () => {
    const sim = new RaceSim(bayside, undefined, { bosozoku: 'on', bosozokuPattern: 'snake', trafficSeed: 4 });
    expect(sim.bosozoku).not.toBeNull();
    expect(sim.run.bosozokuMet).toBe(true);
    const idx = sim.traffic.cars.findIndex((c) => c.type === 'bosozoku');
    expect(idx).toBeGreaterThanOrEqual(0);
    // run the clock a little, then put the player 6 m behind the gang car, same d, 15 m/s faster
    const coast: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    for (let i = 0; i < 60; i++) sim.step(coast, FIXED_DT, true);
    sim.contactsOff = false;
    const g = sim.traffic.cars[idx];
    sim.teleport(g.s - 6);
    const w = sim.track.toWorld(g.s - 6, g.d, { x: 0, y: 0, z: 0 });
    resetCarState(sim.car, w.x, w.z, g.heading, g.vLong + 15);
    sim.tracker.reset(g.s - 6, g.d);
    sim.tracker.update(sim.car.x, sim.car.z);
    for (let i = 0; i < 120 && sim.run.outcome === 'running'; i++) sim.step(coast, FIXED_DT, true);
    expect(sim.run.outcome).toBe('crash');
    expect(sim.crashCause).toBe('bosozoku');
    expect(sim.run.hp).toBe(0);
  });

  it("'off' (the default) leaves the traffic exactly as before", () => {
    const a = new RaceSim(bayside);
    const b = new RaceSim(bayside, undefined, { bosozoku: 'off' });
    expect(a.bosozoku).toBeNull();
    expect(a.traffic.defs).toBe(courseTraffic(bayside, track));
    expect(b.traffic.defs).toEqual(a.traffic.defs);
    const on = new RaceSim(withData, undefined, { bosozoku: 'on' });
    expect(on.traffic.defs.some((c) => c.type === 'bosozoku')).toBe(true);
  });

  it('⚠ spotted fires once when a gang car is within BOSO_WARN_DIST ahead', () => {
    const sim = new RaceSim(bayside, undefined, { bosozoku: 'on', trafficSeed: 8 });
    const inp: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };
    let spotted = 0;
    for (let i = 0; i < 40 / FIXED_DT && sim.run.outcome === 'running'; i++) {
      sim.step(inp, FIXED_DT, true);
      if (sim.bosoSpottedNow) spotted++;
    }
    expect(spotted).toBe(1);
    expect(sim.run.bosozokuSpotted).toBe(true);
  });
});

describe('暴走族を今すぐ出す (SPEC 9.6, TASKS 5-16)', () => {
  it('placeBosozokuAhead: the lead car is `ahead` m in front of sU at time t, the trio keeps its spacing', () => {
    const base = planBosozoku(bayside, track, 5, 'on', 'trio')!;
    const p = placeBosozokuAhead(base, track, 800, 20, 300);
    const at = (k: number) => scheduleSAt(track, p.cars[k], 20, TRAFFIC).s;
    expect(at(0)).toBeCloseTo(1100, 6);
    expect(at(0) - at(1)).toBeCloseTo(BOSOZOKU.BOSO_TRIO_SPACING, 6);
    expect(at(0) - at(2)).toBeCloseTo(2 * BOSOZOKU.BOSO_TRIO_SPACING, 6);
    expect(p.tMeet).toBeCloseTo(20 + 300 / (TRAFFIC.V_REF - base.v), 9);
    expect({ pattern: p.pattern, band: p.band, v: p.v }).toEqual({ pattern: base.pattern, band: base.band, v: base.v });
  });

  it('RaceSim.spawnBosozokuNow: a gang 300 m ahead mid-run (default off), warned again; restoreTraffic undoes it', () => {
    const sim = new RaceSim(bayside, undefined, { trafficSeed: 4, bosozokuPattern: 'snake' });
    expect(sim.bosozoku).toBeNull();
    const full: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };
    for (let i = 0; i < 5 / FIXED_DT; i++) sim.step(full, FIXED_DT, true);
    const n0 = sim.traffic.count;
    const plan = sim.spawnBosozokuNow();
    expect(plan?.pattern).toBe('snake');
    expect(sim.bosoDebug).toBe(true);
    expect(sim.run.bosozokuMet).toBe(true);
    const gang = sim.traffic.cars.filter((c) => c.type === 'bosozoku');
    expect(gang.length).toBe(1);
    expect(sim.traffic.deltaS(gang[0], sim.tracker.sU)).toBeCloseTo(BOSOZOKU.DEBUG_AHEAD, 3);
    sim.step(full, FIXED_DT, true);
    expect(sim.bosoSpottedNow).toBe(true); // within BOSO_WARN_DIST → ⚠ BOSOZOKU!
    sim.restoreTraffic();
    expect(sim.bosoDebug).toBe(false);
    expect(sim.bosozoku).toBeNull();
    expect(sim.traffic.count).toBe(n0);
    expect(new RaceSim(bayside, undefined, { traffic: false }).spawnBosozokuNow()).toBeNull();
  });
});
