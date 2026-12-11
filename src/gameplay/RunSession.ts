// One attempt: timer, result flags and statistics (SPEC 5.2), wrong-way detection (SPEC 2.10).
// Pure TS, reset in place on retry.
import { RACE } from '../config/race';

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
}

export class RunSession {
  elapsed = 0;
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

  /** Copy of the statistics (gatesTotal: the course's gate count). */
  stats(gatesTotal: number): RunStats {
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
    };
  }

  reset(): void {
    this.elapsed = 0;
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
