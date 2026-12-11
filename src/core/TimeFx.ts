// Time scale control (SPEC 6.10). PLAYING is always 1.0; FINISH with a new record plays a short
// slow-mo (hold at a low scale, then ease back to 1.0), driven in real time. PAUSED (SPEC 1.2) holds
// the scale at 0 without touching a running slow-mo.

export class TimeFx {
  timeScale = 1;
  /** PAUSED: timeScale 0 until cleared (the slow-mo resumes where it was). */
  paused = false;
  private slowScale = 1;
  private hold = 0;
  private ease = 0;
  private easeTime = 0;

  /** Hold `scale` for `holdTime` s (real), then ease back to 1 over `easeTime` s. */
  slowMo(scale: number, holdTime: number, easeTime: number): void {
    this.slowScale = scale;
    this.hold = holdTime;
    this.easeTime = easeTime;
    this.ease = easeTime;
    this.timeScale = scale;
  }

  /** Advance effects in real time. */
  update(realDt: number): void {
    if (this.paused) {
      this.timeScale = 0;
      return;
    }
    if (this.hold > 0) {
      this.hold -= realDt;
      this.timeScale = this.slowScale;
      return;
    }
    if (this.ease > 0) {
      this.ease = Math.max(0, this.ease - realDt);
      const u = this.easeTime > 0 ? 1 - this.ease / this.easeTime : 1;
      this.timeScale = this.slowScale + (1 - this.slowScale) * u;
      return;
    }
    this.timeScale = 1;
  }

  reset(): void {
    this.timeScale = 1;
    this.paused = false;
    this.hold = this.ease = 0;
  }
}
