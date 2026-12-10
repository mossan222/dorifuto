import { describe, expect, it } from 'vitest';
import { DRIFT_FINISH_CONFIG, type DriftFinishConfig } from '../src/config/ranks';
import { DriftFinishTracker } from '../src/gameplay/DriftFinish';

const DT = 1 / 120;
const cfg: DriftFinishConfig = { windowSec: 2.0, minAngleDeg: 20, minDurationSec: 0.25 };

/** Feed `seconds` of identical samples. */
function feed(t: DriftFinishTracker, seconds: number, drifting: boolean, slipDeg = 0, speed = 10): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) t.update(DT, drifting, slipDeg, speed);
}

describe('DriftFinishTracker', () => {
  it('defaults match the spec (2.0 s window, ≥20°, ≥0.25 s)', () => {
    expect(DRIFT_FINISH_CONFIG).toEqual(cfg);
  });

  it('no drift → not ready', () => {
    const t = new DriftFinishTracker(cfg);
    feed(t, 3, false);
    expect(t.ready).toBe(false);
    expect(t.result()).toEqual({ ok: false, maxDeg: 0, entrySpeed: 0 });
  });

  it('a drift of ≥20° for ≥0.25 s is ready while it lasts and up to 2.0 s after it ends', () => {
    const t = new DriftFinishTracker(cfg);
    feed(t, 0.5, false);
    feed(t, 0.2, true, 35, 16);
    expect(t.ready).toBe(false); // too short so far
    feed(t, 0.1, true, 45, 14);
    expect(t.ready).toBe(true);
    feed(t, 1.95, false);
    expect(t.ready).toBe(true);
    const r = t.result();
    expect(r.ok).toBe(true);
    expect(r.maxDeg).toBe(45);
    expect(r.entrySpeed).toBe(16); // speed when the drift began
    feed(t, 0.1, false);
    expect(t.ready).toBe(false);
    expect(t.result().ok).toBe(false);
  });

  it('angle and duration must both be met by the same continuous drift', () => {
    const shallow = new DriftFinishTracker(cfg);
    feed(shallow, 1, true, 19);
    expect(shallow.ready).toBe(false);

    const choppy = new DriftFinishTracker(cfg);
    for (let i = 0; i < 5; i++) {
      feed(choppy, 0.2, true, 40);
      feed(choppy, 0.05, false);
    }
    expect(choppy.ready).toBe(false);
  });

  it('the max angle may come late in the drift; the latest qualifying drift is reported', () => {
    const t = new DriftFinishTracker(cfg);
    feed(t, 0.3, true, 10, 12);
    feed(t, 0.1, true, 25, 11);
    expect(t.result()).toMatchObject({ ok: true, maxDeg: 25, entrySpeed: 12 });
    feed(t, 0.5, false);
    feed(t, 0.4, true, 70, 9);
    expect(t.result()).toMatchObject({ ok: true, maxDeg: 70, entrySpeed: 9 });
  });

  it('reset clears everything', () => {
    const t = new DriftFinishTracker(cfg);
    feed(t, 1, true, 60);
    t.reset();
    expect(t.ready).toBe(false);
  });

  it('reads the config live (debug panel edits apply immediately)', () => {
    const live = { ...cfg };
    const t = new DriftFinishTracker(live);
    feed(t, 1, true, 15);
    expect(t.ready).toBe(false);
    live.minAngleDeg = 10;
    feed(t, DT, true, 15);
    expect(t.ready).toBe(true);
  });
});
