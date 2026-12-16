// Course-out (SPEC 11.3 / 11.7, TASKS 5-8): hazard edge, no-fence jump, breach; the wall response
// options of collideWalls (hazard side, breach) and the RaceSim step 6–7 wiring.
import { describe, expect, it } from 'vitest';
import { FIXED_DT, TUNING } from '../src/config/tuning';
import type { CourseDef, HazardDef, JumpDef } from '../src/courses/CourseTypes';
import { CourseOut } from '../src/gameplay/CourseOut';
import { RaceSim } from '../src/gameplay/RaceSim';
import { carSpeed, createCarState, resetCarState, type DriveInput } from '../src/physics/CarPhysics';
import { DEG, wrapPi } from '../src/physics/math2d';
import { createTrackFrame, Track } from '../src/physics/track/Track';
import { breachHit, collideWalls, createWallHit, type WallOptions } from '../src/physics/WallCollision';
import { straightSource } from './fixtures';

const P = TUNING;
const HZ: HazardDef = { sStart: 300, sEnd: 400, side: 'right' };
const hzTrack = Track.fromSource({ ...straightSource(1200), hazards: [HZ] });
const plain = Track.fromSource(straightSource(1200));
const GROUND: WallOptions = { sideWallsOff: false, breach: true, hazardsSolid: false };

function halfExtent(rel: number): number {
  return (P.CAR_LENGTH / 2) * Math.abs(Math.sin(rel)) + (P.CAR_WIDTH / 2) * Math.abs(Math.cos(rel));
}

/** Car at (s, d) on a straight +Z track, heading rel to the track (right = negative), moving along it. */
function carAt(t: Track, s: number, d: number, relDeg: number, speed: number) {
  const w = t.toWorld(s, d, { x: 0, y: 0, z: 0 });
  const car = createCarState();
  resetCarState(car, w.x, w.z, relDeg * DEG, speed);
  const f = t.project(car.x, car.z, s, createTrackFrame());
  return { car, f };
}

/** Straight sprint course for RaceSim tests. */
function straightCourse(id: string, extra: { jumps?: JumpDef[]; hazards?: HazardDef[] } = {}): CourseDef {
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
    traffic: { seed: 1, streams: [], laneChangeProb: 0 },
    timeLimit: 90,
    medals: { gold: 40, silver: 45, bronze: 50 },
    scenery: { seed: 1, frontDensity: 0.5 },
    ...extra,
  };
}

describe('Track.hasWall (SPEC 11.3)', () => {
  it('false only on the hazard side inside the section', () => {
    expect(hzTrack.hasWall(350, 1)).toBe(false);
    expect(hzTrack.hasWall(350, -1)).toBe(true);
    expect(hzTrack.hasWall(299, 1)).toBe(true);
    expect(hzTrack.hasWall(401, 1)).toBe(true);
    expect(plain.hasWall(350, 1)).toBe(true);
  });
});

