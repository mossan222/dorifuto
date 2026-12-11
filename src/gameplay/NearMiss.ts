// Near-miss detection (SPEC 4.4). Pure TS, no allocation per step. Each traffic car runs a small
// state machine: ahead → overlap (track the minimum lateral gap) → judged when it falls behind.
// Being overtaken back, touching the car or passing too slowly gives nothing. Rewards go straight to
// Boost (nearMiss) and, while drifting, to the mini-turbo charge.
import { BOSOZOKU } from '../config/bosozoku';
import { NEAR_MISS, type NearMissConfig } from '../config/boost';
import { TUNING, type Tuning } from '../config/tuning';
import type { CarState } from '../physics/CarPhysics';
import type { Boost } from './Boost';
import type { MiniTurbo } from './MiniTurbo';

/** A candidate car relative to the player (|ds| < NEAR_MISS_RANGE). */
export interface NearMissCar {
  /** Traffic index (state slot). */
  index: number;
  id: number;
  /** s_j − sU_player (closed courses: folded). */
  ds: number;
  /** d_j − d_player. */
  dd: number;
  length: number;
  width: number;
  /** Car speed along the track (m/s). */
  vLong: number;
  /** v1.1: a bosozoku (own gap BOSO_NEAR_GAP and the 'boso' reward, SPEC 11.4). */
  boso?: boolean;
}

export interface NearMissPlayer {
  /** Speed (m/s). */
  speed: number;
  /** Velocity along the track (m/s). */
  vTrack: number;
  /** Heading relative to the track (rad): sets the half width e_d (SPEC 2.9). */
  psiRel: number;
  drifting: boolean;
}

export interface NearMissEvent {
  tier: 'near' | 'close' | 'boso';
  combo: number;
  mult: number;
  side: -1 | 1;
  carId: number;
}

const UNKNOWN = 0;
const AHEAD = 1;
const OVERLAP = 2;
const DONE = 3;

export class NearMiss {
  private state = new Uint8Array(0);
  private minGap = new Float64Array(0);
  private touched = new Uint8Array(0);
  private side = new Int8Array(0);
  combo = 0;
  private lastT = -Infinity;
  /** Events of the last update (valid up to eventCount). */
  readonly events: NearMissEvent[] = [];
  eventCount = 0;

  constructor(
    count = 0,
    private cfg: NearMissConfig = NEAR_MISS,
    private tuning: Tuning = TUNING,
    private boso = BOSOZOKU,
  ) {
    this.reset(count);
  }

  /** Forget every car (retry / new traffic schedule with `count` cars). */
  reset(count = this.state.length): void {
    if (count !== this.state.length) {
      this.state = new Uint8Array(count);
      this.minGap = new Float64Array(count);
      this.touched = new Uint8Array(count);
      this.side = new Int8Array(count);
    } else {
      this.state.fill(UNKNOWN);
      this.touched.fill(0);
    }
    this.combo = 0;
    this.lastT = -Infinity;
    this.eventCount = 0;
  }

  /**
   * One more reward in the shared combo at time t (near misses and wall near-pins, SPEC 11.5): the combo
   * grows within NEAR_MISS_COMBO_WINDOW of the last one. Returns the combo multiplier.
   */
  comboHit(t: number): number {
    const c = this.cfg;
    this.combo = t - this.lastT <= c.NEAR_MISS_COMBO_WINDOW ? this.combo + 1 : 1;
    this.lastT = t;
    return Math.min(c.NEAR_MISS_COMBO_MAX_MULT, 1 + c.NEAR_MISS_COMBO_STEP * (this.combo - 1));
  }

  /** The player touched car `index` on this step (any contact, penalised or not). */
  markTouched(index: number): void {
    if (index < this.touched.length) this.touched[index] = 1;
  }

  /** Player half extent across the track for a relative heading (SPEC 2.9 e_d). */
  halfWidth(psiRel: number): number {
    const p = this.tuning;
    return (p.CAR_LENGTH / 2) * Math.abs(Math.sin(psiRel)) + (p.CAR_WIDTH / 2) * Math.abs(Math.cos(psiRel));
  }

  /**
   * Advance the state of the candidate cars at game time t. Judged near misses reward the boost
   * (and the mini-turbo charge while drifting). Returns the number of events.
   */
  update(
    p: NearMissPlayer,
    cars: readonly NearMissCar[],
    count: number,
    t: number,
    boost: Boost,
    miniTurbo: MiniTurbo,
    car: CarState,
  ): number {
    const c = this.cfg;
    this.eventCount = 0;
    const ed = this.halfWidth(p.psiRel);
    for (let k = 0; k < count; k++) {
      const j = cars[k];
      const i = j.index;
      if (i >= this.state.length) continue;
      const zone = (this.tuning.CAR_LENGTH + j.length) / 2 + c.NEAR_MISS_LONG_MARGIN;
      const st = this.state[i];
      if (st === UNKNOWN || st === DONE) {
        // first sight: only a car ahead of the zone can be passed; behind / alongside waits
        if (j.ds > zone + (st === DONE ? c.NEAR_MISS_REARM : 0)) {
          this.state[i] = AHEAD;
          this.touched[i] = 0;
        } else if (st === UNKNOWN) this.state[i] = DONE;
        continue;
      }
      if (st === AHEAD) {
        if (j.ds > zone) continue;
        this.state[i] = OVERLAP;
        this.minGap[i] = Infinity;
      }
      // overlap
      if (j.ds > zone) {
        this.state[i] = AHEAD; // overtaken back: no judgement
        this.touched[i] = 0;
        continue;
      }
      const gap = Math.abs(j.dd) - ed - j.width / 2;
      if (gap < this.minGap[i]) {
        this.minGap[i] = gap;
        this.side[i] = j.dd < 0 ? -1 : 1;
      }
      if (j.ds >= -zone) continue;
      this.state[i] = DONE;
      const g = this.minGap[i];
      if (
        this.touched[i] ||
        g > (j.boso ? this.boso.BOSO_NEAR_GAP : c.NEAR_MISS_GAP) ||
        p.speed < c.NEAR_MISS_MIN_SPEED ||
        p.vTrack - j.vLong < c.NEAR_MISS_MIN_REL
      ) {
        continue;
      }
      const tier = j.boso ? 'boso' : g <= c.NEAR_MISS_CLOSE_GAP ? 'close' : 'near';
      const mult = this.comboHit(t);
      if (tier === 'boso') {
        // SPEC 11.4: its own big boost (combo multiplier included) and charge
        boost.apply('boso', car, mult);
        if (p.drifting) miniTurbo.addCharge(this.boso.BOSO_DRIFT_CHARGE);
      } else {
        boost.nearMiss(tier, mult, car);
        if (p.drifting) miniTurbo.addCharge(c.NEAR_MISS_DRIFT_CHARGE);
      }
      if (this.eventCount >= this.events.length) {
        this.events.push({ tier: 'near', combo: 0, mult: 1, side: 1, carId: 0 });
      }
      const e = this.events[this.eventCount++];
      e.tier = tier;
      e.combo = this.combo;
      e.mult = mult;
      e.side = this.side[i] as -1 | 1;
      e.carId = j.id;
    }
    return this.eventCount;
  }
}
