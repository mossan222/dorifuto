// One race on one course: the fixed-step pipeline of SPEC 1.4 without rendering (pure TS).
// Used by the game states and by the Node E2E / determinism tests. Per-step results (drift start / end, scrape, contacts …) are exposed
// as fields so the game can turn them into EventBus events (gameplay does not depend on core).
import { AUTOPILOT } from '../config/autopilot';
import { MT_SOURCES, NEAR_MISS } from '../config/boost';
import { GAP, JUMP } from '../config/jump';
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
import { createWallHit, collideWalls, type WallHit, type WallOptions } from '../physics/WallCollision';
import { JumpProfile } from '../physics/track/JumpProfile';
import { Track } from '../physics/track/Track';
import { TrackTracker } from '../physics/track/TrackTracker';
import { Airborne } from './Airborne';
import { laneAt, type AutopilotTrafficCar } from './Autopilot';
import { Boost } from './Boost';
import { addBosozoku, placeBosozokuAhead, planBosozoku, type BosozokuMode, type BosozokuPattern, type BosozokuPlan } from './Bosozoku';
import { BOSOZOKU } from '../config/bosozoku';
import { CourseOut, type CourseOutKind } from './CourseOut';
import { Damage, type DamageCause, type DamageContact } from './Damage';
import { DEFAULT_MODE, modeHasDamage, type GameMode } from './GameMode';
import { Gates } from './Gates';
import { MiniTurbo, type MtLevel } from './MiniTurbo';
import { NearMiss, type NearMissCar } from './NearMiss';
import { RunSession } from './RunSession';
import { Timing } from './Timing';
import { generateTraffic, TrafficSim, type TrafficCarState } from './Traffic';
import { WallPin, type WallPinInput } from './WallPin';
import { Wreck } from './Wreck';
import type { TrafficCarDef } from '../courses/CourseTypes';

