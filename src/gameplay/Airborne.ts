// Jump take-off, flight and landing (SPEC 11.2, step 5 of SPEC 1.4). Only the height h above the base
// deck is integrated (1D); the flat physics switches to its air mode via PhysicsMods.airborne.
// Pure TS, deterministic.
import { JUMP } from '../config/jump';
import type { CarState } from '../physics/CarPhysics';
import { clamp01, DEG, wrapPi } from '../physics/math2d';
import type { JumpProfile } from '../physics/track/JumpProfile';
import type { Boost } from './Boost';

const tmpFrac = [0];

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
  /** Air time of the flight that ended on this step. */
  lastAirTime = 0;

  constructor(
    readonly profile: JumpProfile,
    private readonly cfg = JUMP,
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
    if (this.airborne) {
      this.fly(dt, s, psi, car, boost);
      return;
    }
    const i = this.profile.lipCrossed(sUPrev, sU, tmpFrac);
    if (i < 0) return;
    const vT = car.vx * Math.sin(psi) + car.vz * Math.cos(psi);
    if (vT < c.JUMP_MIN_SPEED) return; // rolls down the lip (visual only)
    const j = this.profile.jumps[i];
    this.airborne = true;
    this.jump = i;
    this.fence = j.fence;
    this.h = j.lipHeight;
    this.vy = vT * Math.sin(j.angle);
    this.airTime = 0;
    this.tookOff = true;
    // the part of the step already past the lip is flown at once
    const rest = tmpFrac[0] * dt;
    if (rest > 0) this.fly(rest, s, psi, car, boost);
  }

  private fly(dt: number, s: number, psi: number, car: CarState, boost: Boost): void {
    const c = this.cfg;
    this.vy -= c.JUMP_GRAVITY * dt;
    this.h += this.vy * dt;
    this.airTime += dt;
    const deck = this.profile.deckOffset(s);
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
    this.lastAirTime = this.airTime;
    this.airborne = false;
    this.jump = -1;
    this.fence = false;
    this.h = 0;
    this.vy = 0;
    this.landed = true;
  }

  reset(): void {
    this.airborne = false;
    this.h = this.vy = this.airTime = 0;
    this.jump = -1;
    this.fence = false;
    this.tookOff = this.landed = false;
    this.landSev = 0;
    this.clean = false;
    this.lastAirTime = 0;
  }
}
