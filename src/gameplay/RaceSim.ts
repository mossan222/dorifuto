// One race on one course: the fixed-step pipeline of SPEC 1.4 without rendering (pure TS).
// Used by the game states and by the Node E2E / determinism tests. Per-step results (drift start / end, scrape, contacts …) are exposed
// as fields so the game can turn them into EventBus events (gameplay does not depend on core).
import { AUTOPILOT } from '../config/autopilot';
import { MT_SOURCES, NEAR_MISS } from '../config/boost';
import { JUMP } from '../config/jump';
import { TRAFFIC } from '../config/traffic';
import { TUNING, type Tuning } from '../config/tuning';
import type { CourseDef } from '../courses/CourseTypes';
import {
  carSpeed,
  createCarState,
  endDrift,
  NO_MODS,
  resetCarState,
  stepCar,
  type CarState,
  type DriveInput,
  type PhysicsMods,
} from '../physics/CarPhysics';
import { collideCarMoving, type BoxHit, type MovingObb } from '../physics/Collision';
import { createWallHit, collideWalls, type WallHit } from '../physics/WallCollision';
import { JumpProfile } from '../physics/track/JumpProfile';
import { Track } from '../physics/track/Track';
import { TrackTracker } from '../physics/track/TrackTracker';
import { Airborne } from './Airborne';
import type { AutopilotTrafficCar } from './Autopilot';
import { Boost } from './Boost';
import { Damage, type DamageCause, type DamageContact } from './Damage';
import { Gates } from './Gates';
import { MiniTurbo, type MtLevel } from './MiniTurbo';
import { NearMiss, type NearMissCar } from './NearMiss';
import { RunSession } from './RunSession';
import { Timing } from './Timing';
import { generateTraffic, TrafficSim, type TrafficCarState } from './Traffic';
import { Wreck } from './Wreck';
import type { TrafficCarDef } from '../courses/CourseTypes';

const trackCache = new Map<string, Track>();
const alwaysIgnore = () => true;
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

