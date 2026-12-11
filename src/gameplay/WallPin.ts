// Wall near-pin (SPEC 11.5, step 14 of SPEC 1.4): running a curve's guard rail within PIN_GAP without
// touching it. idle → active (side fixed) → judged on leaving (award or nothing) → cooldown → idle.
// Touching that wall fails the pin. Rewards share the near-miss combo. Pure TS, no allocation per step.
import { NEAR_MISS, WALL_PIN, type NearMissConfig, type WallPinConfig } from '../config/boost';
import { TUNING, type Tuning } from '../config/tuning';
import type { CarState } from '../physics/CarPhysics';
import { clamp01 } from '../physics/math2d';
import type { Track } from '../physics/track/Track';
import type { Boost } from './Boost';
import type { MiniTurbo } from './MiniTurbo';
import type { NearMiss } from './NearMiss';

export interface WallPinInput {
  s: number;
  /** Lateral offset of the car centre. */
  d: number;
  /** Heading relative to the track (rad): sets the half width e_d (SPEC 2.9). */
  psiRel: number;
  /** Track curvature at s (1/m, < 0 = right-hand curve). */
  kappa: number;
  speed: number;
  /** Velocity along the track (m/s). */
  vTrack: number;
  airborne: boolean;
  drifting: boolean;
  /** Side of the wall the car touched on this step (WallHit.side), 0 if none. */
  touchedSide: -1 | 0 | 1;
}

export type WallPinPhase = 'none' | 'start' | 'award' | 'fail';

const IDLE = 0;
const ACTIVE = 1;
const COOLDOWN = 2;

export class WallPin {
  private state = IDLE;
  /** Wall side of the running pin (−1 left / +1 right). */
  side: -1 | 1 = 1;
  /** Metres run along the wall, minimum clearance and current clearance of the pin side. */
  len = 0;
  minGap = Infinity;
  gap = Infinity;
  /** Per-step result (valid after update). */
  phase: WallPinPhase = 'none';
  tier: 'near' | 'razor' = 'near';
  inOut: 'in' | 'out' = 'in';
  mult = 1;
  lenMult = 1;
  combo = 0;

  constructor(
    private readonly track: Track,
    private readonly cfg: WallPinConfig = WALL_PIN,
    private readonly nmCfg: NearMissConfig = NEAR_MISS,
    private readonly tuning: Tuning = TUNING,
  ) {}

  get active(): boolean {
    return this.state === ACTIVE;
  }

  /** Clearance to the wall on `side` (∞ where that side has no wall). */
  private gapOf(inp: WallPinInput, side: -1 | 1, ed: number): number {
    const t = this.track;
    if (!t.hasWall(inp.s, side)) return Infinity;
    return side > 0 ? t.wallRight(inp.s) - (inp.d + ed) : inp.d - ed - t.wallLeft(inp.s);
  }

  /**
   * Step 14 (SPEC 11.5) at game time t. Rewards go to boost / miniTurbo, the combo is shared with
   * nearMiss. Returns the phase of this step.
   */
  update(inp: WallPinInput, dt: number, t: number, boost: Boost, miniTurbo: MiniTurbo, nearMiss: NearMiss, car: CarState): WallPinPhase {
    const c = this.cfg;
    const p = this.tuning;
    this.phase = 'none';
    const ed = (p.CAR_LENGTH / 2) * Math.abs(Math.sin(inp.psiRel)) + (p.CAR_WIDTH / 2) * Math.abs(Math.cos(inp.psiRel));
    const gL = this.gapOf(inp, -1, ed);
    const gR = this.gapOf(inp, 1, ed);
    const g = Math.min(gL, gR);
    const curve = Math.abs(inp.kappa) >= 1 / c.PIN_MAX_RADIUS;

    if (this.state === COOLDOWN) {
      this.gap = g;
      if (g > c.PIN_REARM_GAP) this.state = IDLE;
      return this.phase;
    }
    if (this.state === IDLE) {
      this.gap = g;
      if (curve && !inp.airborne && g <= c.PIN_GAP && inp.speed >= c.PIN_MIN_SPEED && inp.touchedSide === 0) {
        this.state = ACTIVE;
        this.side = gR <= gL ? 1 : -1;
        this.len = 0;
        this.minGap = g;
        this.inOut = this.side === (inp.kappa < 0 ? 1 : -1) ? 'in' : 'out';
        this.phase = 'start';
      }
      return this.phase;
    }

    // active
    const gs = this.side > 0 ? gR : gL;
    this.gap = gs;
    if (inp.touchedSide === this.side) {
      this.state = COOLDOWN;
      this.phase = 'fail';
      return this.phase;
    }
    if (gs > c.PIN_GAP + c.PIN_HYST || !curve || inp.speed < c.PIN_MIN_SPEED || inp.airborne) {
      this.state = COOLDOWN;
      if (this.len < c.PIN_MIN_LEN) return this.phase;
      this.tier = this.minGap <= c.PIN_RAZOR_GAP ? 'razor' : 'near';
      this.lenMult = 1 + c.PIN_LEN_BONUS * clamp01((this.len - c.PIN_MIN_LEN) / c.PIN_LEN_FULL);
      const comboMult = nearMiss.comboHit(t);
      this.combo = nearMiss.combo;
      this.mult = Math.min(this.nmCfg.NEAR_MISS_COMBO_MAX_MULT, comboMult * this.lenMult);
      boost.apply(this.tier === 'razor' ? 'razor' : 'pin', car, this.mult);
      if (inp.drifting) miniTurbo.addCharge(c.PIN_DRIFT_CHARGE * this.lenMult);
      this.phase = 'award';
      return this.phase;
    }
    this.len += Math.max(0, inp.vTrack) * dt;
    if (gs < this.minGap) this.minGap = gs;
    return this.phase;
  }

  reset(): void {
    this.state = IDLE;
    this.side = 1;
    this.len = 0;
    this.minGap = this.gap = Infinity;
    this.phase = 'none';
    this.tier = 'near';
    this.inOut = 'in';
    this.mult = this.lenMult = 1;
    this.combo = 0;
  }
}
