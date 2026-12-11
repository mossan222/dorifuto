// Car → track coordinates with an unwrapped progress sU (SPEC 2.5). Pure TS.
import { createTrackFrame, type Track, type TrackFrame } from './Track';

export class TrackTracker {
  /** Current (wrapped / clamped) arc length. */
  s = 0;
  /** Unwrapped progress: keeps increasing across s = L on closed tracks. */
  sU = 0;
  /** Lateral offset (right +). */
  d = 0;
  readonly frame: TrackFrame = createTrackFrame();

  constructor(readonly track: Track) {
    this.reset(0);
  }

  reset(s0: number, d0 = 0): void {
    const s = this.track.wrapS(s0);
    this.s = s;
    this.sU = s0;
    this.d = d0;
    this.track.sampleAt(s, this.frame);
    this.frame.s = s;
    this.frame.d = d0;
  }

  update(x: number, z: number): void {
    const f = this.track.project(x, z, this.s, this.frame);
    this.sU += this.track.deltaS(f.s, this.s);
    this.s = f.s;
    this.d = f.d;
  }
}
