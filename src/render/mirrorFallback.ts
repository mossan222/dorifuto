// v1.7 rear mirror auto fallback (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2.4). Pure TS. While the mirror is drawn,
// the frame times are averaged over WATCH_S windows (after a GRACE_S settle; frames longer than MAX_SAMPLE_MS
// — tab switches, hitches — ignored). A window whose mean is above FALLBACK_MS trips it: the radar takes
// over for the rest of the session (the saved setting stays 'mirror').
import { MIRROR } from '../config/rearView';

type FallbackConfig = Pick<typeof MIRROR, 'WATCH_S' | 'FALLBACK_MS' | 'GRACE_S' | 'MAX_SAMPLE_MS'>;

export class MirrorFallback {
  /** Tripped: use the radar until reset(). */
  tripped = false;
  private grace = 0;
  private sum = 0;
  private count = 0;
  private wasActive = false;

  constructor(private readonly cfg: FallbackConfig = MIRROR) {}

  /** New session (a reload of the setting): watch again from scratch. */
  reset(): void {
    this.tripped = false;
    this.wasActive = false;
    this.restart();
  }

  private restart(): void {
    this.grace = 0;
    this.sum = 0;
    this.count = 0;
  }

  /**
   * One rendered frame. `active`: the mirror was drawn this frame. @returns true on the frame it trips.
   */
  update(frameMs: number, active: boolean): boolean {
    if (this.tripped) return false;
    if (!active) {
      this.wasActive = false;
      return false;
    }
    if (!this.wasActive) {
      this.wasActive = true;
      this.restart();
    }
    const c = this.cfg;
    if (!(frameMs > 0) || frameMs > c.MAX_SAMPLE_MS) return false;
    if (this.grace < c.GRACE_S) {
      this.grace += frameMs / 1000;
      return false;
    }
    this.sum += frameMs;
    this.count++;
    if (this.sum < c.WATCH_S * 1000) return false;
    const mean = this.sum / this.count;
    this.sum = 0;
    this.count = 0;
    if (mean > c.FALLBACK_MS) {
      this.tripped = true;
      return true;
    }
    return false;
  }
}
