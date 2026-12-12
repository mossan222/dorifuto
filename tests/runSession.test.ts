// RunSession statistics snapshot (SPEC 9.4, TASKS 4-7) and the RaceSim debug tools (SPEC 9.6, TASKS 4-8):
// teleport, frozen traffic, contacts off.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import { RaceSim } from '../src/gameplay/RaceSim';
import { RunSession } from '../src/gameplay/RunSession';
import { carSpeed, type DriveInput } from '../src/physics/CarPhysics';

const bayside = getCourseById('bayside')!;
const midtown = getCourseById('midtown')!;
const full: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };

describe('RunSession.stats (TASKS 4-7)', () => {
  it('copies every statistic and is not changed by a later reset', () => {
    const r = new RunSession();
    r.maxSpeed = 61.5;
    r.driftCount = 7;
    r.driftTime = 9.25;
    r.mtCount[0] = 2;
    r.mtCount[1] = 3;
    r.mtCount[2] = 1;
    r.nearMissCount = 9;
    r.maxCombo = 4;
    r.gatesHit = 2;
    r.contactsTraffic = 1;
    r.contactsWall = 2;
    r.jumps = 1;
    r.cleanLandings = 1;
    r.maxAirTime = 1.15;
    r.wallPins = 3;
    r.razorPins = 1;
    r.bosozokuMet = true;
    r.bosozokuNearMiss = 2;
    r.hp = 1;
    const s = r.stats(3);
    r.reset();
    expect(s).toEqual({
      maxSpeed: 61.5,
      driftCount: 7,
      driftTime: 9.25,
      mtCount: [2, 3, 1],
      nearMissCount: 9,
      maxCombo: 4,
      gatesHit: 2,
      gatesTotal: 3,
      contactsTraffic: 1,
      contactsWall: 2,
      thrill: { jumps: 1, cleanLandings: 1, maxAirTime: 1.15, wallPins: 3, razorPins: 1, bosozokuMet: true, bosozokuNearMiss: 2, hp: 1 },
    });
    expect(r.stats(3).mtCount).toEqual([0, 0, 0]);
    expect(r.stats(3).thrill).toEqual({ jumps: 0, cleanLandings: 0, maxAirTime: 0, wallPins: 0, razorPins: 0, bosozokuMet: false, bosozokuNearMiss: 0, hp: 2 });
    expect(r.stats(3, false).thrill!.hp).toBeNull(); // TIME ATTACK: no HP
  });
});

describe('RaceSim debug tools (TASKS 4-8)', () => {
  it('teleport puts the car at s along the track, keeps the speed, fires no checkpoint', () => {
    const sim = new RaceSim(bayside, undefined, { traffic: false });
    for (let i = 0; i < 240; i++) sim.step(full, FIXED_DT, true);
    const v = carSpeed(sim.car);
    expect(v).toBeGreaterThan(10);
    sim.teleport(1200);
    expect(sim.tracker.s).toBeCloseTo(1200, 1);
    expect(sim.tracker.sU).toBeCloseTo(1200, 1);
    expect(carSpeed(sim.car)).toBeCloseTo(v, 6);
    expect(Math.abs(sim.tracker.d)).toBeLessThanOrEqual(sim.track.laneCenter(sim.track.lanes - 1) + 1e-9);
    const ev = sim.step(full, FIXED_DT, true);
    expect(ev).toBe(0);
    expect(sim.timing.splits.length).toBe(0);
  });

  it('teleport wraps on a lap course', () => {
    const sim = new RaceSim(midtown, undefined, { traffic: false });
    sim.teleport(sim.track.length + 50);
    expect(sim.tracker.s).toBeCloseTo(50, 1);
  });

  it('frozen traffic stands still; contactsOff ignores the cars', () => {
    const sim = new RaceSim(bayside, undefined, { traffic: true, trafficSeed: 7 });
    sim.trafficFrozen = true;
    const tw = sim.tw;
    for (let i = 0; i < 120; i++) sim.step(full, FIXED_DT, true);
    expect(sim.tw).toBe(tw);
    sim.trafficFrozen = false;
    sim.contactsOff = true;
    for (let i = 0; i < 120 * 40; i++) sim.step(full, FIXED_DT, true);
    expect(sim.run.contactsTraffic).toBe(0);
    expect(sim.tw).toBeGreaterThan(tw);
  });
});
