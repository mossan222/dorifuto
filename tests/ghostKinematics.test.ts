// v1.8 position playback (docs/SPEC_REPLAY_AND_PHOTO.md 2.5 / 6.1): GhostKinematics from the own PB ghost
// (HDAG 30 Hz) and from the online #1 format (HDAZ 15 Hz) against the real run it was recorded from.
import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/config/tuning';
import { getCourseById } from '../src/courses';
import type { GhostPlayer } from '../src/gameplay/Ghost';
import { applyKinematics, createKinSample, GhostKinematics } from '../src/gameplay/GhostKinematics';
import { RaceSim } from '../src/gameplay/RaceSim';
import { ReplaySession } from '../src/gameplay/ReplaySession';
import { decodeTopGhost, encodeTopGhost } from '../src/online/ranking/topGhost';
import { carSpeed, type DriveInput } from '../src/physics/CarPhysics';
import { wrapPi } from '../src/physics/math2d';
import { driveRun } from './replayFixture';

interface Errors {
  pos: number[];
  speed: number[];
  heading: number[];
  steerSign: { n: number; ok: number };
  drift: { n: number; ok: number };
}

const p95 = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];

/** Live re-simulation of the run as the truth; the kinematics sampled at the same times. */
function compare(courseId: string, viaTop: boolean): Errors {
  const course = getCourseById(courseId)!;
  const run = driveRun(course, { traffic: false, drift: 3, rng: 21, noCourseOut: true });
  let rec: GhostPlayer = run.record;
  if (viaTop) rec = decodeTopGhost(encodeTopGhost(run.record)!, rec.meta)!;
  const kin = new GhostKinematics(rec);
  const s = new ReplaySession({ origin: 'last', course: run.course, mode: run.tape.mode, tape: run.tape, record: null, timeMs: null, outcome: run.tape.outcome });
  const e: Errors = { pos: [], speed: [], heading: [], steerSign: { n: 0, ok: 0 }, drift: { n: 0, ok: 0 } };
  const k = createKinSample();
  const end = run.tape.steps - Math.round(0.5 / FIXED_DT);
  while (s.step < end) {
    s.stepLive();
    if (s.step % 3 !== 0) continue;
    const c = s.sim.car;
    kin.sample(s.step * FIXED_DT, k);
    e.pos.push(Math.hypot(k.x - c.x, k.z - c.z));
    e.speed.push(Math.abs(Math.hypot(k.vx, k.vz) - carSpeed(c)));
    e.heading.push(Math.abs(wrapPi(k.heading - c.heading)));
    if (!c.drifting && Math.abs(c.steer) > 0.5 && carSpeed(c) > 10) {
      e.steerSign.n++;
      if (Math.sign(k.steer) === Math.sign(c.steer)) e.steerSign.ok++;
    }
    e.drift.n++;
    if (k.drifting === c.drifting) e.drift.ok++;
  }
  return e;
}

describe('GhostKinematics (position playback)', () => {
  it('own PB ghost (HDAG 30 Hz): position, speed, heading, steer and drift follow the real run', () => {
    for (const id of ['bayside', 'moonridge']) {
      const e = compare(id, false);
      expect(e.pos.length).toBeGreaterThan(200);
      expect(p95(e.pos)).toBeLessThan(0.15);
      expect(p95(e.speed)).toBeLessThan(1.5);
      expect(p95(e.heading)).toBeLessThan(0.05);
      expect(e.steerSign.ok / Math.max(1, e.steerSign.n)).toBeGreaterThan(0.8);
      expect(e.drift.ok / e.drift.n).toBeGreaterThan(0.95);
    }
  });

  it('online #1 format (HDAZ 15 Hz, estimated): still within a car width / a few km/h', () => {
    for (const id of ['midtown', 'moonridge']) {
      const e = compare(id, true);
      expect(p95(e.pos)).toBeLessThan(0.5);
      expect(p95(e.speed)).toBeLessThan(3);
      expect(p95(e.heading)).toBeLessThan(0.1);
      expect(e.steerSign.ok / Math.max(1, e.steerSign.n)).toBeGreaterThan(0.7);
      expect(e.drift.ok / e.drift.n).toBeGreaterThan(0.9);
    }
  });

  it('applyKinematics puts the state into a never-stepped sim (tracker, clock, lamps, boost)', () => {
    const course = getCourseById('bayside')!;
    const run = driveRun(course, { traffic: false, rng: 4 });
    const kin = new GhostKinematics(run.record);
    const sim = new RaceSim(course, undefined, { traffic: false });
    sim.reset();
    const drive: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
    const k = createKinSample();
    const t = run.record.duration / 2;
    kin.sample(t, k);
    applyKinematics(sim, k, t, drive, course.timeLimit, true);
    expect(sim.car.x).toBe(k.x);
    expect(sim.car.z).toBe(k.z);
    expect(sim.tracker.sU).toBeCloseTo(k.sU, 6);
    expect(Math.abs(sim.tracker.s - (k.sU % sim.track.length))).toBeLessThan(2);
    expect(sim.run.elapsed).toBeCloseTo(t, 9);
    expect(sim.t).toBe(t);
    expect(drive.throttle + drive.brake).toBeGreaterThan(0);
    // the end of the record: standing still, the clock capped at the limit
    kin.sample(run.record.duration + 5, k);
    expect(Math.hypot(k.vx, k.vz)).toBe(0);
    applyKinematics(sim, k, course.timeLimit + 10, drive, course.timeLimit);
    expect(sim.run.elapsed).toBe(course.timeLimit);
  });

  it('a seek (jump > 0.25 s) resets the filters; small steps low-pass the steer', () => {
    const run = driveRun(getCourseById('moonridge')!, { traffic: false, drift: 3, rng: 8 });
    const a = new GhostKinematics(run.record);
    const b = new GhostKinematics(run.record);
    const ka = createKinSample();
    const kb = createKinSample();
    for (let t = 0; t < 10; t += 1 / 60) a.sample(t, ka);
    b.sample(30, kb);
    a.sample(30, ka); // a jump: the same as a fresh sample
    expect(ka.steer).toBe(kb.steer);
    expect(ka.boostEnv).toBe(kb.boostEnv);
  });
});
