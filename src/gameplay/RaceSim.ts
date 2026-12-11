// One race on one course: the fixed-step pipeline of SPEC 1.4 without rendering (pure TS).
// Used by the game states and by the Node E2E / determinism tests. Per-step results (drift start / end, scrape, contacts …) are exposed
// as fields so the game can turn them into EventBus events (gameplay does not depend on core).
import { AUTOPILOT } from '../config/autopilot';
import { MT_SOURCES, NEAR_MISS } from '../config/boost';
import { TRAFFIC } from '../config/traffic';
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
import { collideCarMoving, type BoxHit, type MovingObb } from '../physics/Collision';
import { createWallHit, collideWalls, type WallHit } from '../physics/WallCollision';
import { Track } from '../physics/track/Track';
import { TrackTracker } from '../physics/track/TrackTracker';
import type { AutopilotTrafficCar } from './Autopilot';
import { Boost } from './Boost';
import { Gates } from './Gates';
import { MiniTurbo, type MtLevel } from './MiniTurbo';
import { NearMiss, type NearMissCar } from './NearMiss';
import { RunSession } from './RunSession';
import { Timing } from './Timing';
import { generateTraffic, TrafficSim, type TrafficCarState } from './Traffic';
import type { TrafficCarDef } from '../courses/CourseTypes';

const trackCache = new Map<string, Track>();
const trafficCache = new Map<string, TrafficCarDef[]>();

/**
 * Traffic schedule of a course for a seed (default: the course's own seed). Schedules for the
 * course seed are generated once per course id + version; other seeds (random runs) are not cached.
 */
export function courseTraffic(course: CourseDef, track: Track, seed: number = course.traffic.seed): TrafficCarDef[] {
  if (seed !== course.traffic.seed) return generateTraffic(course, track, undefined, seed);
  const key = `${course.id}@${course.version}`;
  let t = trafficCache.get(key);
  if (!t) {
    t = generateTraffic(course, track);
    trafficCache.set(key, t);
  }
  return t;
}

/** A fresh random traffic seed (normal play: a new layout on every start / retry). */
export function randomTrafficSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff) + 1;
}

export interface RaceSimOptions {
  /** Spawn the course traffic (default true; ?traffic=0 turns it off). */
  traffic?: boolean;
  /** Traffic seed (default: the course's own seed, deterministic). */
  trafficSeed?: number;
}

