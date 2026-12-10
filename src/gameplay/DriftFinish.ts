// Drift finish detection (SPEC 3.9). Pure TS.
// A stop counts as a "drift finish" when, within `windowSec` before it, there was one continuous drift
// that reached `minAngleDeg` and lasted at least `minDurationSec`.
import type { DriftFinishConfig } from '../config/ranks';

export interface DriftFinishResult {
  ok: boolean;
  /** Max |slip| of the qualifying drift (deg), 0 if none. */
  maxDeg: number;
  /** Speed when the qualifying drift began (m/s), 0 if none. */
  entrySpeed: number;
}

export class DriftFinishTracker {
  private t = 0;
  // current drift segment
  private active = false;
  private segStart = 0;
  private segMax = 0;
  private segEntry = 0;
  // most recent qualifying segment
  private qualLast = -Infinity;
  private qualMax = 0;
  private qualEntry = 0;

  constructor(private cfg: DriftFinishConfig) {}

  reset(): void {
    this.t = 0;
    this.active = false;
    this.segStart = this.segMax = this.segEntry = 0;
    this.qualLast = -Infinity;
    this.qualMax = this.qualEntry = 0;
  }

  /** Call once per physics step, after the car has been stepped. */
  update(dt: number, drifting: boolean, slipDeg: number, speed: number): void {
    this.t += dt;
    if (!drifting) {
      this.active = false;
      return;
    }
    if (!this.active) {
      this.active = true;
      this.segStart = this.t - dt;
      this.segMax = 0;
      this.segEntry = speed;
    }
    this.segMax = Math.max(this.segMax, Math.abs(slipDeg));
    if (this.t - this.segStart >= this.cfg.minDurationSec - 1e-9 && this.segMax >= this.cfg.minAngleDeg) {
      this.qualLast = this.t;
      this.qualMax = this.segMax;
      this.qualEntry = this.segEntry;
    }
  }

  /** Stopping now would be a drift finish (HUD "DRIFT READY!"). */
  get ready(): boolean {
    return this.t - this.qualLast <= this.cfg.windowSec + 1e-9;
  }

  result(): DriftFinishResult {
    return this.ready
      ? { ok: true, maxDeg: this.qualMax, entrySpeed: this.qualEntry }
      : { ok: false, maxDeg: 0, entrySpeed: 0 };
  }
}
