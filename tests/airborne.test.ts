// Jump flight (SPEC 11.2 / 11.7, TASKS 5-6): distance table ±3 %, the air mode of the car, landings,
// MT charge / gates in the air, traffic flown over.
import { describe, expect, it } from 'vitest';
import { BOOST_SOURCES } from '../src/config/boost';
import { JUMP } from '../src/config/jump';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import type { CourseDef } from '../src/courses/CourseTypes';
import { Airborne } from '../src/gameplay/Airborne';
import { Boost } from '../src/gameplay/Boost';
import { Gates } from '../src/gameplay/Gates';
import { MiniTurbo } from '../src/gameplay/MiniTurbo';
import { RaceSim } from '../src/gameplay/RaceSim';
import {
  carSpeed,
  createCarState,
  resetCarState,
  stepCar,
  type CarState,
  type DriveInput,
  type PhysicsMods,
} from '../src/physics/CarPhysics';
import { DEG } from '../src/physics/math2d';
import { JumpProfile } from '../src/physics/track/JumpProfile';
import { Track } from '../src/physics/track/Track';
import { TrackTracker } from '../src/physics/track/TrackTracker';
import { straightSource } from './fixtures';

const DT = FIXED_DT;
const LIP = 300;
const coast: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };

interface Flight {
  takeoffV: number;
  landS: number;
  maxH: number;
  car: CarState;
  air: Airborne;
  boost: Boost;
  landedClean: boolean;
  landSev: number;
}

/** Straight track (+Z), car at s0 with speed v and heading offset; fly the jump at LIP. */
function fly(v: number, opts: { drop?: number; yaw?: number; steer?: number; drift?: boolean; setup?: (c: CarState) => void } = {}): Flight {
  const track = Track.fromSource(straightSource(1200));
  const profile = new JumpProfile([{ s: LIP, drop: opts.drop ?? 0 }], track);
  const air = new Airborne(profile);
  const boost = new Boost();
  const tr = new TrackTracker(track);
  const car = createCarState();
  const s0 = LIP - 0.3;
  resetCarState(car, 0, s0, 0, v);
  if (opts.yaw) car.heading += opts.yaw;
  opts.setup?.(car);
  tr.reset(s0, 0);
  tr.update(car.x, car.z);
  const mods: PhysicsMods = { capBonus: 0, boostAccel: 0, airborne: false };
  const inp: DriveInput = { ...coast, steer: opts.steer ?? 0, drift: opts.drift ?? false };
  let takeoffV = 0;
  let maxH = 0;
  for (let i = 0; i < 4 / DT; i++) {
    const sPrev = tr.sU;
    mods.airborne = air.airborne;
    stepCar(car, inp, DT, TUNING, mods);
    tr.update(car.x, car.z);
    air.update(sPrev, tr.sU, tr.s, tr.frame.psi, car, DT, boost);
    if (air.tookOff) takeoffV = carSpeed(car);
    maxH = Math.max(maxH, air.h);
    if (air.landed) return { takeoffV, landS: tr.s, maxH, car, air, boost, landedClean: air.clean, landSev: air.landSev };
  }
  throw new Error('no landing');
}

describe('Airborne flight (SPEC 11.2 table)', () => {
  const table: [number, number, number, number][] = [
    // v, drop, distance, apex
    [30, 0, 24, 2.0],
    [46, 0, 53, 3.4],
    [64, 0, 99, 5.8],
    [64, 1.5, 105, 5.8],
  ];
  for (const [v, drop, dist, apex] of table) {
    it(`${v} m/s drop ${drop}: ${dist} m ±3 %, apex ${apex} m`, () => {
      const f = fly(v, { drop });
      expect(f.takeoffV).toBeGreaterThan(v - 0.1);
      expect(Math.abs(f.landS - LIP - dist) / dist).toBeLessThan(0.03);
      expect(Math.abs(f.maxH - apex)).toBeLessThan(0.1);
    });
  }

  it('below JUMP_MIN_SPEED the car just rolls off the lip', () => {
    const track = Track.fromSource(straightSource(600));
    const air = new Airborne(new JumpProfile([{ s: LIP }], track));
    const car = createCarState();
    resetCarState(car, 0, LIP + 0.05, 0, JUMP.JUMP_MIN_SPEED - 1);
    air.update(LIP - 0.05, LIP + 0.05, LIP + 0.05, 0, car, DT, new Boost());
    expect(air.airborne).toBe(false);
  });
});

