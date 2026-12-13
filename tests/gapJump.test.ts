// Gap jumps (SPEC 13.2 / 13.3 / 13.9, TASKS 6-2): the flight table with drag, clearing / falling into the
// gap, the edge catch, a diagonal take-off out to the side, a slow roll off the lip, backing off the far
// deck, the quiet respawn of untimed runs, and the run statistics.
import { describe, expect, it } from 'vitest';
import { GAP, JUMP } from '../src/config/jump';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import type { CourseDef, JumpDef } from '../src/courses/CourseTypes';
import { Airborne } from '../src/gameplay/Airborne';
import { Boost } from '../src/gameplay/Boost';
import { RaceSim } from '../src/gameplay/RaceSim';
import { carSpeed, createCarState, resetCarState, stepCar, type DriveInput, type PhysicsMods } from '../src/physics/CarPhysics';
import { DEG } from '../src/physics/math2d';
import { JumpProfile, jumpSpec } from '../src/physics/track/JumpProfile';
import { Track } from '../src/physics/track/Track';
import { TrackTracker } from '../src/physics/track/TrackTracker';
import { straightSource } from './fixtures';

const DT = FIXED_DT;
const LIP = 600;
const coast: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };

function straightCourse(id: string, jumps: JumpDef[]): CourseDef {
  return {
    id,
    version: 1,
    name: id,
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
    jumps,
    traffic: { seed: 1, streams: [], laneChangeProb: 0 },
    timeLimit: 90,
    medals: { gold: 40, silver: 45, bronze: 50 },
    scenery: { seed: 1, frontDensity: 0.5 },
  };
}

/** Put the car at (s, d) heading relDeg off the track (right = negative) at speed v. */
function place(sim: RaceSim, s: number, d: number, relDeg: number, v: number): void {
  sim.teleport(s);
  const w = sim.track.toWorld(s, d, { x: 0, y: 0, z: 0 });
  resetCarState(sim.car, w.x, w.z, relDeg * DEG, v);
  sim.tracker.reset(s, d);
  sim.tracker.update(sim.car.x, sim.car.z);
  sim.tracker.sU = s;
}

function gapSim(gap: number, id = `gap-${gap}`): RaceSim {
  return new RaceSim(straightCourse(id, [{ s: LIP, kind: 'gap', gap }]), undefined, { traffic: false });
}

/** Drive until the flight is over (landing / course-out / respawn) or maxSteps. */
function flyThrough(sim: RaceSim, timed = true, inp: DriveInput = coast, maxSteps = 600) {
  const r = { takeoffs: 0, clear: -1, catchAt: -1, vBeforeCatch: 0, vAfterCatch: 0, events: [] as string[], landS: NaN };
  for (let i = 0; i < maxSteps; i++) {
    const vPrev = carSpeed(sim.car);
    sim.step(inp, DT, timed);
    const a = sim.air;
    if (a.tookOff) r.takeoffs++;
    if (a.gapPhase !== 'none') r.events.push(a.gapPhase);
    if (a.gapPhase === 'clear') r.clear = a.gapMargin;
    if (a.caught) {
      r.catchAt = sim.tracker.s;
      r.vBeforeCatch = vPrev;
      r.vAfterCatch = carSpeed(sim.car);
    }
    if (a.landed) {
      r.landS = sim.tracker.s;
      break;
    }
    if (sim.run.wrecked || sim.gapRespawned) break;
  }
  return r;
}

describe('gap flight table (SPEC 13.2, AIR_DRAG included: ±3 %)', () => {
  const table: [number, number][] = [
    [36, 46],
    [44, 64],
    [48, 74],
    [56, 97],
    [64, 123],
  ];
  for (const [v, dist] of table) {
    it(`${v} m/s: ${dist} m`, () => {
      const track = Track.fromSource(straightSource(1200));
      const profile = new JumpProfile([{ s: 300, kind: 'gap', gap: 30 }], track);
      const air = new Airborne(profile);
      const boost = new Boost();
      const tr = new TrackTracker(track);
      const car = createCarState();
      resetCarState(car, 0, 299.7, 0, v);
      tr.reset(299.7, 0);
      tr.update(car.x, car.z);
      const mods: PhysicsMods = { capBonus: 0, boostAccel: 0, airborne: false };
      let landS = NaN;
      for (let i = 0; i < 4 / DT && landS !== landS; i++) {
        const sPrev = tr.sU;
        mods.airborne = air.airborne;
        stepCar(car, coast, DT, TUNING, mods);
        tr.update(car.x, car.z);
        air.update(sPrev, tr.sU, tr.s, tr.frame.psi, car, DT, boost);
        if (air.landed) landS = tr.s;
      }
      expect(Math.abs(landS - 300 - dist) / dist).toBeLessThan(0.03);
    });
  }
});