const trackCache = new Map<string, Track>();
/** The crash slide is kept on the deck (hazard sections hold, no breach). */
const WRECK_WALLS: WallOptions = { sideWallsOff: false, breach: false, hazardsSolid: true };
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
  /** v1.1 bosozoku draw (SPEC 11.4): default 'off' (existing results unchanged); the game passes the URL's. */
  bosozoku?: BosozokuMode;
  /** Forced pattern (?bosozoku=snake / trio). */
  bosozokuPattern?: BosozokuPattern;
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
  /** Game mode (SPEC 12): 'timeattack' skips the damage step (no HP loss, no crash). */
  mode: GameMode = DEFAULT_MODE;
  readonly wreck = new Wreck();
  readonly jumps: JumpProfile;
  readonly air: Airborne;
  /** v1.1 (SPEC 11.3): course-out check (step 7). */
  readonly courseOut: CourseOut;
  /** v1.1 (SPEC 11.5): wall near-pin (step 14). */
  readonly wallPin: WallPin;
  /** Replaced by reseedTraffic (a new schedule); the reference is not stable across runs. */
  traffic: TrafficSim;
  /** Seed of the current traffic schedule. */
  trafficSeed: number;
  private readonly trafficOn: boolean;
  private bosoMode: BosozokuMode;
  private bosoPattern: BosozokuPattern | undefined;
  /** v1.1: the bosozoku of the current schedule (null: none this run, SPEC 11.4). */
  bosozoku: BosozokuPlan | null = null;
  /** A bosozoku came within BOSO_WARN_DIST ahead for the first time on this step. */
  bosoSpottedNow = false;
  /** The current schedule has a debug-placed gang (spawnBosozokuNow); restoreTraffic undoes it. */
  bosoDebug = false;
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
  /** The run left the course on this step (kind / side valid once run.outcome is 'courseOut'). */
  courseOutNow = false;
  courseOutKind: CourseOutKind = 'edge';
  courseOutSide: -1 | 1 = 1;
  /** Car speed (m/s) when it left the course (fall visual / stats). */
  courseOutSpeed = 0;
  /** v1.3 (SPEC 13.3 / 13.7): gap whose GAP_WARN_AT[0] point was passed on this step (jump index), −1 if none. */
  gapApproach = -1;
  /** v1.3: an untimed run fell at a gap and was put back past it on this step / how often in this run. */
  gapRespawned = false;
  gapRespawns = 0;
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
  private readonly wallOpts: WallOptions = { sideWallsOff: false, breach: false, hazardsSolid: false };
  private readonly wallPinIn: WallPinInput = { s: 0, d: 0, psiRel: 0, kappa: 0, speed: 0, vTrack: 0, airborne: false, drifting: false, touchedSide: 0 };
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
    this.bosoMode = opts.bosozoku ?? 'off';
    this.bosoPattern = opts.bosozokuPattern;
    this.trafficSeed = opts.trafficSeed ?? course.traffic.seed;
    this.jumps = new JumpProfile(course.jumps, this.track); // before the traffic: gap closed windows (SPEC 13.5)
    this.traffic = this.makeTraffic();
    this.boost = new Boost(undefined, undefined, tuning);
    this.goal = goalSU(course, this.track);
    this.timing = new Timing(course.checkpoints, this.goal);
    this.gates = new Gates(course, this.track);
    this.air = new Airborne(this.jumps);
    this.courseOut = new CourseOut(this.track);
    this.wallPin = new WallPin(this.track, undefined, undefined, tuning);
    this.reset();
  }

  /** v1.3 (SPEC 13.5): the traffic closed windows of the gap jumps. */
  closedWindows(): [number, number][] {
    return this.jumps.gaps.map((g) => [g.closeFrom, g.closeTo]);
  }

  private makeTraffic(): TrafficSim {
    let defs = this.trafficOn ? courseTraffic(this.course, this.track, this.trafficSeed) : [];
    // the bosozoku draw comes right after the schedule, from its own stream (SPEC 11.4)
    this.bosozoku = this.trafficOn ? planBosozoku(this.course, this.track, this.trafficSeed, this.bosoMode, this.bosoPattern) : null;
    if (this.bosozoku) defs = addBosozoku(defs, this.bosozoku, this.course, this.track);
    return new TrafficSim(defs, this.track, this.tuning, TRAFFIC, this.closedWindows());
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

  /**
   * Traffic schedule from a seed and a bosozoku draw mode (SPEC 4.2 / 11.4): the room race starts everyone
   * from the host's seed and setting (SPEC 16.4, the 1.3 initialization with a given seed); solo play
   * goes back to its own setting. Call before reset(); a no-op when nothing changes.
   */
  setTrafficPlan(seed: number, bosozoku: BosozokuMode, pattern?: BosozokuPattern): void {
    if (seed === this.trafficSeed && bosozoku === this.bosoMode && pattern === this.bosoPattern && !this.bosoDebug) return;
    this.trafficSeed = seed;
    this.bosoMode = bosozoku;
    this.bosoPattern = pattern;
    this.bosoDebug = false;
    this.traffic = this.makeTraffic();
  }

  /** Bosozoku draw mode of the current schedule. */
  get bosozokuMode(): BosozokuMode {
    return this.bosoMode;
  }

  /**
   * A room race that starts late (course still loading, tab hidden, SPEC 16.4): the clock (and with it the
   * traffic, a function of game time) jumps to t while the car stays on the grid — the lost time is the
   * player's. Call right after reset(), before the first timed step.
   */
  startClockAt(t: number): void {
    if (!(t > 0)) return;
    this.t = this.tPrev = t;
    this.tw = this.twPrev = t;
    this.run.elapsed = t;
    this.traffic.step(t, 0);
  }

  /**
   * Debug (SPEC 9.6 暴走族を今すぐ出す): rebuild the schedule (same seed) with the gang forced on — the
   * URL pattern or the drawn one — its lead car `ahead` m in front of the player now; band traffic is
   * cleared and the walls re-checked as usual (addBosozoku). The run goes on (clock, stats kept); the
   * warning can fire again. Returns the plan (null without traffic). Rebind the traffic view afterwards.
   */
  spawnBosozokuNow(ahead: number = BOSOZOKU.DEBUG_AHEAD): BosozokuPlan | null {
    if (!this.trafficOn) return null;
    const base = planBosozoku(this.course, this.track, this.trafficSeed, 'on', this.bosoPattern);
    if (!base) return null;
    const plan = placeBosozokuAhead(base, this.track, this.tracker.sU, this.tw, ahead);
    const defs = addBosozoku(courseTraffic(this.course, this.track, this.trafficSeed), plan, this.course, this.track);
    this.bosozoku = plan;
    this.bosoDebug = true;
    this.traffic = new TrafficSim(defs, this.track, this.tuning, TRAFFIC, this.closedWindows());
    this.traffic.step(this.tw, 0);
    this.nearMiss.reset(this.traffic.count);
    this.run.bosozokuMet = true;
    this.run.bosozokuSpotted = false;
    return plan;
  }

  /** Back to the drawn schedule after a debug gang (call before reset(); no-op otherwise). */
  restoreTraffic(): void {
    if (!this.bosoDebug) return;
    this.bosoDebug = false;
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
    this.courseOut.reset();
    this.wallPin.reset();
    this.courseOutNow = false;
    this.courseOutKind = 'edge';
    this.courseOutSide = 1;
    this.courseOutSpeed = 0;
    this.gapApproach = -1;
    this.gapRespawned = false;
    this.gapRespawns = 0;
    this.damageAmount = 0;
    this.bosoSpottedNow = false;
    this.run.bosozokuMet = this.bosozoku !== null;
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
   * End the run with a course-out now (SPEC 11.3): the clock stops at the current t, the drift is
   * cancelled, the boost emptied; the car is frozen from the next step on (the fall is visual).
   */
  leaveCourse(kind: CourseOutKind, side: -1 | 1): boolean {
    if (!this.run.wreck('courseOut', this.t)) return false;
    const car = this.car;
    this.courseOutSpeed = carSpeed(car);
    endDrift(car, 'cancel');
    this.miniTurbo.reset();
    this.boost.remaining = 0;
    this.courseOutKind = kind;
    this.courseOutSide = side;
    this.courseOutNow = true;
    return true;
  }

  /**
   * Untimed runs (title demo, FINISH / RESULT run-out) that fall at gap i are put back quietly (SPEC
   * 13.3): GAP_RESPAWN_AFTER past the far edge, on the current lane's centre, at GAP_RESPAWN_SPEED along
   * the track. The unwrapped progress keeps counting (lap courses).
   */
  respawnAfterGap(i: number): void {
    const t = this.track;
    const tr = this.tracker;
    const j = this.jumps.jumps[i];
    if (!j) return;
    const target = j.s + j.gap + GAP.GAP_RESPAWN_AFTER;
    const s0 = t.closed ? t.wrapS(target) : Math.min(target, t.length);
    const sU = t.closed ? tr.sU + t.deltaS(s0, tr.s) : s0;
    const d0 = t.laneCenter(laneAt(t, tr.d));
    const p = t.toWorld(s0, d0, { x: 0, y: 0, z: 0 });
    const f = t.sampleAt(s0, tr.frame);
    endDrift(this.car, 'cancel');
    resetCarState(this.car, p.x, p.z, f.psi, GAP.GAP_RESPAWN_SPEED);
    this.miniTurbo.reset();
    this.air.reset();
    tr.reset(s0, d0);
    tr.update(p.x, p.z);
    tr.sU = sU;
    this.gapRespawned = true;
    this.gapRespawns++;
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
    this.wallPin.phase = 'none';
    this.trafficHitCount = 0;
    this.damageAmount = 0;
    this.crashedNow = false;
    this.courseOutNow = false;
    this.gapApproach = -1;
    this.gapRespawned = false;
    this.bosoSpottedNow = false;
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
      if (air.gapPhase === 'clear' || air.gapPhase === 'catch') run.gapClears++;
      run.maxJumpDist = Math.max(run.maxJumpDist, air.lastJumpDist);
    }
    this.gapApproach = this.jumps.gaps.length ? this.jumps.gapWarnCrossed(this.sUPrev, tr.sU, GAP.GAP_WARN_AT[0]) : -1;
    // 6 (SPEC 2.9 v1.1): over the parapets of a no-fence jump the side walls do not hold, hazard sections
    // have no wall on their side, a very hard ground hit breaks through. Untimed runs (demo / FINISH) and
    // "course-out off" keep every wall solid. v1.3: over an open gap there is no wall at all (SPEC 13.3).
    const live = timed && !this.courseOut.disabled;
    const overWall = live && air.airborne && !air.fence && air.clearance(tr.s) > JUMP.PARAPET_CLEAR;
    const wo = this.wallOpts;
    wo.sideWallsOff = overWall || air.overGap;
    wo.breach = live && !air.airborne;
    wo.hazardsSolid = !live;
    collideWalls(car, tr.frame, this.track, this.tuning, this.wallHit, wo);
    // 7 (SPEC 11.3): course-out → WRECKED, steps 9–17 skipped
    let ended = false;
    const co = this.courseOut;
    if (co.checkGap({ s: tr.frame.s, d: tr.frame.d, overGap: air.overGap, gapFell: air.gapFell })) {
      // v1.3 (SPEC 13.3): fell at a gap — a course-out when timed, otherwise (and with "course-out off")
      // put back past the gap
      if (live) ended = this.leaveCourse('gap', co.side);
      else this.respawnAfterGap(air.jump >= 0 ? air.jump : this.jumps.gapAt(tr.s));
    } else if (live) {
      if (co.check({ s: tr.frame.s, d: tr.frame.d, airborne: air.airborne, overWall }, this.wallHit)) {
        ended = this.leaveCourse(co.kind, co.side);
      }
    }
    if (!this.trafficFrozen) this.tw += dt;
    this.traffic.step(this.tw, dt); // 8
    if (!ended) this.collideTraffic(timed); // 9
    else this.trafficHitCount = 0;
    if (timed && !ended && modeHasDamage(this.mode)) {
      // 10 (SPEC 11.1, survival only — SPEC 12): HP 0 → crash; steps 11–17 are skipped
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
      // 12 (v1.5): a wall hit of step 6 drains the charge instead of cancelling the drift
      const lv = this.miniTurbo.update(car, dt, this.wallHit.scraping, air.airborne, this.wallHit.sev);
      this.firedLevel = lv;
      if (lv) {
        this.boost.apply(MT_SOURCES[lv - 1], car, 1, air.airborne);
        run.mtCount[lv - 1]++;
      }
      if (timed) {
        this.spotBosozoku();
        this.updateNearMiss(); // 13
        this.updateWallPin(dt); // 14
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
    // the air step (5) does not run any more: its per-step events must not repeat
    const air = this.air;
    air.tookOff = air.landed = air.caught = false;
    air.gapPhase = 'none';
    this.wrongWayChanged = false;
    this.driftStarted = 0;
    this.driftEnded = 'none';
    this.scrapeChanged = this.scraping;
    this.scraping = false;
    if (this.run.outcome === 'crash') {
      this.wreck.step(car, dt);
      tr.update(car.x, car.z);
      collideWalls(car, tr.frame, this.track, this.tuning, this.wallHit, WRECK_WALLS);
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
      if (i >= list.length) list.push({ index: 0, id: 0, ds: 0, dd: 0, length: 0, width: 0, vLong: 0, boso: false });
      const e = list[i];
      e.index = c.index;
      e.id = c.id;
      e.ds = this.traffic.deltaS(c, tr.sU);
      e.dd = c.d - tr.d;
      e.length = c.length;
      e.width = c.width;
      e.vLong = c.vLong;
      e.boso = c.type === 'bosozoku';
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
      const e = this.nearMiss.events[i];
      run.nearMissCount++;
      if (e.tier === 'boso') run.bosozokuNearMiss++;
      run.maxCombo = Math.max(run.maxCombo, e.combo);
    }
  }

  /** ⚠ BOSOZOKU! (SPEC 11.4): the first time a gang car is within BOSO_WARN_DIST ahead in this run. */
  private spotBosozoku(): void {
    if (!this.bosozoku || this.run.bosozokuSpotted) return;
    const sU = this.tracker.sU;
    for (const c of this.traffic.cars) {
      if (c.type !== 'bosozoku' || !c.active) continue;
      const ds = this.traffic.deltaS(c, sU);
      if (ds > 0 && ds <= BOSOZOKU.BOSO_WARN_DIST) {
        this.run.bosozokuSpotted = true;
        this.bosoSpottedNow = true;
        return;
      }
    }
  }

  /** Step 14 (SPEC 11.5): wall near-pin → boost / MT charge, combo shared with the near misses. */
  private updateWallPin(dt: number): void {
    const tr = this.tracker;
    const car = this.car;
    const f = tr.frame;
    const psi = f.psi;
    const w = this.wallPinIn;
    w.s = tr.s;
    w.d = tr.d;
    w.psiRel = car.heading - psi;
    w.kappa = f.kappa;
    w.speed = carSpeed(car);
    w.vTrack = car.vx * Math.sin(psi) + car.vz * Math.cos(psi);
    w.airborne = this.air.airborne;
    w.drifting = car.drifting;
    w.touchedSide = this.wallHit.side;
    const ph = this.wallPin.update(w, dt, this.tw, this.boost, this.miniTurbo, this.nearMiss, car);
    if (ph === 'award') {
      this.run.wallPins++;
      if (this.wallPin.tier === 'razor') this.run.razorPins++;
      this.run.maxCombo = Math.max(this.run.maxCombo, this.wallPin.combo);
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
    const put = (s: number, lane: number, v: number, boso: boolean) => {
      if (k >= out.length) out.push({ sU: 0, lane: 0, v: 0, boso: false });
      const e = out[k++];
      e.sU = s;
      e.lane = lane;
      e.v = v;
      e.boso = boso;
    };
    for (let i = 0; i < n; i++) {
      const c = this.nmCands[i];
      if (c.type === 'bosozoku') continue;
      const s = sU + this.traffic.deltaS(c, sU);
      put(s, c.lane, c.vLong, false);
      const ch = this.traffic.defs[c.index].change;
      if (c.signal !== 0 && ch) put(s, c.lane === ch.toLane ? this.traffic.defs[c.index].lane : ch.toLane, c.vLong, false);
    }
    // v1.1 (SPEC 5.8 / 11.4): a bosozoku occupies both band lanes while Δs ∈ [−AP_SIDE_CLEAR, AP_AVOID_DIST + AP_BOSO_EXTRA]
    if (this.bosozoku) {
      const ap = AUTOPILOT;
      for (const c of this.traffic.cars) {
        if (c.type !== 'bosozoku' || !c.active) continue;
        const ds = this.traffic.deltaS(c, sU);
        if (ds < -ap.AP_SIDE_CLEAR || ds > ap.AP_AVOID_DIST + ap.AP_BOSO_EXTRA) continue;
        const band = this.traffic.defs[c.index].lane;
        put(sU + ds, band, c.vLong, true);
        put(sU + ds, band + 1, c.vLong, true);
      }
    }
    out.length = k;
    return out;
  }
}