describe('Air mode of the car (SPEC 11.2)', () => {
  it('the velocity keeps its direction and steering stays within ±AIR_YAW_MAX', () => {
    const car = createCarState();
    resetCarState(car, 0, 0, 0.2, 46);
    car.vx = Math.sin(0.1) * 46; // travelling 0.1 rad off the nose
    car.vz = Math.cos(0.1) * 46;
    const dir0 = Math.atan2(car.vx, car.vz);
    const mods: PhysicsMods = { capBonus: 0.3, boostAccel: 30, airborne: true };
    for (let i = 0; i < 120; i++) {
      stepCar(car, { throttle: 1, brake: 1, steer: 1, drift: false }, DT, TUNING, mods);
      expect(Math.abs(car.yawRate)).toBeLessThanOrEqual(JUMP.AIR_YAW_MAX + 1e-12);
    }
    expect(Math.atan2(car.vx, car.vz)).toBeCloseTo(dir0, 12);
    expect(carSpeed(car)).toBeLessThan(46); // drag only: no drive, no brake, no boost
    expect(carSpeed(car)).toBeGreaterThan(45);
    expect(car.yawRate).toBeLessThan(0); // right steer turns right (heading decreases)
  });

  it('no new drift in the air; a held drift is frozen and releasing it ends it there', () => {
    const car = createCarState();
    resetCarState(car, 0, 0, 0, 40);
    const mods: PhysicsMods = { capBonus: 0, boostAccel: 0, airborne: true };
    stepCar(car, { throttle: 1, brake: 0, steer: 1, drift: true }, DT, TUNING, mods);
    expect(car.drifting).toBe(false);
    car.drifting = true;
    car.driftDir = 1;
    car.driftTime = 0.5;
    stepCar(car, { throttle: 1, brake: 0, steer: 1, drift: true }, DT, TUNING, mods);
    expect(car.drifting).toBe(true);
    expect(car.driftTime).toBe(0.5);
    stepCar(car, { throttle: 1, brake: 0, steer: 1, drift: false }, DT, TUNING, mods);
    expect(car.drifting).toBe(false);
    expect(car.driftEnd).toBe('release');
  });

  it('the MT charge pauses in the air (level kept) and gates do not fire above GATE_MAX_H', () => {
    const mt = new MiniTurbo();
    const car = createCarState();
    resetCarState(car, 0, 0, 0, 40);
    car.drifting = true;
    car.slip = -30 * DEG;
    mt.addCharge(1.5);
    mt.update(car, 0.5, false, true);
    expect(mt.charge).toBe(1.5);
    expect(mt.level).toBe(1);
    const bayside = getCourseById('bayside')!;
    const g = new Gates(bayside, Track.fromSource(bayside));
    const p = g.pads[0];
    expect(g.update(p.sU - 5, p.sU + 5, p.d, JUMP.GATE_MAX_H + 0.1)).toBe(-1);
    expect(g.update(p.sU - 5, p.sU + 5, p.d, 0.2)).toBe(0);
  });
});

describe('Landing (SPEC 11.2)', () => {
  it('straight and aligned: clean, the land boost fires', () => {
    const f = fly(46);
    expect(f.landedClean).toBe(true);
    expect(f.boost.source).toBe('land');
    expect(f.boost.remaining).toBeCloseTo(BOOST_SOURCES.land.duration, 9);
    expect(f.landSev).toBeGreaterThan(0.5);
  });

  it('body 25° off the travel direction: rough, speed lost and gripBlend 0', () => {
    const f = fly(46, { yaw: 25 * DEG });
    expect(f.landedClean).toBe(false);
    expect(f.boost.active).toBe(false);
    expect(f.car.gripBlend).toBe(0);
    const loss = JUMP.LAND_ROUGH_LOSS * Math.min(1, (25 - JUMP.LAND_CLEAN_SLIP) / JUMP.LAND_ROUGH_RANGE);
    expect(carSpeed(f.car)).toBeLessThan(f.takeoffV * (1 - loss * 0.9));
  });

  it('landing in a drift: no bonus, no penalty, the drift goes on', () => {
    const f = fly(46, {
      drift: true,
      steer: 1,
      setup: (c) => {
        c.drifting = true;
        c.driftDir = 1;
        c.driftHeld = true;
      },
    });
    expect(f.landedClean).toBe(false);
    expect(f.boost.active).toBe(false);
    expect(f.car.drifting).toBe(true);
  });
});

describe('RaceSim with a jump (TASKS 5-6)', () => {
  const bayside = getCourseById('bayside')!;
  // final straight (2294 – 2734): lip at 2360, a stopped sedan in the centre lane 25 m after it
  const course = (jump: boolean): CourseDef => ({
    ...bayside,
    id: jump ? 'test-jump' : 'test-nojump',
    gates: [],
    jumps: jump ? [{ s: 2360 }] : [],
    traffic: { seed: 1, streams: [], laneChangeProb: 0, handPlaced: [{ id: 0, type: 'sedan', lane: 1, s0: 2385, v: 0 }] },
  });

  function run(jump: boolean) {
    const sim = new RaceSim(course(jump), undefined, { trafficSeed: 1 });
    sim.damage.disabled = true;
    sim.trafficFrozen = true;
    const full: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };
    for (let i = 0; i < 5 / DT; i++) sim.step(full, DT, true); // build speed on the start straight
    sim.teleport(2330);
    let airborne = 0;
    for (let i = 0; i < 3 / DT; i++) {
      sim.step({ ...full, throttle: 0 }, DT, true);
      if (sim.air.airborne) airborne++;
    }
    return { sim, airborne };
  }

  it('flies over a sedan that the same run without the jump hits', () => {
    const a = run(true);
    expect(a.sim.run.jumps).toBe(1);
    expect(a.airborne).toBeGreaterThan(100);
    expect(a.sim.run.contactsTraffic).toBe(0);
    expect(a.sim.run.cleanLandings).toBe(1);
    const b = run(false);
    expect(b.sim.run.jumps).toBe(0);
    expect(b.sim.run.contactsTraffic).toBeGreaterThan(0);
  });
});
