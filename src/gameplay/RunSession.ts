// One attempt: timer, result flags and statistics (SPEC 5.2), wrong-way detection (SPEC 2.10), how the
// run ended (v1.1: crash / courseOut, SPEC 11.6). Pure TS, reset in place on retry.
import { DAMAGE } from '../config/damage';
import { RACE } from '../config/race';

/** How the run ends (SPEC 5.2 v1.1). 'running' until the goal / DNF / a wreck. */
export type RunOutcome = 'running' | 'goal' | 'dnf' | 'crash' | 'courseOut';

/** Statistics of one run for the result screen (SPEC 9.4), a copy that survives the next retry. */
export interface RunStats {
  /** m/s */
  maxSpeed: number;
  driftCount: number;
  /** s */
  driftTime: number;
  /** Mini turbos fired per level (Lv1, Lv2, Lv3). */
  mtCount: [number, number, number];
  nearMissCount: number;
  maxCombo: number;
  gatesHit: number;
  gatesTotal: number;
  contactsTraffic: number;
  contactsWall: number;
  /** v1.1 statistics (SPEC 9.4 third line); absent on records made before v1.1. */
  thrill?: ThrillStats;
}

/** v1.1 run statistics (SPEC 5.2 / 9.4): jumps, wall near-pins, the bosozoku, the HP left. */
export interface ThrillStats {
  jumps: number;
  cleanLandings: number;
  /** s */
  maxAirTime: number;
  wallPins: number;
  razorPins: number;
  bosozokuMet: boolean;
  bosozokuNearMiss: number;
  /** v1.3 (SPEC 13.3): gaps cleared (clear + edge catch) and the longest lip → landing distance (m); absent on older records. */
  gapClears?: number;
  maxJumpDist?: number;
  /** HP left (null: TIME ATTACK, no HP). */
  hp: number | null;
}

export class RunSession {
  elapsed = 0;
  outcome: RunOutcome = 'running';
  /** Clock value when a crash / course-out ended the run (s, the step's dt not added). */
  endTime = 0;
  hp = DAMAGE.HP_MAX;
  damageTaken = 0;
  jumps = 0;
  cleanLandings = 0;
  /** s */
  maxAirTime = 0;
  /** v1.3: gaps cleared (clear + catch) and the longest jump (lip → landing, m). */
  gapClears = 0;
  maxJumpDist = 0;
  /** Wall near-pin awards (SPEC 11.5) and how many of them were RAZOR PIN. */
  wallPins = 0;
  razorPins = 0;
  /** v1.1 bosozoku (SPEC 11.4): present in this run / warned / near misses on them. */
  bosozokuMet = false;
  bosozokuSpotted = false;
  bosozokuNearMiss = 0;
  finished = false;
  dnf = false;
  /** Final time (s) once finished (DNF: the time limit). */
  finishTime = 0;
  maxSpeed = 0;
  driftCount = 0;
  driftTime = 0;
  /** Mini turbos fired per level (index 0 = Lv1). */
  readonly mtCount: [number, number, number] = [0, 0, 0];
  nearMissCount = 0;
  maxCombo = 0;
  gatesHit = 0;
  contactsTraffic = 0;
  contactsWall = 0;
  wrongWay = false;
  wrongWayTime = 0;
  private wrongTimer = 0;

  /** The run was ended by a crash or a course-out (WRECKED). */
  get wrecked(): boolean {
    return this.outcome === 'crash' || this.outcome === 'courseOut';
  }

  /** End the run by a crash / course-out at clock value t (no-op once the run has an outcome). */
  wreck(outcome: 'crash' | 'courseOut', t: number): boolean {
    if (this.outcome !== 'running') return false;
    this.outcome = outcome;
    this.endTime = t;
    this.elapsed = t;
    return true;
  }

  /** @returns true when the WRONG WAY state changed on this step. */
  updateWrongWay(vTrack: number, dt: number): boolean {
    if (!this.wrongWay) {
      this.wrongTimer = vTrack < -RACE.WRONG_WAY_SPEED ? this.wrongTimer + dt : 0;
      if (this.wrongTimer >= RACE.WRONG_WAY_TIME - 1e-9) {
        this.wrongWay = true;
        this.wrongTimer = 0;
        return true;
      }
      return false;
    }
    this.wrongWayTime += dt;
    if (vTrack > RACE.WRONG_WAY_SPEED) {
      this.wrongWay = false;
      return true;
    }
    return false;
  }

  /** Copy of the statistics (gatesTotal: the course's gate count; withHp: false in TIME ATTACK). */
  stats(gatesTotal: number, withHp = true): RunStats {
    return {
      maxSpeed: this.maxSpeed,
      driftCount: this.driftCount,
      driftTime: this.driftTime,
      mtCount: [this.mtCount[0], this.mtCount[1], this.mtCount[2]],
      nearMissCount: this.nearMissCount,
      maxCombo: this.maxCombo,
      gatesHit: this.gatesHit,
      gatesTotal,
      contactsTraffic: this.contactsTraffic,
      contactsWall: this.contactsWall,
      thrill: {
        jumps: this.jumps,
        cleanLandings: this.cleanLandings,
        maxAirTime: this.maxAirTime,
        // absent when 0 (no gap / no jump this run): reads like a pre-v1.3 record
        gapClears: this.gapClears || undefined,
        maxJumpDist: this.maxJumpDist || undefined,
        wallPins: this.wallPins,
        razorPins: this.razorPins,
        bosozokuMet: this.bosozokuMet,
        bosozokuNearMiss: this.bosozokuNearMiss,
        hp: withHp ? this.hp : null,
      },
    };
  }

  reset(): void {
    this.elapsed = 0;
    this.outcome = 'running';
    this.endTime = 0;
    this.hp = DAMAGE.HP_MAX;
    this.damageTaken = 0;
    this.jumps = 0;
    this.cleanLandings = 0;
    this.maxAirTime = 0;
    this.gapClears = 0;
    this.maxJumpDist = 0;
    this.wallPins = 0;
    this.razorPins = 0;
    this.bosozokuMet = false;
    this.bosozokuSpotted = false;
    this.bosozokuNearMiss = 0;
    this.finished = false;
    this.dnf = false;
    this.finishTime = 0;
    this.maxSpeed = 0;
    this.driftCount = 0;
    this.driftTime = 0;
    this.mtCount[0] = this.mtCount[1] = this.mtCount[2] = 0;
    this.nearMissCount = 0;
    this.maxCombo = 0;
    this.gatesHit = 0;
    this.contactsTraffic = 0;
    this.contactsWall = 0;
    this.wrongWay = false;
    this.wrongWayTime = 0;
    this.wrongTimer = 0;
  }
}
