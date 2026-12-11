// One race on one course: the fixed-step pipeline of SPEC 1.4 without rendering (pure TS).
// Used by the game states and by the Node E2E / determinism tests. Traffic / near miss / gates are
// added in Phase 2 at the marked steps.
import { MT_SOURCES } from '../config/boost';
import { TUNING, type Tuning } from '../config/tuning';
import type { CourseDef } from '../courses/CourseTypes';
import {
  carSpeed,
  createCarState,
  NO_MODS,
  resetCarState,
  stepCar,
  type CarState,
  type DriveInput,
  type PhysicsMods,
} from '../physics/CarPhysics';
import { createWallHit, collideWalls, type WallHit } from '../physics/WallCollision';
import { Track } from '../physics/track/Track';
import { TrackTracker } from '../physics/track/TrackTracker';
import { Boost } from './Boost';
import { MiniTurbo, type MtLevel } from './MiniTurbo';
import { RunSession } from './RunSession';
import { Timing } from './Timing';

const trackCache = new Map<string, Track>();

/** Track of a course (built once per course id + version). */
export function courseTrack(course: CourseDef): Track {
  const key = `${course.id}@${course.version}`;
  let t = trackCache.get(key);
  if (!t) {
    t = Track.fromSource(course);
    trackCache.set(key, t);
  }
  return t;
}

/** Goal line in unwrapped progress sU (sprint: goalS, lap: one lap from startS). */
export function goalSU(course: CourseDef, track: Track): number {
  return course.type === 'lap' ? course.startS + track.length : (course.goalS ?? track.length);
}

export class RaceSim {
  readonly track: Track;
  readonly tracker: TrackTracker;
  readonly car: CarState = createCarState();
  readonly wallHit: WallHit = createWallHit();
  readonly miniTurbo = new MiniTurbo();
  readonly boost: Boost;
  readonly timing: Timing;
  readonly run = new RunSession();
  readonly goal: number;
  /** Game time of the run (s), advanced only while timed. */
  t = 0;
  /** Previous-step progress (for interpolation / timing). */
  sUPrev = 0;
  tPrev = 0;
  /** Per-step results (valid after step()). */
  firedLevel: MtLevel = 0;
  wallContact = false;
  wrongWayChanged = false;
  private readonly mods: PhysicsMods = { ...NO_MODS };
  private wasTouching = false;
  private wasDrifting = false;

  constructor(
    readonly course: CourseDef,
    readonly tuning: Tuning = TUNING,
  ) {
    this.track = courseTrack(course);
    this.tracker = new TrackTracker(this.track);
    this.boost = new Boost(undefined, undefined, tuning);
    this.goal = goalSU(course, this.track);
    this.timing = new Timing(course.checkpoints, this.goal);
    this.reset();
  }

  /** Lateral centre of the start lane. */
  get startD(): number {
    return this.track.laneCenter(this.course.startLane);
  }

  /** Back to the start grid (SPEC 1.3 items 1–3). */
  reset(): void {
    const s0 = this.course.startS;
    const d0 = this.startD;
    const p = this.track.toWorld(s0, d0, { x: 0, y: 0, z: 0 });
    const f = this.track.sampleAt(s0, this.tracker.frame);
    resetCarState(this.car, p.x, p.z, f.psi, 0);
    this.tracker.reset(s0, d0);
    this.tracker.update(p.x, p.z);
    this.tracker.sU = s0;
    this.run.reset();
    this.timing.reset();
    this.boost.reset();
    this.miniTurbo.reset();
    this.t = this.tPrev = 0;
    this.sUPrev = this.tracker.sU;
    this.firedLevel = 0;
    this.wallContact = false;
    this.wrongWayChanged = false;
    this.wasTouching = false;
    this.wasDrifting = false;
  }

  /**
   * One fixed step (SPEC 1.4). `timed` advances the race clock and checks checkpoints / goal
   * (PLAYING); FINISH / RESULT keep simulating without it. Returns the number of timing events.
   */
  step(inp: DriveInput, dt: number, timed: boolean): number {
    const car = this.car;
    const tr = this.tracker;
    this.sUPrev = tr.sU;
    this.tPrev = this.t;
    this.boost.beginStep();
    this.boost.mods(this.mods); // 2
    stepCar(car, inp, dt, this.tuning, this.mods); // 3
    tr.update(car.x, car.z); // 4
    collideWalls(car, tr.frame, this.track, this.tuning, this.wallHit); // 5
    // 6–7: traffic (Phase 2)
    tr.update(car.x, car.z); // 8
    const lv = this.miniTurbo.update(car, dt, this.wallHit.scraping); // 9
    this.firedLevel = lv;
    if (lv) {
      this.boost.apply(MT_SOURCES[lv - 1], car);
      this.run.mtCount[lv - 1]++;
    }
    // 10–11: near miss / gates (Phase 2)
    this.boost.update(dt); // 12

    let events = 0;
    if (timed) {
      this.t += dt; // 13
      this.run.elapsed = this.t;
      events = this.timing.update(this.sUPrev, tr.sU, this.tPrev, this.t);
    }

    // 14: stats / wrong way
    const run = this.run;
    const v = carSpeed(car);
    const touching = this.wallHit.side !== 0 || this.wallHit.impact > 0;
    this.wallContact = this.wallHit.impact > this.tuning.CONTACT_SPEED && !this.wasTouching;
    this.wasTouching = touching;
    this.wrongWayChanged = false;
    if (timed) {
      run.maxSpeed = Math.max(run.maxSpeed, v);
      if (this.wallContact) run.contactsWall++;
      if (car.drifting) {
        run.driftTime += dt;
        if (!this.wasDrifting) run.driftCount++;
      }
      const vTrack = car.vx * Math.sin(tr.frame.psi) + car.vz * Math.cos(tr.frame.psi);
      this.wrongWayChanged = run.updateWrongWay(vTrack, dt);
    }
    this.wasDrifting = car.drifting;
    return events;
  }
}