describe('collideWalls v1.1 (SPEC 2.9 / 11.3)', () => {
  it('50 m/s at 40° breaks through: no push-out, no reflection', () => {
    const rel = -40 * DEG;
    const { car, f } = carAt(plain, 100, plain.wallRight(100) - halfExtent(rel) + 0.05, -40, 50);
    const vx = car.vx;
    const vz = car.vz;
    const hit = collideWalls(car, f, plain, P, createWallHit(), GROUND);
    expect(hit.breach).toBe(true);
    expect(hit.side).toBe(1);
    expect(hit.impact).toBeCloseTo(50 * Math.sin(40 * DEG), 6);
    expect(car.vx).toBe(vx);
    expect(car.vz).toBe(vz);
  });

  it('50 m/s at 10° (gripping) only reflects (and 40° without the breach option reflects too)', () => {
    const r10 = -10 * DEG;
    const a = carAt(plain, 100, plain.wallRight(100) - halfExtent(r10) + 0.05, -10, 50);
    const h = collideWalls(a.car, a.f, plain, P, createWallHit(), GROUND);
    expect(h.breach).toBe(false);
    expect(h.side).toBe(1);
    expect(carSpeed(a.car)).toBeLessThan(50);
    const r40 = -40 * DEG;
    const b = carAt(plain, 100, plain.wallRight(100) - halfExtent(r40) + 0.05, -40, 50);
    expect(collideWalls(b.car, b.f, plain, P, createWallHit()).breach).toBe(false);
    // too slow for a breach even at a steep angle
    const c = carAt(plain, 100, plain.wallRight(100) - halfExtent(r40) + 0.05, -60, 20);
    expect(collideWalls(c.car, c.f, plain, P, createWallHit(), GROUND).breach).toBe(false);
  });

  it('v1.9 thresholds: grip 14 m/s inbound at ≥ 28 m/s, drifting 6 m/s inbound at ≥ 22 m/s', () => {
    expect(P.WALL_BREACH_IMPACT).toBe(14);
    expect(P.WALL_BREACH_MIN_SPEED).toBe(28);
    expect(P.WALL_BREACH_DRIFT_IMPACT).toBe(6);
    expect(P.WALL_BREACH_DRIFT_MIN_SPEED).toBe(22);
    expect(breachHit(14, 28, false, P)).toBe(true);
    expect(breachHit(13.9, 40, false, P)).toBe(false);
    expect(breachHit(20, 27.9, false, P)).toBe(false);
    expect(breachHit(6, 22, true, P)).toBe(true);
    expect(breachHit(6, 22, false, P)).toBe(false); // the same hit without a drift only reflects
    expect(breachHit(5.9, 40, true, P)).toBe(false);
    expect(breachHit(10, 21.9, true, P)).toBe(false);
  });

  /** A car at the right rail, heading relDeg (right = negative), speed v, optionally drifting. */
  function railHit(relDeg: number, v: number, drifting: boolean) {
    const { car, f } = carAt(plain, 100, plain.wallRight(100) - halfExtent(relDeg * DEG) + 0.05, relDeg, v);
    car.drifting = drifting;
    car.driftDir = drifting ? 1 : 0;
    return collideWalls(car, f, plain, P, createWallHit(), GROUND);
  }

  it('v1.9: a mid-speed drift into the rail breaks it (30 m/s at 15°, 24 m/s at 20°)', () => {
    expect(railHit(-15, 30, true).breach).toBe(true);
    expect(railHit(-20, 24, true).breach).toBe(true);
    // over-speed grip contact: 40 m/s at 25°, 30 m/s at 30°
    expect(railHit(-25, 40, false).breach).toBe(true);
    expect(railHit(-30, 30, false).breach).toBe(true);
  });

  it('v1.9: low-speed contacts and gentle scrapes keep the rail (no course-out)', () => {
    // low speed, even steep / drifting
    expect(railHit(-45, 18, true).breach).toBe(false);
    expect(railHit(-60, 20, false).breach).toBe(false);
    // gentle scrape along the rail: drifting 40 m/s at 6°, gripping 50 m/s at 12°, mid-speed grip 30 m/s at 15°
    expect(railHit(-6, 40, true).breach).toBe(false);
    expect(railHit(-12, 50, false).breach).toBe(false);
    const h = railHit(-15, 30, false);
    expect(h.breach).toBe(false);
    expect(h.side).toBe(1);
    expect(h.impact).toBeGreaterThan(0);
  });

  it('breach disabled by WALL_BREACH_ENABLED = false', () => {
    const rel = -45 * DEG;
    const { car, f } = carAt(plain, 100, plain.wallRight(100) - halfExtent(rel) + 0.05, -45, 60);
    P.WALL_BREACH_ENABLED = false;
    try {
      expect(collideWalls(car, f, plain, P, createWallHit(), GROUND).breach).toBe(false);
    } finally {
      P.WALL_BREACH_ENABLED = true;
    }
  });

  it('no wall on the hazard side (unless hazardsSolid); the other side still holds', () => {
    const d = hzTrack.wallRight(350) - P.CAR_WIDTH / 2 + 0.3;
    const a = carAt(hzTrack, 350, d, -5, 40);
    const h = collideWalls(a.car, a.f, hzTrack, P, createWallHit(), GROUND);
    expect(h.side).toBe(0);
    expect(h.gapR).toBe(Infinity);
    expect(a.f.d).toBeCloseTo(d, 9);
    const b = carAt(hzTrack, 350, d, -5, 40);
    expect(collideWalls(b.car, b.f, hzTrack, P, createWallHit(), { ...GROUND, hazardsSolid: true }).side).toBe(1);
    const left = carAt(hzTrack, 350, -d, 5, 40);
    expect(collideWalls(left.car, left.f, hzTrack, P, createWallHit(), GROUND).side).toBe(-1);
  });

  it('gap = clearance to the nearer wall', () => {
    const { car, f } = carAt(plain, 100, 2, 0, 30);
    const h = collideWalls(car, f, plain, P, createWallHit());
    expect(h.gapR).toBeCloseTo(plain.wallRight(100) - 2 - P.CAR_WIDTH / 2, 9);
    expect(h.gapL).toBeCloseTo(2 - plain.wallLeft(100) - P.CAR_WIDTH / 2, 9);
    expect(h.gap).toBe(h.gapR);
  });
});

