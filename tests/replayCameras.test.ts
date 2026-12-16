// v1.8 replay / photo cameras (docs/SPEC_REPLAY_AND_PHOTO.md 2.6 / 3.2 / 6.1): the TV stations of all four
// courses, the CINEMA / HELI / TV shots along a driven run, and the common guard — never under the road or
// the terrain, never behind the walls / in the buildings / the forest, never inside a gantry or lamp post,
// never above an upper deck's underside (SKYLINE). The photo orbit's limits.
import { describe, expect, it } from 'vitest';
import { buildGuardEnv, carCovered, deckOk, guardCamera, guardSurface, inObstacle, lateralOk, type GuardEnv } from '../src/camera/cameraGuard';
import { PhotoOrbit } from '../src/camera/photoOrbit';
import { CinemaShot, createShot, HeliShot, pickStation, planTrackside, tvShot, type ShotCar, type TracksidePlan, type TracksideStation } from '../src/camera/replayShots';
import { PHOTO } from '../src/config/photo';
import { REPLAY } from '../src/config/replay';
import { FIXED_DT } from '../src/config/tuning';
import { COURSES, getCourseById } from '../src/courses';
import type { CourseDef } from '../src/courses/CourseTypes';
import { findHairpins } from '../src/gameplay/CourseRules';
import { courseTrack } from '../src/gameplay/RaceSim';
import { ReplaySession } from '../src/gameplay/ReplaySession';
import { DEG } from '../src/physics/math2d';
import { createTrackFrame } from '../src/physics/track/Track';
import { TougeTerrainLayout } from '../src/render/builders/TougeTerrainLayout';
import { driveRun } from './replayFixture';

const G = REPLAY.GUARD;
const EPS = 0.02;

interface CourseCams {
  course: CourseDef;
  env: GuardEnv;
  plan: TracksidePlan;
}

const cache = new Map<string, CourseCams>();
function cams(id: string): CourseCams {
  let c = cache.get(id);
  if (!c) {
    const course = getCourseById(id)!;
    const track = courseTrack(course);
    const ground =
      course.scenery.theme === 'touge'
        ? ((l: TougeTerrainLayout) => (x: number, z: number) => l.heightAt(x, z))(new TougeTerrainLayout({ track, hairpins: findHairpins(course), seed: course.scenery.seed }))
        : null;
    const env = buildGuardEnv(course, track, ground);
    c = { course, env, plan: planTrackside(env, course) };
    cache.set(id, c);
  }
  return c;
}

/** A camera point that sits where the guard wants it (any problem is reported by name). */
function problems(env: GuardEnv, p: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }, s: number, minClear: number = G.MIN_CLEAR): string[] {
  const out: string[] = [];
  const surf = guardSurface(env, p.x, p.z, s);
  if (surf !== null && p.y < surf + minClear - EPS) out.push(`under the surface ${(p.y - surf).toFixed(2)}`);
  if (env.ground) {
    const g = env.ground(p.x, p.z);
    if (g !== null && p.y < g + minClear - EPS) out.push(`under the terrain ${(p.y - g).toFixed(2)}`);
  }
  if (!lateralOk(env, p, s)) out.push('outside the walls / corridor');
  if (inObstacle(env, p, s)) out.push('inside a gantry / lamp');
  if (!deckOk(env, p, target, s, minClear)) out.push('in / over a deck');
  return out;
}

const frame = createTrackFrame();

describe('TV stations (planTrackside) on all four courses', () => {
  for (const course of COURSES) {
    it(`${course.id}: the driven range is covered and every station is clear`, () => {
      const { env, plan } = cams(course.id);
      expect(plan.stations.length).toBeGreaterThan(10);
      expect(plan.coverage).toBeGreaterThan(0.95);
      for (const st of plan.stations) {
        env.track.sampleAt(st.s, frame);
        const target = { x: frame.x, y: frame.y + REPLAY.CAM.TRACKSIDE.LOOK_HEIGHT, z: frame.z };
        expect(problems(env, st, target, st.s), `${course.id} station s=${st.s.toFixed(0)}`).toEqual([]);
        // the guard has nothing to say about it
        const p = { x: st.x, y: st.y, z: st.z };
        expect(guardCamera(env, p, { target, hintS: st.s })).toBeLessThanOrEqual(REPLAY.CAM.TRACKSIDE.STILL + 1e-9);
        expect(st.lo).toBeLessThanOrEqual(0);
        expect(st.hi - st.lo).toBeGreaterThanOrEqual(REPLAY.CAM.TRACKSIDE.MIN_COVER);
      }
    });
  }
});

