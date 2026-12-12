// Game modes (SPEC 12): ?mode= parsing, the toggle, and the RaceSim damage step per mode —
// TIME ATTACK never loses HP / crashes (contacts only push), SURVIVAL keeps SPEC 11.1; course-out is
// active in both.
import { describe, expect, it } from 'vitest';
import { DAMAGE } from '../src/config/damage';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import type { CourseDef, HazardDef } from '../src/courses/CourseTypes';
import { DEFAULT_MODE, GAME_MODES, modeHasDamage, modeLabel, otherMode, parseGameMode } from '../src/gameplay/GameMode';
import { RaceSim } from '../src/gameplay/RaceSim';
import { resetCarState, type DriveInput } from '../src/physics/CarPhysics';

const DT = FIXED_DT;
const full: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };

describe('GameMode helpers', () => {
  it('parses ?mode= values (case-insensitive), unknown → null', () => {
    expect(parseGameMode('timeattack')).toBe('timeattack');
    expect(parseGameMode('SURVIVAL')).toBe('survival');
    expect(parseGameMode(' TimeAttack ')).toBe('timeattack');
    expect(parseGameMode(null)).toBeNull();
    expect(parseGameMode(undefined)).toBeNull();
    expect(parseGameMode('')).toBeNull();
    expect(parseGameMode('hard')).toBeNull();
  });

  it('default survival; only survival has damage; toggle and labels', () => {
    expect(DEFAULT_MODE).toBe('survival');
    expect(GAME_MODES).toEqual(['timeattack', 'survival']);
    expect(modeHasDamage('survival')).toBe(true);
    expect(modeHasDamage('timeattack')).toBe(false);
    expect(otherMode('survival')).toBe('timeattack');
    expect(otherMode(otherMode('survival'))).toBe('survival');
    expect(modeLabel('timeattack')).toBe('TIME ATTACK');
    expect(modeLabel('survival')).toBe('SURVIVAL');
  });
});

// A stopped truck in the start lane, 150 m ahead of the grid on Bayside's first straight.
const bayside = getCourseById('bayside')!;
const truckCourse: CourseDef = {
  ...bayside,
  id: 'test-mode-truck',
  gates: [],
  traffic: { seed: 1, streams: [], laneChangeProb: 0, handPlaced: [{ id: 0, type: 'truck', lane: 1, s0: 180, v: 0 }] },
};

describe('RaceSim per mode (SPEC 12)', () => {
  it('a new sim is survival: ramming the truck crashes', () => {
    const sim = new RaceSim(truckCourse, undefined, { trafficSeed: 1 });
    expect(sim.mode).toBe('survival');
    for (let i = 0; i < 20 / DT && !sim.run.wrecked; i++) sim.step(full, DT, true);
    expect(sim.run.outcome).toBe('crash');
    expect(sim.run.hp).toBe(0);
  });

  it('timeattack: the same run only bounces off — no HP loss, no damage event, no crash', () => {
    const sim = new RaceSim(truckCourse, undefined, { trafficSeed: 1 });
    sim.mode = 'timeattack';
    let damageSteps = 0;
    for (let i = 0; i < 12 / DT; i++) {
      sim.step(full, DT, true);
      if (sim.damageAmount > 0 || sim.crashedNow) damageSteps++;
    }
    expect(damageSteps).toBe(0);
    expect(sim.run.outcome).toBe('running');
    expect(sim.run.contactsTraffic).toBeGreaterThan(0);
    expect(sim.run.hp).toBe(DAMAGE.HP_MAX);
    expect(sim.damage.hp).toBe(DAMAGE.HP_MAX);
    expect(sim.run.damageTaken).toBe(0);
  });

  it('switching the mode between runs applies from the next step (reset keeps it)', () => {
    const sim = new RaceSim(truckCourse, undefined, { trafficSeed: 1 });
    sim.mode = 'timeattack';
    for (let i = 0; i < 12 / DT; i++) sim.step(full, DT, true);
    expect(sim.run.outcome).toBe('running');
    sim.mode = 'survival';
    sim.reset();
    expect(sim.mode).toBe('survival');
    for (let i = 0; i < 20 / DT && !sim.run.wrecked; i++) sim.step(full, DT, true);
    expect(sim.run.outcome).toBe('crash');
  });

  it('timeattack keeps the course-out rule', () => {
    const HZ: HazardDef = { sStart: 300, sEnd: 400, side: 'right' };
    const course: CourseDef = {
      id: 'test-mode-hazard',
      version: 1,
      name: 'hz',
      subtitle: '',
      difficulty: 1,
      origin: { x: 0, y: 10, z: 0, heading: 0 },
      path: [{ kind: 'straight', length: 2000 }],
      type: 'sprint',
      lanes: 3,
      startS: 50,
      startLane: 1,
      goalS: 1700,
      checkpoints: [800],
      gates: [],
      traffic: { seed: 1, streams: [], laneChangeProb: 0 },
      timeLimit: 90,
      medals: { gold: 40, silver: 45, bronze: 50 },
      scenery: { seed: 1, frontDensity: 0.5 },
      hazards: [HZ],
    };
    const sim = new RaceSim(course, undefined, { traffic: false });
    sim.mode = 'timeattack';
    sim.teleport(320);
    const w = sim.track.toWorld(320, 3.6, { x: 0, y: 0, z: 0 });
    resetCarState(sim.car, w.x, w.z, 0, 40);
    sim.tracker.reset(320, 3.6);
    sim.tracker.update(sim.car.x, sim.car.z);
    sim.tracker.sU = 320;
    const steerRight: DriveInput = { throttle: 1, brake: 0, steer: 1, drift: false };
    for (let i = 0; i < 400 && sim.run.outcome === 'running'; i++) sim.step(steerRight, DT, true);
    expect(sim.run.outcome).toBe('courseOut');
  });
});