describe('CourseOut.check (SPEC 11.3)', () => {
  const hit = createWallHit();
  it('edge: centre beyond the edge of the hazard side on the ground; overhang alone is safe', () => {
    const co = new CourseOut(hzTrack);
    const edge = hzTrack.wallRight(350);
    expect(co.check({ s: 350, d: edge - 0.2, airborne: false, overWall: false }, hit)).toBe(false);
    expect(co.check({ s: 350, d: edge + 0.01, airborne: false, overWall: false }, hit)).toBe(true);
    expect(co.kind).toBe('edge');
    expect(co.side).toBe(1);
    // the walled side / outside the section never gives an edge course-out
    expect(co.check({ s: 350, d: -edge - 0.01, airborne: false, overWall: false }, hit)).toBe(false);
    expect(co.check({ s: 450, d: edge + 0.01, airborne: false, overWall: false }, hit)).toBe(false);
    co.disabled = true;
    expect(co.check({ s: 350, d: edge + 0.01, airborne: false, overWall: false }, hit)).toBe(false);
  });

  it('jump: centre over the wall line while above the parapets', () => {
    const co = new CourseOut(plain);
    const w = plain.wallLeft(100);
    expect(co.check({ s: 100, d: w - 0.01, airborne: true, overWall: true }, hit)).toBe(true);
    expect(co.kind).toBe('jump');
    expect(co.side).toBe(-1);
    expect(co.check({ s: 100, d: w + 0.5, airborne: true, overWall: true }, hit)).toBe(false);
  });

  it('breach comes from the wall hit', () => {
    const co = new CourseOut(plain);
    const h = createWallHit();
    h.breach = true;
    h.side = -1;
    expect(co.check({ s: 100, d: 0, airborne: false, overWall: false }, h)).toBe(true);
    expect(co.kind).toBe('breach');
    expect(co.side).toBe(-1);
  });
});

