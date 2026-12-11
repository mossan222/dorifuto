// Mini-turbo charge (SPEC 3.6). Pure TS. Charges while drifting; a release at level ≥ 1 fires it,
// a cancel throws the charge away. The caller turns the returned level into boost.apply(MT[level]).
import { MINI_TURBO, type MiniTurboConfig } from '../config/boost';
import type { CarState } from '../physics/CarPhysics';
import { clamp01, DEG, lerp } from '../physics/math2d';

export type MtLevel = 0 | 1 | 2 | 3;

export class MiniTurbo {
  charge = 0;
  level: MtLevel = 0;
  /** Level reached on this step (driftLevel event), 0 if none. */
  levelUp: MtLevel = 0;
  /** The drift was cancelled on this step (charge lost). */
  cancelled = false;

  constructor(private cfg: MiniTurboConfig = MINI_TURBO) {}

  /** Charge rate (per s) for a drift angle / speed (SPEC 3.6). */
  rate(slipDeg: number, speed: number, scraping: boolean): number {
    const c = this.cfg;
    const a = clamp01((Math.abs(slipDeg) - c.CHARGE_ANGLE_FROM) / (c.CHARGE_ANGLE_TO - c.CHARGE_ANGLE_FROM));
    const sp = lerp(0.5, 1, clamp01((speed - c.CHARGE_SPEED_FROM) / (c.CHARGE_SPEED_TO - c.CHARGE_SPEED_FROM)));
    return (c.CHARGE_RATE_BASE + c.CHARGE_RATE_ANGLE * a) * sp * (scraping ? c.CHARGE_SCRAPE_MULT : 1);
  }

  /** @returns the level fired by a release on this step (0 = nothing fired). */
  update(car: CarState, dt: number, scraping: boolean, airborne = false): MtLevel {
    this.levelUp = 0;
    this.cancelled = false;
    if (car.drifting) {
      if (airborne) return 0; // the charge pauses in the air, the level is kept (SPEC 11.2)
      const r = this.rate(car.slip / DEG, Math.hypot(car.vx, car.vz), scraping);
      this.addCharge(r * dt);
      return 0;
    }
    if (car.driftEnd === 'release') {
      const fired = this.level;
      this.clear();
      return fired;
    }
    if (car.driftEnd === 'cancel') {
      this.cancelled = this.charge > 0;
      this.clear();
    }
    return 0;
  }

  /** Add charge (e.g. a near miss while drifting, SPEC 4.6). */
  addCharge(c: number): void {
    const cfg = this.cfg;
    this.charge = Math.min(this.charge + c, cfg.LV3_THRESHOLD);
    const lv: MtLevel =
      this.charge >= cfg.LV3_THRESHOLD ? 3 : this.charge >= cfg.LV2_THRESHOLD ? 2 : this.charge >= cfg.LV1_THRESHOLD ? 1 : 0;
    if (lv > this.level) this.levelUp = lv;
    this.level = lv;
  }

  /** Fill ratio 0..1 of each gauge segment (HUD). */
  segmentFill(seg: 1 | 2 | 3): number {
    const c = this.cfg;
    const lo = seg === 1 ? 0 : seg === 2 ? c.LV1_THRESHOLD : c.LV2_THRESHOLD;
    const hi = seg === 1 ? c.LV1_THRESHOLD : seg === 2 ? c.LV2_THRESHOLD : c.LV3_THRESHOLD;
    return clamp01((this.charge - lo) / (hi - lo));
  }

  private clear(): void {
    this.charge = 0;
    this.level = 0;
  }

  reset(): void {
    this.clear();
    this.levelUp = 0;
    this.cancelled = false;
  }
}