describe('gap judgement in RaceSim (SPEC 13.3)', () => {
  it('48 m/s clears a 40 m gap: takeoff → clear with the landing margin, stats counted', () => {
    const sim = gapSim(40);
    place(sim, LIP - 1, 0, 0, 48);
    const r = flyThrough(sim);
    expect(sim.run.outcome).toBe('running');
    expect(r.events).toEqual(['takeoff', 'clear']);
    expect(r.clear).toBeGreaterThan(25);
    expect(r.clear).toBeCloseTo(r.landS - (LIP + 40), 0);
    expect(sim.run.gapClears).toBe(1);
    expect(sim.run.jumps).toBe(1);
    expect(sim.run.maxJumpDist).toBeCloseTo(r.landS - LIP, 0);
    expect(sim.run.stats(0).thrill?.gapClears).toBe(1);
  });

  it("30 m/s falls short of a 40 m gap: courseOut('gap'), the run ends", () => {
    const sim = gapSim(40);
    place(sim, LIP - 1, 0, 0, 30);
    const r = flyThrough(sim);
    expect(r.events).toEqual(['takeoff']);
    expect(sim.run.outcome).toBe('courseOut');
    expect(sim.courseOutKind).toBe('gap');
    expect(sim.courseOutNow).toBe(true);
    expect(sim.tracker.s).toBeGreaterThan(LIP);
    expect(sim.tracker.s).toBeLessThan(LIP + 40);
    expect(sim.run.gapClears).toBe(0);
  });

  it('edge catch: reaching the far edge 0.3 m below its deck lands at once, never clean, speed ×0.75', () => {
    // take-off speed whose drag-free path is 0.3 m below the far deck at the edge
    const j = jumpSpec({ s: LIP, kind: 'gap', gap: 40 });
    const hAt = (v: number) => {
      const t = 40 / v;
      return j.lipHeight + v * Math.sin(j.angle) * t - 0.5 * JUMP.JUMP_GRAVITY * t * t;
    };
    let lo = 20;
    let hi = 45;
    for (let k = 0; k < 50; k++) {
      const m = (lo + hi) / 2;
      if (hAt(m) < -j.drop - 0.3) lo = m;
      else hi = m;
    }
    const sim = gapSim(40);
    place(sim, LIP - 0.5, 0, 0, lo);
    const r = flyThrough(sim);
    expect(sim.run.outcome).toBe('running');
    expect(r.events).toEqual(['takeoff', 'catch']);
    expect(r.catchAt).toBeGreaterThanOrEqual(LIP + 40);
    expect(r.catchAt).toBeLessThan(LIP + 41);
    expect(r.vAfterCatch / r.vBeforeCatch).toBeCloseTo(1 - GAP.GAP_CATCH_LOSS, 2);
    expect(sim.air.clean).toBe(false);
    expect(sim.run.cleanLandings).toBe(0);
    expect(sim.run.gapClears).toBe(1);
  });

  it('a diagonal take-off (3° to the right from the outer lane) leaves over the gap to the side', () => {
    const sim = gapSim(50);
    const wall = sim.track.wallRight(LIP);
    place(sim, LIP - 0.5, wall - 2.3, -3, 62);
    const r = flyThrough(sim);
    expect(r.events).toEqual(['takeoff']);
    expect(sim.run.outcome).toBe('courseOut');
    expect(sim.courseOutKind).toBe('gap');
    expect(sim.courseOutSide).toBe(1);
    expect(sim.tracker.s).toBeLessThan(LIP + 50);
    // the same take-off straight clears it
    const ok = gapSim(50);
    place(ok, LIP - 0.5, wall - 2.3, 0, 62);
    flyThrough(ok);
    expect(ok.run.outcome).toBe('running');
    expect(ok.run.gapClears).toBe(1);
  });

  it('rolling off the lip slowly (5 m/s, below JUMP_MIN_SPEED) still launches — and falls', () => {
    const sim = gapSim(40);
    place(sim, LIP - 0.2, 0, 0, 5);
    const r = flyThrough(sim);
    expect(r.takeoffs).toBe(1);
    expect(sim.run.outcome).toBe('courseOut');
    expect(sim.courseOutKind).toBe('gap');
  });

  it('a kicker below JUMP_MIN_SPEED still just rolls down (v1.1 unchanged)', () => {
    const sim = new RaceSim(straightCourse('kicker-slow', [{ s: LIP }]), undefined, { traffic: false });
    place(sim, LIP - 0.2, 0, 0, 5);
    for (let i = 0; i < 120; i++) sim.step(coast, DT, true);
    expect(sim.run.jumps).toBe(0);
    expect(sim.air.airborne).toBe(false);
    expect(sim.run.outcome).toBe('running');
  });

  it('backing off the far deck into the gap falls', () => {
    const sim = gapSim(40);
    place(sim, LIP + 42, 0, 180, 5); // facing back, moving back towards the gap
    const r = flyThrough(sim);
    expect(r.takeoffs).toBe(0);
    expect(sim.run.outcome).toBe('courseOut');
    expect(sim.courseOutKind).toBe('gap');
  });

  it('untimed runs are put back quietly past the gap (lane centre, 30 m/s, along the track)', () => {
    const sim = gapSim(40);
    place(sim, LIP - 1, 1.2, 0, 30);
    flyThrough(sim, false);
    expect(sim.run.outcome).toBe('running');
    expect(sim.gapRespawned).toBe(true);
    expect(sim.gapRespawns).toBe(1);
    expect(sim.tracker.s).toBeCloseTo(LIP + 40 + GAP.GAP_RESPAWN_AFTER, 1);
    expect(sim.tracker.d).toBeCloseTo(sim.track.laneCenter(1), 1);
    expect(sim.tracker.sU).toBeCloseTo(LIP + 40 + GAP.GAP_RESPAWN_AFTER, 1);
    expect(carSpeed(sim.car)).toBeCloseTo(GAP.GAP_RESPAWN_SPEED, 6);
    expect(sim.air.airborne).toBe(false);
    // and drives on normally
    for (let i = 0; i < 120; i++) sim.step(coast, DT, false);
    expect(sim.run.outcome).toBe('running');
    expect(sim.gapRespawns).toBe(1);
  });

  it('the approach event fires once, GAP_WARN_AT[0] before the lip', () => {
    const sim = gapSim(40);
    place(sim, LIP - GAP.GAP_WARN_AT[0] - 5, 0, 0, 40);
    const hits: number[] = [];
    for (let i = 0; i < 120; i++) {
      sim.step(coast, DT, true);
      if (sim.gapApproach >= 0) hits.push(sim.tracker.s);
    }
    expect(hits.length).toBe(1);
    expect(hits[0]).toBeGreaterThanOrEqual(LIP - GAP.GAP_WARN_AT[0]);
    expect(hits[0]).toBeLessThan(LIP - GAP.GAP_WARN_AT[0] + 1);
  });
});

describe('v3 tight gaps (SPEC 13.10): full speed just clears, a mistake falls', () => {
  // the course gaps (midtown 62 m / skyline 65 m) on the straight test course, coasting from the lip
  for (const [gap, vFull] of [
    [62, 47],
    [65, 48.9],
  ] as const) {
    it(`${gap} m: ${vFull} m/s lands only 3 … 12 m past the far edge; 5 m/s less falls into the gap`, () => {
      const ok = gapSim(gap);
      place(ok, LIP - 1, 0, 0, vFull);
      const r = flyThrough(ok);
      expect(r.events).toEqual(['takeoff', 'clear']);
      expect(r.clear).toBeGreaterThanOrEqual(GAP.GAP_BOT_MARGIN);
      expect(r.clear).toBeLessThanOrEqual(GAP.GAP_BOT_MARGIN_MAX);
      const slow = gapSim(gap, `gap-${gap}-slow`);
      place(slow, LIP - 1, 0, 0, vFull - 5);
      flyThrough(slow);
      expect(slow.run.outcome).toBe('courseOut');
      expect(slow.courseOutKind).toBe('gap');
    });
  }
});
