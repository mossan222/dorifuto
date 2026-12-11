// Checkpoint / goal timing with sub-step interpolation (SPEC 5.2) and split deltas against the PB
// splits (SPEC 5.3). Pure TS, no allocation per step.

export interface TimingEvent {
  kind: 'checkpoint' | 'goal';
  index: number; // checkpoint index (goal: checkpoints.length)
  time: number; // s, interpolated crossing time
  /** Difference to the reference (PB) split of this line (s, from integer ms), null without one. */
  delta: number | null;
}

/** Integer milliseconds used for storage / comparison (SPEC 5.2). */
export function toMs(t: number): number {
  return Math.round(t * 1000);
}

/**
 * Split delta (SPEC 5.3): crossing time vs a reference split in integer ms, returned in seconds
 * (negative = faster). Rounding to 0.01 s for display is fmtDelta's job.
 */
export function splitDelta(timeS: number, refMs: number | null | undefined): number | null {
  if (refMs === null || refMs === undefined || !Number.isFinite(refMs)) return null;
  return (toMs(timeS) - refMs) / 1000;
}

/** Medal of a time (SPEC 5.4): strictly faster than the medal time, compared in integer ms. */
export function medalFor(timeS: number, medals: { gold: number; silver: number; bronze: number }): 'gold' | 'silver' | 'bronze' | null {
  const ms = toMs(timeS);
  if (ms < toMs(medals.gold)) return 'gold';
  if (ms < toMs(medals.silver)) return 'silver';
  if (ms < toMs(medals.bronze)) return 'bronze';
  return null;
}

export class Timing {
  /** Lines in progress (sU) order: checkpoints…, goal. */
  readonly lines: readonly number[];
  /** Index of the next line to cross. */
  next = 0;
  /** Crossing times (s) of the lines passed so far (goal included once finished). */
  readonly splits: number[] = [];
  finished = false;
  finishTime = 0;
  /** Events of the last update (valid up to eventCount). */
  readonly events: TimingEvent[];
  eventCount = 0;
  /** Reference splits in ms (PB run: checkpoints…, goal), null = no PB. */
  private reference: readonly number[] | null = null;

  constructor(checkpoints: readonly number[], goalSU: number) {
    this.lines = [...checkpoints, goalSU];
    this.events = this.lines.map(() => ({ kind: 'checkpoint' as const, index: 0, time: 0, delta: null }));
  }

  /** Splits to compare against (kept across reset; must have one entry per line, else ignored). */
  setReference(splitsMs: readonly number[] | null): void {
    this.reference = splitsMs && splitsMs.length === this.lines.length ? splitsMs : null;
  }

  get checkpointCount(): number {
    return this.lines.length - 1;
  }

  /**
   * Lines crossed between (sUPrev, tPrev) and (sU, t), in order. Crossing = sUPrev < line ≤ sU;
   * t_cross = tPrev + (t − tPrev)·(line − sUPrev)/(sU − sUPrev). Returns the number of events.
   */
  update(sUPrev: number, sU: number, tPrev: number, t: number): number {
    this.eventCount = 0;
    while (!this.finished && this.next < this.lines.length) {
      const line = this.lines[this.next];
      if (!(sUPrev < line && line <= sU)) break;
      const time = tPrev + ((t - tPrev) * (line - sUPrev)) / (sU - sUPrev);
      const goal = this.next === this.lines.length - 1;
      const e = this.events[this.eventCount++];
      e.kind = goal ? 'goal' : 'checkpoint';
      e.index = this.next;
      e.time = time;
      e.delta = splitDelta(time, this.reference?.[this.next]);
      this.splits.push(time);
      this.next++;
      if (goal) {
        this.finished = true;
        this.finishTime = time;
      }
    }
    return this.eventCount;
  }

  reset(): void {
    this.next = 0;
    this.splits.length = 0;
    this.finished = false;
    this.finishTime = 0;
    this.eventCount = 0;
  }
}