describe('RaceSim course-out (steps 6–7)', () => {
  const steerRight: DriveInput = { throttle: 1, brake: 0, steer: 1, drift: false };

  /** Place the car at s (lane centre d) with speed v and heading rel (deg, + = left of the track). */
  function place(sim: RaceSim, s: number, d: number, relDeg: number, v: number): void {
    sim.teleport(s);
    const w = sim.track.toWorld(s, d, { x: 0, y: 0, z: 0 });
    resetCarState(sim.car, w.x, w.z, relDeg * DEG, v);
    sim.tracker.reset(s, d);
    sim.tracker.update(sim.car.x, sim.car.z);
    sim.tracker.sU = s;
  }

  it('hazard: steering off the edge ends the run (clock stopped, car frozen)', () => {
    const sim = new RaceSim(straightCourse('co-hazard', { hazards: [HZ] }), undefined, { traffic: false });
    place(sim, 320, 3.6, 0, 40);
    let i = 0;
    for (; i < 400 && sim.run.outcome === 'running'; i++) sim.step(steerRight, FIXED_DT, true);
    expect(sim.run.outcome).toBe('courseOut');
    expect(sim.courseOutKind).toBe('edge');
    expect(sim.courseOutSide).toBe(1);
    expect(sim.courseOutNow).toBe(true);
    expect(sim.run.endTime).toBeCloseTo(sim.t, 9);
    expect(sim.tracker.d).toBeGreaterThan(sim.track.wallRight(sim.tracker.s));
    const x = sim.car.x;
    const t = sim.t;
    for (let k = 0; k < 60; k++) sim.step(steerRight, FIXED_DT, true);
    expect(sim.car.x).toBe(x);
    expect(sim.t).toBe(t);
    expect(sim.courseOutNow).toBe(false);
  });

  it('hazard with course-out disabled (or untimed): the wall holds', () => {
    const sim = new RaceSim(straightCourse('co-hazard', { hazards: [HZ] }), undefined, { traffic: false });
    sim.courseOut.disabled = true;
    place(sim, 320, 3.6, 0, 40);
    for (let i = 0; i < 300; i++) sim.step(steerRight, FIXED_DT, true);
    expect(sim.run.outcome).toBe('running');
    sim.courseOut.disabled = false;
    place(sim, 320, 3.6, 0, 40);
    for (let i = 0; i < 300; i++) sim.step(steerRight, FIXED_DT, false);
    expect(sim.run.outcome).toBe('running');
    expect(sim.tracker.d).toBeLessThan(sim.track.wallRight(sim.tracker.s));
  });

  it('no-fence jump taken at an angle flies over the parapet → jump; with fence the wall stops it', () => {
    const coast: DriveInput = { throttle: 1, brake: 0, steer: 0, drift: false };
    for (const fence of [false, true]) {
      const sim = new RaceSim(straightCourse(`co-jump-${fence}`, { jumps: [{ s: 600, fence }] }), undefined, { traffic: false });
      place(sim, 592, 2, -12, 50); // 12° to the right at the lip
      let maxOut = -Infinity;
      for (let i = 0; i < 300 && sim.run.outcome === 'running'; i++) {
        sim.step(coast, FIXED_DT, true);
        maxOut = Math.max(maxOut, sim.tracker.d - sim.track.wallRight(sim.tracker.s));
      }
      if (!fence) {
        expect(sim.run.outcome).toBe('courseOut');
        expect(sim.courseOutKind).toBe('jump');
        expect(sim.courseOutSide).toBe(1);
      } else {
        expect(sim.run.outcome).toBe('running');
        expect(maxOut).toBeLessThan(0);
        expect(sim.run.contactsWall).toBeGreaterThan(0);
      }
    }
  });

  it('breach: 60 m/s at 40° into the rail; 50 m/s at 10° only scrapes', () => {
    const coast: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    const a = new RaceSim(straightCourse('co-breach'), undefined, { traffic: false });
    place(a, 400, 3, -40, 60);
    for (let i = 0; i < 120 && a.run.outcome === 'running'; i++) a.step(coast, FIXED_DT, true);
    expect(a.run.outcome).toBe('courseOut');
    expect(a.courseOutKind).toBe('breach');
    const b = new RaceSim(straightCourse('co-breach'), undefined, { traffic: false });
    place(b, 400, 3, -10, 50);
    for (let i = 0; i < 120; i++) b.step(coast, FIXED_DT, true);
    expect(b.run.outcome).toBe('running');
    expect(b.run.contactsWall).toBeGreaterThan(0);
    expect(Math.abs(wrapPi(b.car.heading))).toBeLessThan(10 * DEG);
  });
});