/** A real traffic contact of the last step (SPEC 4.5). */
export interface TrafficContact {
  carId: number;
  sev: number;
  x: number;
  z: number;
}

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
  readonly gates: Gates;
  readonly nearMiss = new NearMiss();
  /** Replaced by reseedTraffic (a new schedule); the reference is not stable across runs. */
  traffic: TrafficSim;
  /** Seed of the current traffic schedule. */
  trafficSeed: number;
  private readonly trafficOn: boolean;
  readonly run = new RunSession();
  readonly goal: number;
  /** Game time of the run (s), advanced only while timed. */
  t = 0;
  /** Previous-step progress (for interpolation / timing). */
  sUPrev = 0;
  tPrev = 0;
  /** World time (s): advances on every step (also after the goal), drives the traffic. */
  tw = 0;
  twPrev = 0;
  /** Per-step results (valid after step()). */
  firedLevel: MtLevel = 0;
  wallContact = false;
  wrongWayChanged = false;
  /** Drift started on this step (direction), 0 otherwise. */
  driftStarted: -1 | 0 | 1 = 0;
  /** Drift ended on this step and the mini-turbo level it had. */
  driftEnded: 'none' | 'release' | 'cancel' = 'none';
  driftEndLevel: MtLevel = 0;
  /** Wall scraping state and whether it changed on this step. */
  scraping = false;
  scrapeChanged = false;
  /** Real traffic contacts of this step (valid up to trafficHitCount). */
  readonly trafficHits: TrafficContact[] = [];
  trafficHitCount = 0;
  /** Traffic cars near the player (contact candidates of the last step). */
  readonly nearCars: TrafficCarState[] = [];
  /** Gate fired on this step (index), −1 if none. */
  gateFired = -1;
  /** Debug tools (SPEC 9.6): traffic stands still / player ↔ traffic contacts are ignored. */
  trafficFrozen = false;
  contactsOff = false;
  private readonly nmCands: TrafficCarState[] = [];
  private readonly nmCars: NearMissCar[] = [];
  private readonly touchBox = (i: number) => this.nearMiss.markTouched(this.nearCars[i].index);
  private readonly boxes: MovingObb[] = [];
  private readonly boxHits: BoxHit[] = [];
  private readonly ignoreBox = (i: number) => this.nearCars[i].ignore > 0;
  private readonly mods: PhysicsMods = { ...NO_MODS };
  private wasTouching = false;
  private wasDrifting = false;

  constructor(
    readonly course: CourseDef,
    readonly tuning: Tuning = TUNING,
    opts: RaceSimOptions = {},
  ) {
    this.track = courseTrack(course);
    this.tracker = new TrackTracker(this.track);
    this.trafficOn = opts.traffic !== false;
    this.trafficSeed = opts.trafficSeed ?? course.traffic.seed;
    this.traffic = this.makeTraffic();
    this.boost = new Boost(undefined, undefined, tuning);
    this.goal = goalSU(course, this.track);
    this.timing = new Timing(course.checkpoints, this.goal);
    this.gates = new Gates(course, this.track);
    this.reset();
  }

  private makeTraffic(): TrafficSim {
    const defs = this.trafficOn ? courseTraffic(this.course, this.track, this.trafficSeed) : [];
    return new TrafficSim(defs, this.track, this.tuning);
  }

  /**
   * Regenerate the traffic schedule from another seed (same validation, SPEC 4.2). Call before
   * reset(); a no-op when the seed is unchanged.
   */
  reseedTraffic(seed: number): void {
    if (seed === this.trafficSeed) return;
    this.trafficSeed = seed;
    this.traffic = this.makeTraffic();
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
    this.traffic.reset();
    this.nearMiss.reset(this.traffic.count);
    this.gates.reset();
    this.gateFired = -1;
    this.t = this.tPrev = 0;
    this.tw = this.twPrev = 0;
    this.sUPrev = this.tracker.sU;
    this.firedLevel = 0;
    this.wallContact = false;
    this.wrongWayChanged = false;
    this.wasTouching = false;
    this.wasDrifting = false;
    this.driftStarted = 0;
    this.driftEnded = 'none';
    this.driftEndLevel = 0;
    this.scraping = false;
    this.scrapeChanged = false;
    this.trafficHitCount = 0;
    this.nearCars.length = 0;
  }

  /**
   * Debug teleport (SPEC 9.6): put the car at s (current lateral offset, clamped inside the outer
   * lanes) facing along the track, keeping its speed. Drift / MT charge are dropped; the race clock,
   * stats and gates are not touched, and no checkpoint fires for the jump.
   */
  teleport(s: number): void {
    const t = this.track;
    const s0 = t.closed ? t.wrapS(s) : Math.min(Math.max(s, 0), t.length);
    const half = t.laneCenter(t.lanes - 1);
    const d0 = Math.min(Math.max(this.tracker.d, -half), half);
    const p = t.toWorld(s0, d0, { x: 0, y: 0, z: 0 });
    const f = t.sampleAt(s0, this.tracker.frame);
    resetCarState(this.car, p.x, p.z, f.psi, carSpeed(this.car));
    this.miniTurbo.reset();
    this.tracker.reset(s0, d0);
    this.tracker.update(p.x, p.z);
    this.tracker.sU = s0;
    this.sUPrev = s0;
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
    this.twPrev = this.tw;
    this.boost.beginStep();
    this.boost.mods(this.mods); // 2
    stepCar(car, inp, dt, this.tuning, this.mods); // 3
    tr.update(car.x, car.z); // 4
    collideWalls(car, tr.frame, this.track, this.tuning, this.wallHit); // 5
    if (!this.trafficFrozen) this.tw += dt;
    this.traffic.step(this.tw, dt); // 6
    this.collideTraffic(timed); // 7
    tr.update(car.x, car.z); // 8
    this.driftEndLevel = this.miniTurbo.level;
    const lv = this.miniTurbo.update(car, dt, this.wallHit.scraping); // 9
    this.firedLevel = lv;
    if (lv) {
      this.boost.apply(MT_SOURCES[lv - 1], car);
      this.run.mtCount[lv - 1]++;
    }
    this.gateFired = -1;
    this.nearMiss.eventCount = 0;
    if (timed) {
      this.updateNearMiss(); // 10
      const g = this.gates.update(this.sUPrev, tr.sU, tr.d); // 11
      if (g >= 0) {
        this.boost.apply('gate', car);
        this.gateFired = g;
        this.run.gatesHit++;
      }
    }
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
    this.driftStarted = car.drifting && !this.wasDrifting ? car.driftDir : 0;
    this.driftEnded = car.driftEnd;
    this.scrapeChanged = this.wallHit.scraping !== this.scraping;
    this.scraping = this.wallHit.scraping;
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

  /** Step 7 (SPEC 4.5): player vs nearby traffic; the traffic share goes back as a bump. */
  private collideTraffic(timed: boolean): void {
    this.trafficHitCount = 0;
    if (this.contactsOff) return;
    const tr = this.tracker;
    const n = this.traffic.nearby(tr.sU, TRAFFIC.CONTACT_RANGE, this.nearCars);
    if (n === 0) return;
    const boxes = this.boxes;
    for (let i = 0; i < n; i++) {
      const c = this.nearCars[i];
      if (i >= boxes.length) boxes.push({ x: 0, z: 0, heading: 0, length: 0, width: 0, vx: 0, vz: 0, d: 0 });
      const b = boxes[i];
      b.x = c.x;
      b.z = c.z;
      b.heading = c.heading;
      b.length = c.length;
      b.width = c.width;
      b.vx = c.vx;
      b.vz = c.vz;
      b.d = c.d;
    }
    const hits = collideCarMoving(this.car, tr.frame, boxes, n, this.ignoreBox, this.tuning, this.boxHits, this.touchBox);
    for (let k = 0; k < hits; k++) {
      const h = this.boxHits[k];
      const c = this.nearCars[h.index];
      // the traffic car receives −n·dT, split into its own along / right axes
      const fx = Math.sin(c.heading);
      const fz = Math.cos(c.heading);
      const dvx = -h.nx * h.dT;
      const dvz = -h.nz * h.dT;
      this.traffic.bump(c.index, dvx * fx + dvz * fz, -dvx * fz + dvz * fx);
      c.ignore = this.tuning.TRAFFIC_IGNORE_TIME;
      if (k >= this.trafficHits.length) this.trafficHits.push({ carId: 0, sev: 0, x: 0, z: 0 });
      const e = this.trafficHits[k];
      e.carId = c.id;
      e.sev = h.sev;
      e.x = h.px;
      e.z = h.pz;
      if (timed) this.run.contactsTraffic++;
    }
    this.trafficHitCount = hits;
  }

  /** Step 10 (SPEC 4.4): near-miss state of the cars around the player → boost / MT charge. */
  private updateNearMiss(): void {
    const tr = this.tracker;
    const car = this.car;
    const n = this.traffic.nearby(tr.sU, NEAR_MISS.NEAR_MISS_RANGE, this.nmCands);
    const list = this.nmCars;
    for (let i = 0; i < n; i++) {
      const c = this.nmCands[i];
      if (i >= list.length) list.push({ index: 0, id: 0, ds: 0, dd: 0, length: 0, width: 0, vLong: 0 });
      const e = list[i];
      e.index = c.index;
      e.id = c.id;
      e.ds = this.traffic.deltaS(c, tr.sU);
      e.dd = c.d - tr.d;
      e.length = c.length;
      e.width = c.width;
      e.vLong = c.vLong;
    }
    const psi = tr.frame.psi;
    const k = this.nearMiss.update(
      {
        speed: carSpeed(car),
        vTrack: car.vx * Math.sin(psi) + car.vz * Math.cos(psi),
        psiRel: car.heading - psi,
        drifting: car.drifting,
      },
      list,
      n,
      this.tw,
      this.boost,
      this.miniTurbo,
      car,
    );
    const run = this.run;
    for (let i = 0; i < k; i++) {
      run.nearMissCount++;
      run.maxCombo = Math.max(run.maxCombo, this.nearMiss.events[i].combo);
    }
  }

  /**
   * Traffic around the player for the autopilot's lane choice (SPEC 5.8), written to out (entries
   * reused). A car signalling / changing lanes is listed in both lanes.
   */
  autopilotCars(out: AutopilotTrafficCar[], range = AUTOPILOT.AP_AVOID_DIST + 20): AutopilotTrafficCar[] {
    const sU = this.tracker.sU;
    const n = this.traffic.nearby(sU, range, this.nmCands);
    let k = 0;
    const put = (s: number, lane: number, v: number) => {
      if (k >= out.length) out.push({ sU: 0, lane: 0, v: 0 });
      const e = out[k++];
      e.sU = s;
      e.lane = lane;
      e.v = v;
    };
    for (let i = 0; i < n; i++) {
      const c = this.nmCands[i];
      const s = sU + this.traffic.deltaS(c, sU);
      put(s, c.lane, c.vLong);
      const ch = this.traffic.defs[c.index].change;
      if (c.signal !== 0 && ch) put(s, c.lane === ch.toLane ? this.traffic.defs[c.index].lane : ch.toLane, c.vLong);
    }
    out.length = k;
    return out;
  }
}
