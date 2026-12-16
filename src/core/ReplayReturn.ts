// v1.9 (docs/SPEC_RANKING_REPLAYS.md 3.6): where a replay returns to. A replay opened from the ranking arms a
// callback that reopens the ranking; only leaving by close() (Esc / ✕) fires it — a state change that takes
// REPLAY away (a new run, the title) drops it. Pure (tests).
export class ReturnHook {
  private cb: (() => void) | null = null;

  /** A callback for the next close() (replaces an older one). */
  arm(cb: (() => void) | null): void {
    this.cb = cb;
  }

  get armed(): boolean {
    return this.cb !== null;
  }

  /** close(): take the callback (run it after the state underneath is back). */
  take(): (() => void) | null {
    const cb = this.cb;
    this.cb = null;
    return cb;
  }

  /** REPLAY left any other way: forget it. */
  drop(): void {
    this.cb = null;
  }
}
