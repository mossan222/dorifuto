// Durability (SPEC 11.1 / 11.7, TASKS 5-4): severity threshold, car types, i-frame, crash once,
// nodamage — plus the RaceSim integration (a damage crash ends the run on that step).
import { describe, expect, it } from 'vitest';
import { DAMAGE } from '../src/config/damage';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import type { CourseDef } from '../src/courses/CourseTypes';
import { Damage, type DamageCause, type DamageContact } from '../src/gameplay/Damage';
import { RaceSim } from '../src/gameplay/RaceSim';
import type { DriveInput } from '../src/physics/CarPhysics';

const hit = (sev: number, type: DamageCause = 'sedan', d = 0): DamageContact => ({ sev, type, d, x: 1, z: 2 });
const DT = FIXED_DT;

describe('Damage (SPEC 11.1)', () => {
  it('sev below DAMAGE_SEV costs nothing, above costs 1 for a car', () => {
    const dm = new Damage();
    dm.update([hit(0.44)], 1, 0, DT);
    expect(dm.hp).toBe(DAMAGE.HP_MAX);
    expect(dm.amount).toBe(0);
    dm.update([hit(0.46, 'van')], 1, 0, DT);
    expect(dm.hp).toBe(DAMAGE.HP_MAX - 1);
    expect(dm.amount).toBe(1);
    expect(dm.cause).toBe('van');
    expect(dm.crashed).toBe(false);
  });

  it('a truck costs 2 (instant crash), a bosozoku 2 even when only grazed', () => {
    const a = new Damage();
    expect(a.update([hit(0.6, 'truck')], 1, 0, DT)).toBe(true);
    expect(a.hp).toBe(0);
    expect(a.amount).toBe(2);
    const b = new Damage();
    expect(b.update([hit(0.05, 'bosozoku')], 1, 0, DT)).toBe(true);
    expect(b.cause).toBe('bosozoku');
  });

  it('no further damage inside the i-frame window, again after it', () => {
    const dm = new Damage();
    dm.update([hit(1), hit(1)], 2, 0, DT); // two hits on one step: one damage
    expect(dm.hp).toBe(1);
    for (let t = 0; t < DAMAGE.DAMAGE_IFRAME - 0.05; t += DT) dm.update([hit(1)], 1, 0, DT);
    expect(dm.hp).toBe(1);
    for (let t = 0; t < 0.1; t += DT) dm.update([], 0, 0, DT);
    dm.update([hit(1)], 1, 0, DT);
    expect(dm.hp).toBe(0);
  });

  it('HP 0 reports the crash exactly once, with the side away from the other car', () => {
    const dm = new Damage();
    dm.update([hit(1, 'sedan', 3)], 1, 1, DT);
    for (let t = 0; t < 1.1; t += DT) dm.update([], 0, 1, DT);
    let crashes = 0;
    if (dm.update([hit(1, 'sedan', 3)], 1, 1, DT)) crashes++;
    expect(dm.crashSide).toBe(-1); // player (d 1) left of the car (d 3)
    for (let t = 0; t < 2; t += DT) if (dm.update([hit(1)], 1, 1, DT)) crashes++;
    expect(crashes).toBe(1);
    expect(dm.hp).toBe(0);
  });

  it('nodamage: no damage, no event', () => {
    const dm = new Damage();
    dm.disabled = true;
    expect(dm.update([hit(1, 'truck')], 1, 0, DT)).toBe(false);
    expect(dm.hp).toBe(DAMAGE.HP_MAX);
    expect(dm.amount).toBe(0);
  });
});

// A stopped truck in the start lane, 150 m ahead of the grid on Bayside's first straight.
const bayside = getCourseById('bayside')!;
const truckCourse: CourseDef = {
  ...bayside,
  id: 'test-truck',
  gates: [],
  traffic: { seed: 1, streams: [], laneChangeProb: 0, handPlaced: [{ id: 0, type: 'truck', lane: 1, s0: 180, v: 0 }] },
};
const full: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };

describe('RaceSim crash by damage (TASKS 5-2 / 5-4)', () => {
  it('ramming a truck crashes: outcome crash, endTime = t of that step, the clock stops', () => {
    const sim = new RaceSim(truckCourse, undefined, { trafficSeed: 1 });
    expect(sim.traffic.count).toBe(1);
    let tBefore = 0;
    for (let i = 0; i < 20 / DT && !sim.run.wrecked; i++) {
      tBefore = sim.t;
      sim.step(full, DT, true);
    }
    expect(sim.run.outcome).toBe('crash');
    expect(sim.crashedNow).toBe(true);
    expect(sim.crashCause).toBe('truck');
    expect(sim.run.endTime).toBe(tBefore);
    expect(sim.t).toBe(tBefore);
    expect(sim.run.hp).toBe(0);
    expect(sim.boost.remaining).toBe(0);
    for (let i = 0; i < 240; i++) sim.step(full, DT, true);
    expect(sim.t).toBe(tBefore);
    expect(sim.run.elapsed).toBe(tBefore);
    expect(sim.timing.splits.length).toBe(0);
  });

  it('nodamage: the same run only bounces off', () => {
    const sim = new RaceSim(truckCourse, undefined, { trafficSeed: 1 });
    sim.damage.disabled = true;
    for (let i = 0; i < 12 / DT; i++) sim.step(full, DT, true);
    expect(sim.run.outcome).toBe('running');
    expect(sim.run.contactsTraffic).toBeGreaterThan(0);
  });

  it('untimed steps (title demo / FINISH) never take damage', () => {
    const sim = new RaceSim(truckCourse, undefined, { trafficSeed: 1 });
    for (let i = 0; i < 12 / DT; i++) sim.step(full, DT, false);
    expect(sim.run.outcome).toBe('running');
    expect(sim.damage.hp).toBe(DAMAGE.HP_MAX);
  });

  it('crash() (debug force) ends the run once and reset() restores it', () => {
    const sim = new RaceSim(bayside, undefined, { traffic: false });
    for (let i = 0; i < 120; i++) sim.step(full, DT, true);
    const t = sim.t;
    expect(sim.crash()).toBe(true);
    expect(sim.crash()).toBe(false);
    expect(sim.run.endTime).toBe(t);
    sim.step(full, DT, true);
    expect(sim.t).toBe(t);
    sim.reset();
    expect(sim.run.outcome).toBe('running');
    expect(sim.run.hp).toBe(DAMAGE.HP_MAX);
    sim.step(full, DT, true);
    expect(sim.t).toBeCloseTo(DT, 12);
  });
});
