// Jump take-off, flight and landing (SPEC 11.2, step 5 of SPEC 1.4). Only the height h above the base
// deck is integrated (1D); the flat physics switches to its air mode via PhysicsMods.airborne.
// v1.3 (SPEC 13.3): gap jumps — a gap lip always launches (slow cars fall), nothing lands over the open
// gap, the far deck edge is swept (clear / edge catch), and falling below it is reported (gapFell).
// Pure TS, deterministic.
import { GAP, JUMP } from '../config/jump';
import type { CarState } from '../physics/CarPhysics';
import { clamp01, DEG, wrapPi } from '../physics/math2d';
import type { JumpProfile } from '../physics/track/JumpProfile';
import type { Boost } from './Boost';

const tmpFrac = [0];

/** Gap event of the last step (SPEC 1.5 `gap`; 'approach' is RaceSim's). */
export type GapStepPhase = 'none' | 'takeoff' | 'clear' | 'catch';

export class Airborne {
  airborne = false;
  /** Height above the base deck (m; the ramp lip is lipHeight, a dropped deck is negative). */
  h = 0;
  /** Vertical speed (m/s, up +). */
  vy = 0;
  /** s since the take-off. */
  airTime = 0;
  /** Jump in flight (index into the profile), −1 on the ground. */
  jump = -1;
  /** The jump in flight keeps its parapets (fence: true). */
  fence = false;
  /** Per-step results (valid after update). */
  tookOff = false;
  landed = false;
  landSev = 0;
  clean = false;
  /** v1.3: the landing of this step was an edge catch (SPEC 13.3). */
  caught = false;
  /** Air time of the flight that ended on this step. */
  lastAirTime = 0;
  /** Lip → landing distance of the flight that ended on this step (0 when it did not start at a lip). */
  lastJumpDist = 0;
  /** v1.3: in the air over an open gap (no road, no parapets) after this step. */
  overGap = false;
  /** v1.3: over the gap and below the far deck by more than GAP_EDGE_CATCH → course-out 'gap'. */
  gapFell = false;
  /** v1.3: gap event of this step, its jump index and (clear) the landing margin past gapEnd (m). */
  gapPhase: GapStepPhase = 'none';
  gapIndex = -1;
  gapMargin = 0;
  /** Unwrapped progress of the lip of the current flight (NaN: rolled into a gap without a take-off). */
  private lipU = NaN;
  /** Unwrapped progress where the far edge was passed (NaN: not yet). */
  private edgeU = NaN;

  constructor(
    readonly profile: JumpProfile,
    private readonly cfg = JUMP,
    private readonly gcfg = GAP,
  ) {}

  /** Height above the local deck (ramp / dropped deck aware), for the wall / traffic / gate checks. */
  clearance(s: number): number {
    return this.airborne ? this.h - this.profile.deckOffset(s) : 0;
  }

  /**
   * Step 5 (SPEC 1.4). sUPrev → sU is this step's progress, s / psi the car's track position and
   * direction after it. Fires the clean-landing boost.
   */
  update(sUPrev: number, sU: number, s: number, psi: number, car: CarState, dt: number, boost: Boost): void {
    const c = this.cfg;
    this.tookOff = false;
    this.landed = false;
    this.caught = false;
    this.gapFell = false;
    this.overGap = false;
    this.gapPhase = 'none';
    this.gapIndex = -1;
    if (this.airborne) {
      this.fly(dt, sUPrev, sU, s, psi, car, boost);
      return;
    }
    const i = this.profile.lipCrossed(sUPrev, sU, tmpFrac);
    if (i < 0) {
      // on the ground into an open gap (backed off the far deck, a teleport …): it falls (SPEC 13.3)
      const g = this.profile.gapAt(s);
      if (g >= 0) {
        this.launch(g, sU < sUPrev ? -this.profile.jumps[g].drop : 0, 0);
        this.lipU = NaN;
        this.fly(0, sUPrev, sU, s, psi, car, boost);
      }
      return;
    }
    const vT = car.vx * Math.sin(psi) + car.vz * Math.cos(psi);
    const j = this.profile.jumps[i];
    const gap = j.kind === 'gap';
    if (vT < c.JUMP_MIN_SPEED && !gap) return; // rolls down the lip (visual only)
    // a gap lip always launches: too slow means falling into the gap
    this.launch(i, j.lipHeight, vT >= c.JUMP_MIN_SPEED ? vT * Math.sin(j.angle) : 0);
    this.tookOff = true;
    this.lipU = sU - tmpFrac[0] * (sU - sUPrev);
    if (gap) {
      this.gapPhase = 'takeoff';
      this.gapIndex = i;
    }
    // the part of the step already past the lip is flown at once
    const rest = tmpFrac[0] * dt;
    this.fly(rest, sUPrev, sU, s, psi, car, boost);
  }

