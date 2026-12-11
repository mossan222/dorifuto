// Checkpoint / goal timing with sub-step interpolation (SPEC 5.2). Pure TS, no allocation per step.

export interface TimingEvent {
  kind: 'checkpoint' | 'goal';
  index: number; // checkpoint index (goal: checkpoints.length)
  time: number; // s, interpolated crossing time
}

/** Integer milliseconds used for storage / comparison (SPEC 5.2). */
export function toMs(t: number): number {
  return Math.round(t * 1000);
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

  constructor(checkpoints: readonly number[], goalSU: number) {
    this.lines = [...checkpoints, goalSU];
    this.events = this.lines.map(() => ({ kind: 'checkpoint' as const, index: 0, time: 0 }));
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
