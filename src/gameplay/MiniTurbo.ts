// Mini-turbo charge (SPEC 3.6). Pure TS. Charges while drifting; a release at level ≥ 1 fires it,
// a cancel throws the charge away. The caller turns the returned level into boost.apply(MT[level]).
// v1.5 (SPEC_DRIFT_AND_SKINS 2): a wall hit while drifting no longer cancels — it drains the charge by
// BASE + PER_SEV·sev (≤ MAX); hits within WALL_DRAIN_COOLDOWN drain only the largest one. At 0 the drift
// goes on and charges again from 0.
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
  /** Charge drained by a wall hit on this step (0 if none). */
  drained = 0;
  /** The level dropped on this step (wall drain). */
  levelDown = false;
  /** Wall-drain cooldown left (s) and the largest drain wanted within it. */
  private drainWindow = 0;
  private drainedInWindow = 0;

  constructor(private cfg: MiniTurboConfig = MINI_TURBO) {}

  /** Charge rate (per s) for a drift angle / speed (SPEC 3.6). */
  rate(slipDeg: number, speed: number, scraping: boolean): number {
    const c = this.cfg;
    const a = clamp01((Math.abs(slipDeg) - c.CHARGE_ANGLE_FROM) / (c.CHARGE_ANGLE_TO - c.CHARGE_ANGLE_FROM));
    const sp = lerp(0.5, 1, clamp01((speed - c.CHARGE_SPEED_FROM) / (c.CHARGE_SPEED_TO - c.CHARGE_SPEED_FROM)));
    return (c.CHARGE_RATE_BASE + c.CHARGE_RATE_ANGLE * a) * sp * (scraping ? c.CHARGE_SCRAPE_MULT : 1);
  }

  /** Charge one wall hit of severity `sev` wants to drain (0 below WALL_DRAIN_MIN_SEV). */
  drainAmount(sev: number): number {
    const c = this.cfg;
    if (!(sev >= c.WALL_DRAIN_MIN_SEV)) return 0;
    return Math.min(c.WALL_DRAIN_MAX, c.WALL_DRAIN_BASE + c.WALL_DRAIN_PER_SEV * clamp01(sev));
  }

  /**
   * @param wallSev severity of this step's wall hit (WallHit.sev, 0 = none): drains the charge while drifting on the ground
   * @returns the level fired by a release on this step (0 = nothing fired).
   */
  update(car: CarState, dt: number, scraping: boolean, airborne = false, wallSev = 0): MtLevel {
    this.levelUp = 0;
    this.cancelled = false;
    this.drained = 0;
    this.levelDown = false;
    if (this.drainWindow > 0) {
      this.drainWindow -= dt;
      if (this.drainWindow <= 0) {
        this.drainWindow = 0;
        this.drainedInWindow = 0;
      }
    }
    if (car.drifting) {
      if (airborne) return 0; // the charge pauses in the air, the level is kept (SPEC 11.2)
      if (wallSev > 0) this.drain(wallSev);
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

  /**
   * A wall hit while drifting (v1.5): drain BASE + PER_SEV·sev (≤ MAX), only the part above what this
   * cooldown window already drained; the window restarts with every draining hit. Never below 0.
   */
  private drain(sev: number): void {
    const want = this.drainAmount(sev);
    if (want <= 0) return;
    const amount = Math.max(0, want - this.drainedInWindow);
    this.drainedInWindow = Math.max(this.drainedInWindow, want);
    this.drainWindow = this.cfg.WALL_DRAIN_COOLDOWN;
    if (amount <= 0 || this.charge <= 0) return;
    const before = this.level;
    this.drained = Math.min(this.charge, amount);
    this.charge = Math.max(0, this.charge - amount);
    this.level = this.levelOf(this.charge);
    this.levelDown = this.level < before;
  }

  /** Add charge (e.g. a near miss while drifting, SPEC 4.6). */
  addCharge(c: number): void {
    this.charge = Math.min(this.charge + c, this.cfg.LV3_THRESHOLD);
    const lv = this.levelOf(this.charge);
    if (lv > this.level) this.levelUp = lv;
    this.level = lv;
  }

  private levelOf(charge: number): MtLevel {
    const cfg = this.cfg;
    return charge >= cfg.LV3_THRESHOLD ? 3 : charge >= cfg.LV2_THRESHOLD ? 2 : charge >= cfg.LV1_THRESHOLD ? 1 : 0;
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
    this.drainWindow = 0;
    this.drainedInWindow = 0;
  }

  reset(): void {
    this.clear();
    this.levelUp = 0;
    this.cancelled = false;
    this.drained = 0;
    this.levelDown = false;
  }
}
