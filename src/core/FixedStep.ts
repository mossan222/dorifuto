// Fixed-timestep accumulator of the main loop (SPEC 1.1). Pure TS (no DOM) so the frame-rate
// independence can be tested: any frame rate ≥ 1 / MAX_FRAME_DT runs the same number of FIXED_DT
// steps per second of frame time; only the share of steps per frame differs.
import { FIXED_DT, MAX_SUBSTEPS } from '../config/tuning';

export class FixedStep {
  /** Frame time not yet stepped (s). */
  acc = 0;
  /** Steps run in the current frame. */
  steps = 0;

  constructor(
    readonly dt: number = FIXED_DT,
    readonly maxSteps: number = MAX_SUBSTEPS,
  ) {}

  /** Start a frame: add its (time-scaled) duration. */
  begin(simDt: number): void {
    this.acc += simDt;
    this.steps = 0;
  }

  /**
   * true = run one more step now (its time is already taken from the accumulator, so a reset()
   * during that step leaves nothing behind). After maxSteps the backlog is dropped to one step.
   */
  next(): boolean {
    if (this.acc >= this.dt && this.steps < this.maxSteps) {
      this.acc -= this.dt;
      this.steps++;
      return true;
    }
    if (this.steps >= this.maxSteps) this.acc = Math.min(this.acc, this.dt);
    return false;
  }

  /** Draw interpolation: share of a step the frame is ahead of the last step. */
  get alpha(): number {
    return this.acc / this.dt;
  }

  reset(): void {
    this.acc = 0;
  }
}