describe('replay shots along a bot run (CINEMA / HELI / TV)', () => {
  for (const course of COURSES) {
    it(`${course.id}: no shot is under the road / terrain, behind a wall, in an obstacle or a deck`, () => {
      const { env, plan } = cams(course.id);
      const run = driveRun(course, { bot: true, traffic: false });
      const s = new ReplaySession({ origin: 'last', course: run.course, mode: run.tape.mode, tape: run.tape, record: null, timeMs: null, outcome: run.tape.outcome });
      const cinema = new CinemaShot();
      const heli = new HeliShot();
      const shot = createShot();
      let station: TracksideStation | null = null;
      const fogFar = 400;
      const dt = 4 * FIXED_DT;
      let frames = 0;
      let tvFrames = 0;
      const bad: string[] = [];
      while (s.step < s.totalSteps) {
        for (let i = 0; i < 4 && s.step < s.totalSteps; i++) s.stepLive();
        const sim = s.sim;
        const tr = sim.tracker;
        const lift = sim.air.airborne ? sim.air.h : sim.jumps.surface(tr.s);
        const car: ShotCar = { x: sim.car.x, y: tr.frame.y - tr.d * Math.sin(tr.frame.bank) + lift, z: sim.car.z, s: tr.s, d: tr.d, heading: sim.car.heading };
        frames++;
        const look = { x: car.x, y: car.y + 0.5, z: car.z };
        const c1 = cinema.update(env, car, dt, shot);
        for (const p of problems(env, c1, look, car.s)) bad.push(`cinema t=${s.time.toFixed(1)} ${p}`);
        if (!carCovered(env, car.x, car.y, car.z, car.s)) {
          const h = heli.update(env, car, dt, fogFar, shot);
          for (const p of problems(env, h, look, car.s)) bad.push(`heli t=${s.time.toFixed(1)} ${p}`);
        } else heli.reset();
        station = pickStation(plan, env.track, car.s, station);
        if (station && tvShot(station, car, fogFar, shot)) tvFrames++;
      }
      expect(frames).toBeGreaterThan(100);
      expect(tvFrames / frames).toBeGreaterThan(0.6);
      expect(bad.slice(0, 5)).toEqual([]);
    });
  }
});