/** A real traffic contact of the last step (SPEC 4.5), with what the damage check needs (SPEC 11.1). */
export interface TrafficContact extends DamageContact {
  carId: number;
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
  /** v1.1 (SPEC 11): HP, the post-crash slide, course jumps and the airborne state. */
  readonly damage = new Damage();
  readonly wreck = new Wreck();
  readonly jumps: JumpProfile;
  readonly air: Airborne;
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
  /** HP lost on this step (0 = none; cause / point in damage) and whether it crashed the car. */
  damageAmount = 0;
  crashedNow = false;
  /** Cause and side of the crash of this run (valid once run.outcome is 'crash'). */
  crashCause: DamageCause = 'sedan';
  crashSide: -1 | 1 = 1;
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
    this.jumps = new JumpProfile(course.jumps, this.track);
    this.air = new Airborne(this.jumps);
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
    this.damage.reset();
    this.wreck.reset();
    this.air.reset();
    this.damageAmount = 0;
    this.crashedNow = false;
    this.crashCause = 'sedan';
    this.crashSide = 1;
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
    this.air.reset();
    this.tracker.reset(s0, d0);
    this.tracker.update(p.x, p.z);
    this.tracker.sU = s0;
    this.sUPrev = s0;
    this.wasDrifting = false;
  }

  /**
   * End the run with a crash now (SPEC 11.1 crash step): the clock stops at the current t, the drift is
   * cancelled (charge lost), the boost is emptied and the slide begins. Also the debug "force crash".
   * No-op once the run has an outcome.
   */
  crash(cause: DamageCause = 'sedan', side: -1 | 1 = 1): boolean {
    if (!this.run.wreck('crash', this.t)) return false;
    const car = this.car;
    endDrift(car, 'cancel');
    this.miniTurbo.reset();
    this.boost.remaining = 0;
    this.air.reset();
    this.wreck.begin(car, side);
    this.crashCause = cause;
    this.crashSide = side;
    this.crashedNow = true;
    return true;
  }

  /**
   * One fixed step (SPEC 1.4). `timed` advances the race clock and checks checkpoints / goal
   * (PLAYING); FINISH / RESULT keep simulating without it. Returns the number of timing events.
   */
  step(inp: DriveInput, dt: number, timed: boolean): number {
    const car = this.car;
    const tr = this.tracker;
    const run = this.run;
    this.sUPrev = tr.sU;
    this.tPrev = this.t;
    this.twPrev = this.tw;
    this.boost.beginStep();
    this.firedLevel = 0;
    this.gateFired = -1;
    this.nearMiss.eventCount = 0;
    this.trafficHitCount = 0;
    this.damageAmount = 0;
    this.crashedNow = false;
    this.timing.eventCount = 0;
    if (run.wrecked) {
      this.stepWrecked(dt);
      return 0;
    }
    const air = this.air;
    this.boost.mods(this.mods); // 2
    this.mods.airborne = air.airborne;
    stepCar(car, inp, dt, this.tuning, this.mods); // 3
    tr.update(car.x, car.z); // 4
    air.update(this.sUPrev, tr.sU, tr.s, tr.frame.psi, car, dt, this.boost); // 5
    if (timed && air.tookOff) run.jumps++;
    if (timed && air.landed) {
      if (air.clean) run.cleanLandings++;
      run.maxAirTime = Math.max(run.maxAirTime, air.lastAirTime);
    }
    // 6: over the parapets of a no-fence jump the side walls do not hold (course-out: TASKS 5-8)
    const overWall = air.airborne && !air.fence && air.clearance(tr.s) > JUMP.PARAPET_CLEAR;
    collideWalls(car, tr.frame, this.track, this.tuning, this.wallHit, overWall);
    if (!this.trafficFrozen) this.tw += dt;
    this.traffic.step(this.tw, dt); // 8
    this.collideTraffic(timed); // 9
    let ended = false;
    if (timed) {
      // 10 (SPEC 11.1): HP 0 → crash; steps 11–17 are skipped
      const crashed = this.damage.update(this.trafficHits, this.trafficHitCount, tr.d, dt);
      this.damageAmount = this.damage.amount;
      run.hp = this.damage.hp;
      run.damageTaken += this.damage.amount;
      if (crashed) ended = this.crash(this.damage.cause, this.damage.crashSide);
    }

    let events = 0;
    if (!ended) {
      tr.update(car.x, car.z); // 11
      this.driftEndLevel = this.miniTurbo.level;
      const lv = this.miniTurbo.update(car, dt, this.wallHit.scraping, air.airborne); // 12
      this.firedLevel = lv;
      if (lv) {
        this.boost.apply(MT_SOURCES[lv - 1], car, 1, air.airborne);
        run.mtCount[lv - 1]++;
      }
      if (timed) {
        this.updateNearMiss(); // 13
        const g = this.gates.update(this.sUPrev, tr.sU, tr.d, air.clearance(tr.s)); // 15
        if (g >= 0) {
          this.boost.apply('gate', car);
          this.gateFired = g;
          run.gatesHit++;
        }
      }
      this.boost.update(dt); // 16
      if (timed) {
        this.t += dt; // 17
        run.elapsed = this.t;
        events = this.timing.update(this.sUPrev, tr.sU, this.tPrev, this.t);
      }
    }

    // 18: stats / wrong way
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

  /**
   * A fixed step after a crash / course-out (SPEC 11.6). crash: the slide (SPEC 11.1) with wall and
   * traffic push-out but no damage, contact or near-miss; courseOut: the car is frozen (the fall is
   * visual). The traffic keeps running on its time functions.
   */
  private stepWrecked(dt: number): void {
    const car = this.car;
    const tr = this.tracker;
    this.wallContact = false;
    this.wrongWayChanged = false;
    this.driftStarted = 0;
    this.driftEnded = 'none';
    this.scrapeChanged = this.scraping;
    this.scraping = false;
    if (this.run.outcome === 'crash') {
      this.wreck.step(car, dt);
      tr.update(car.x, car.z);
      collideWalls(car, tr.frame, this.track, this.tuning, this.wallHit);
      this.wallHit.scraping = false;
    }
    if (!this.trafficFrozen) this.tw += dt;
    this.traffic.step(this.tw, dt);
    if (this.run.outcome === 'crash') {
      this.pushOutOfTraffic();
      tr.update(car.x, car.z);
    }
    this.wasDrifting = false;
  }

  /** The wreck only stays out of the traffic cars (no impulse, bump or event). */
  private pushOutOfTraffic(): void {
    if (this.contactsOff) return;
    const n = this.loadBoxes();
    if (n > 0) collideCarMoving(this.car, this.tracker.frame, this.boxes, n, alwaysIgnore, this.tuning, this.boxHits);
  }

  /**
   * Nearby traffic into nearCars / boxes. In the air, cars lower than the player's clearance are left
   * out (flown over, SPEC 11.2). Returns the count.
   */
  private loadBoxes(): number {
    const tr = this.tracker;
    let n = this.traffic.nearby(tr.sU, TRAFFIC.CONTACT_RANGE, this.nearCars);
    if (n > 0 && this.air.airborne) {
      const h = this.air.clearance(tr.s);
      let k = 0;
      for (let i = 0; i < n; i++) {
        const c = this.nearCars[i];
        if (h <= (JUMP.TRAFFIC_HEIGHT[c.type] ?? c.height)) this.nearCars[k++] = c;
      }
      this.nearCars.length = n = k;
    }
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
    return n;
  }

  /** Step 9 (SPEC 4.5): player vs nearby traffic; the traffic share goes back as a bump. */
  private collideTraffic(timed: boolean): void {
    this.trafficHitCount = 0;
    if (this.contactsOff) return;
    const tr = this.tracker;
    const n = this.loadBoxes();
    if (n === 0) return;
    const boxes = this.boxes;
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
      if (k >= this.trafficHits.length) this.trafficHits.push({ carId: 0, sev: 0, x: 0, z: 0, type: 'sedan', d: 0 });
      const e = this.trafficHits[k];
      e.carId = c.id;
      e.sev = h.sev;
      e.x = h.px;
      e.z = h.pz;
      e.type = c.type;
      e.d = c.d;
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