  private launch(i: number, h: number, vy: number): void {
    const j = this.profile.jumps[i];
    this.airborne = true;
    this.jump = i;
    this.fence = j.fence;
    this.h = h;
    this.vy = vy;
    this.airTime = 0;
    this.edgeU = NaN;
  }

  private fly(dt: number, sUPrev: number, sU: number, s: number, psi: number, car: CarState, boost: Boost): void {
    const c = this.cfg;
    const hPrev = this.h;
    this.vy -= c.JUMP_GRAVITY * dt;
    this.h += this.vy * dt;
    this.airTime += dt;
    const p = this.profile;
    // the far deck edge of the gap in flight (SPEC 13.3), swept with h interpolated to the crossing
    const cur = this.jump >= 0 ? p.jumps[this.jump] : null;
    if (cur && cur.kind === 'gap' && this.edgeU !== this.edgeU && p.gapEndCrossed(sUPrev, sU, tmpFrac) === this.jump) {
      this.edgeU = sU - tmpFrac[0] * (sU - sUPrev);
      const m = this.h - (this.h - hPrev) * tmpFrac[0] + cur.drop; // height above the landing deck at the edge
      if (m < 0) {
        if (m >= -this.gcfg.GAP_EDGE_CATCH) {
          this.catchEdge(sU, car);
          return;
        }
        this.gapFell = true; // hit the edge face from below: it falls
        this.overGap = true;
        return;
      }
    }
    const g = p.gapAt(s);
    if (g >= 0) {
      // over the open gap: no landing; below the far deck by more than the catch height → falls
      this.overGap = true;
      if (this.h < -p.jumps[g].drop - this.gcfg.GAP_EDGE_CATCH) this.gapFell = true;
      return;
    }
    const deck = p.deckOffset(s);
    if (this.h > deck) return;

    // landing
    this.landSev = clamp01(-this.vy / c.LAND_FULL_VY);
    const dir = Math.atan2(car.vx, car.vz);
    const beta = Math.abs(wrapPi(dir - car.heading));
    const tau = Math.abs(wrapPi(dir - psi));
    const slip = c.LAND_CLEAN_SLIP * DEG;
    this.clean = !car.drifting && beta <= slip && tau <= c.LAND_CLEAN_TRACK * DEG;
    if (this.clean) {
      boost.apply('land', car);
    } else if (!car.drifting) {
      const k = 1 - c.LAND_ROUGH_LOSS * clamp01((beta - slip) / (c.LAND_ROUGH_RANGE * DEG));
      car.vx *= k;
      car.vz *= k;
      car.gripBlend = 0; // the grip recovery lines the speed up with the nose
    }
    if (cur && cur.kind === 'gap' && this.edgeU === this.edgeU) {
      this.gapPhase = 'clear';
      this.gapIndex = this.jump;
      this.gapMargin = sU - this.edgeU;
    }
    this.touchDown(sU);
  }

  /** Edge catch (SPEC 13.3): lands on the far edge at once, never clean, loses speed. */
  private catchEdge(sU: number, car: CarState): void {
    this.landSev = clamp01(-this.vy / this.cfg.LAND_FULL_VY);
    this.clean = false;
    this.caught = true;
    const k = 1 - this.gcfg.GAP_CATCH_LOSS;
    car.vx *= k;
    car.vz *= k;
    car.gripBlend = 0;
    this.gapPhase = 'catch';
    this.gapIndex = this.jump;
    this.gapMargin = 0;
    this.touchDown(sU);
  }

  private touchDown(sU: number): void {
    this.lastAirTime = this.airTime;
    this.lastJumpDist = this.lipU === this.lipU ? sU - this.lipU : 0;
    this.airborne = false;
    this.jump = -1;
    this.fence = false;
    this.h = 0;
    this.vy = 0;
    this.landed = true;
    this.lipU = this.edgeU = NaN;
  }

  reset(): void {
    this.airborne = false;
    this.h = this.vy = this.airTime = 0;
    this.jump = -1;
    this.fence = false;
    this.tookOff = this.landed = this.caught = false;
    this.landSev = 0;
    this.clean = false;
    this.lastAirTime = 0;
    this.lastJumpDist = 0;
    this.overGap = this.gapFell = false;
    this.gapPhase = 'none';
    this.gapIndex = -1;
    this.gapMargin = 0;
    this.lipU = this.edgeU = NaN;
  }
}