describe('cameraGuard', () => {
  it('city: a point behind the wall / under the road / inside a gantry pole is moved out', () => {
    const { env } = cams('bayside');
    const t = env.track;
    const s = 600;
    t.sampleAt(s, frame);
    const target = { x: frame.x, y: frame.y + 0.6, z: frame.z };
    const d = t.wallRight(s) + 6;
    const behind = { x: frame.x - Math.cos(frame.psi) * d, y: frame.y + 1.5, z: frame.z + Math.sin(frame.psi) * d };
    expect(lateralOk(env, behind, s)).toBe(false);
    expect(guardCamera(env, behind, { target, hintS: s })).toBeGreaterThan(0);
    expect(problems(env, behind, target, s)).toEqual([]);
    const under = { x: frame.x, y: frame.y - 3, z: frame.z };
    guardCamera(env, under, { target, hintS: s });
    expect(problems(env, under, target, s)).toEqual([]);
    const pole = env.obstacles.find((o) => o.x1 === o.x2)!;
    const inPole = { x: pole.x1 + 0.1, y: (pole.y0 + pole.y1) / 2, z: pole.z1 };
    t.sampleAt(pole.s, frame);
    const tg = { x: frame.x, y: frame.y + 0.6, z: frame.z };
    expect(inObstacle(env, inPole, pole.s)).not.toBeNull();
    guardCamera(env, inPole, { target: tg, hintS: pole.s });
    expect(inObstacle(env, inPole, pole.s)).toBeNull();
  });

  it('pull mode (photo orbit) moves toward the car instead of sliding along the wall', () => {
    const { env } = cams('midtown');
    const t = env.track;
    const s = 400;
    t.sampleAt(s, frame);
    const target = { x: frame.x, y: frame.y + 0.6, z: frame.z };
    const d = t.wallLeft(s) - 10;
    const p = { x: frame.x - Math.cos(frame.psi) * d, y: frame.y + 2, z: frame.z + Math.sin(frame.psi) * d };
    const d0 = Math.hypot(p.x - target.x, p.z - target.z);
    // direction from the target before / after: the same line (pulled in)
    const ux = (p.x - target.x) / d0;
    const uz = (p.z - target.z) / d0;
    guardCamera(env, p, { target, hintS: s, pull: true, minClear: PHOTO.ORBIT.MIN_CLEAR });
    const d1 = Math.hypot(p.x - target.x, p.z - target.z);
    expect(d1).toBeLessThan(d0);
    expect(Math.abs((p.x - target.x) / d1 - ux)).toBeLessThan(0.05);
    expect(Math.abs((p.z - target.z) / d1 - uz)).toBeLessThan(0.05);
    expect(lateralOk(env, p, s)).toBe(true);
  });

  it('touge: never under the terrain, outside the forest only above the trees', () => {
    const { env } = cams('moonridge');
    const t = env.track;
    for (let s = 200; s < t.length - 200; s += 97) {
      t.sampleAt(s, frame);
      const target = { x: frame.x, y: frame.y + 0.6, z: frame.z };
      const d = t.wallRight(s) + 12;
      const p = { x: frame.x - Math.cos(frame.psi) * d, y: frame.y - 4, z: frame.z + Math.sin(frame.psi) * d };
      guardCamera(env, p, { target, hintS: s });
      expect(problems(env, p, target, s), `s=${s}`).toEqual([]);
    }
  });

  it('skyline: a camera over an upper deck comes down under it when the car is below', () => {
    const { env } = cams('skyline');
    expect(env.stacked).toBe(true);
    const t = env.track;
    let found = 0;
    for (let s = 0; s < t.length && found < 5; s += 7) {
      t.sampleAt(s, frame);
      if (!carCovered(env, frame.x, frame.y, frame.z, s)) continue;
      found++;
      const target = { x: frame.x, y: frame.y + 0.6, z: frame.z };
      const p = { x: frame.x, y: frame.y + 25, z: frame.z };
      guardCamera(env, p, { target, hintS: s });
      expect(deckOk(env, p, target, s, G.MIN_CLEAR), `s=${s}`).toBe(true);
      expect(p.y).toBeLessThan(frame.y + 25);
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe('PhotoOrbit (3.2)', () => {
  it('starts from the current camera, keeps its limits, follows smoothly and resets', () => {
    const o = new PhotoOrbit();
    const car = { x: 10, y: 2, z: -5 };
    o.init({ x: 10, y: 2 + PHOTO.ORBIT.LIFT_DEFAULT + 3, z: -5 - 6 }, car, 55);
    const look = { x: 0, y: 0, z: 0 };
    const cam = { x: 0, y: 0, z: 0 };
    o.place(car, look, cam);
    expect(cam.x).toBeCloseTo(10, 6);
    expect(cam.y).toBeCloseTo(2 + PHOTO.ORBIT.LIFT_DEFAULT + 3, 6);
    expect(cam.z).toBeCloseTo(-11, 6);
    expect(o.cur.fov).toBe(55);
    o.rotate(0, 1e6);
    expect(o.goal.pitch).toBeCloseTo(PHOTO.ORBIT.PITCH[1] * DEG, 9);
    o.rotate(0, -1e7);
    expect(o.goal.pitch).toBeCloseTo(PHOTO.ORBIT.PITCH[0] * DEG, 9);
    o.zoom(1e6);
    expect(o.goal.dist).toBe(PHOTO.ORBIT.DIST[1]);
    o.pinch(1e6);
    expect(o.goal.dist).toBe(PHOTO.ORBIT.DIST[0]);
    o.fovBy(1e3);
    expect(o.goal.fov).toBe(PHOTO.ORBIT.FOV[1]);
    o.setFov(-5);
    expect(o.goal.fov).toBe(PHOTO.ORBIT.FOV[0]);
    o.liftBy(100);
    expect(o.goal.lift).toBe(PHOTO.ORBIT.LIFT[1]);
    // smoothing: part of the way after one TAU, (almost) there after many
    const before = o.cur.dist;
    o.update(PHOTO.ORBIT.TAU);
    expect(o.cur.dist).toBeLessThan(before);
    expect(o.cur.dist).toBeGreaterThan(PHOTO.ORBIT.DIST[0]);
    for (let i = 0; i < 200; i++) o.update(1 / 60);
    expect(o.cur.dist).toBeCloseTo(PHOTO.ORBIT.DIST[0], 6);
    o.place(car, look, cam);
    expect(Math.hypot(cam.x - look.x, cam.y - look.y, cam.z - look.z)).toBeCloseTo(PHOTO.ORBIT.DIST[0], 6);
    o.reset();
    for (let i = 0; i < 200; i++) o.update(1 / 60);
    expect(o.cur.fov).toBeCloseTo(55, 6);
  });
});
