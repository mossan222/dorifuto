// Time scale control (SPEC 4.1). Phase 1: fixed 1.0. hitStop/slowMo are added in Phase 3.

export class TimeFx {
  timeScale = 1;

  /** Advance effects in real time. */
  update(_realDt: number): void {
    // Phase 3: resolve hitStop / slowMo / approachSlow requests here.
  }

  reset(): void {
    this.timeScale = 1;
  }
}
