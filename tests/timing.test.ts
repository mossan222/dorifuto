import { describe, expect, it } from 'vitest';
import { RACE } from '../src/config/race';
import { FIXED_DT } from '../src/config/tuning';
import { RunSession } from '../src/gameplay/RunSession';
import { splitDelta, Timing, toMs } from '../src/gameplay/Timing';
import { deltaClass, fmtDelta } from '../src/ui/format';

describe('Timing (SPEC 5.2)', () => {
  it('interpolates the crossing time within the step (1e-6 s)', () => {
    const tm = new Timing([100, 250], 400);
    // constant 37.3 m/s from sU = 30 → known crossing times (s − 30) / 37.3
    const v = 37.3;
    const dt = FIXED_DT;
    let sU = 30;
    let t = 0;
    const got: { kind: string; index: number; time: number }[] = [];
    for (let i = 0; i < 2000 && !tm.finished; i++) {
      const n = tm.update(sU, sU + v * dt, t, t + dt);
      for (let k = 0; k < n; k++) got.push({ ...tm.events[k] });
      sU += v * dt;
      t += dt;
    }
    expect(got.map((e) => e.kind)).toEqual(['checkpoint', 'checkpoint', 'goal']);
    expect(got.map((e) => e.index)).toEqual([0, 1, 2]);
    const exp = [100, 250, 400].map((s) => (s - 30) / v);
    for (let i = 0; i < 3; i++) expect(Math.abs(got[i].time - exp[i])).toBeLessThan(1e-6);
    expect(tm.finished).toBe(true);
    expect(Math.abs(tm.finishTime - exp[2])).toBeLessThan(1e-6);
    expect(tm.splits.length).toBe(3);
  });

  it('known irregular sU sequence', () => {
    const tm = new Timing([10], 20);
    const seq: [number, number][] = [
      [0, 0],
      [4, 0.1],
      [9.5, 0.2],
      [12.5, 0.3], // crosses 10 at 0.2 + 0.1·0.5/3
      [12, 0.4], // backwards
      [19, 0.5],
      [20.5, 0.6], // crosses 20 at 0.5 + 0.1·1/1.5
    ];
    const times: number[] = [];
    for (let i = 1; i < seq.length; i++) {
      const n = tm.update(seq[i - 1][0], seq[i][0], seq[i - 1][1], seq[i][1]);
      for (let k = 0; k < n; k++) times.push(tm.events[k].time);
    }
    expect(times.length).toBe(2);
    expect(Math.abs(times[0] - (0.2 + (0.1 * 0.5) / 3))).toBeLessThan(1e-9);
    expect(Math.abs(times[1] - (0.5 + 0.1 / 1.5))).toBeLessThan(1e-9);
  });

  it('a line exactly at sU counts once (sUPrev < line ≤ sU), in order only', () => {
    const tm = new Timing([10, 20], 30);
    expect(tm.update(5, 10, 0, 1)).toBe(1);
    expect(tm.events[0].time).toBe(1);
    expect(tm.update(10, 15, 1, 2)).toBe(0);
    // going back over CP1 and forward again does not re-trigger it
    expect(tm.update(15, 8, 2, 3)).toBe(0);
    expect(tm.update(8, 12, 3, 4)).toBe(0);
    // two lines in one update
    expect(tm.update(12, 31, 4, 5)).toBe(2);
    expect(tm.events[0].kind).toBe('checkpoint');
    expect(tm.events[1].kind).toBe('goal');
    expect(tm.update(31, 40, 5, 6)).toBe(0);
  });

  it('reset', () => {
    const tm = new Timing([10], 20);
    tm.update(0, 25, 0, 1);
    tm.reset();
    expect(tm.finished).toBe(false);
    expect(tm.next).toBe(0);
    expect(tm.splits.length).toBe(0);
  });

  it('a later line cannot be taken before the earlier one (in order only)', () => {
    const tm = new Timing([100, 250], 400);
    // the run starts past CP1 (e.g. a teleport): neither CP1 nor CP2 counts out of order
    expect(tm.update(240, 260, 0, 1)).toBe(0);
    expect(tm.next).toBe(0);
    expect(tm.update(260, 401, 1, 2)).toBe(0);
    expect(tm.finished).toBe(false);
  });

  it('split deltas vs the PB splits (ms integers, sign, rounding) — SPEC 5.3', () => {
    const tm = new Timing([100, 250], 400);
    expect(tm.update(90, 101, 0, 1.1)).toBe(1);
    expect(tm.events[0].delta).toBeNull(); // no PB: time only
    tm.reset();
    tm.setReference([12340, 26020, 34870]);
    // CP1 at 12.1004 s → 12100 ms → −0.240
    tm.update(99, 101, 12.1004 - 0.05, 12.1004 + 0.05);
    expect(tm.events[0].delta).toBeCloseTo(-0.24, 9);
    expect(fmtDelta(tm.events[0].delta!)).toBe('−0.24');
    expect(deltaClass(tm.events[0].delta!)).toBe('good');
    // CP2 at 26.2004 s → +0.180
    tm.update(249, 251, 26.2004 - 0.05, 26.2004 + 0.05);
    expect(tm.events[0].delta).toBeCloseTo(0.18, 9);
    expect(fmtDelta(tm.events[0].delta!)).toBe('+0.18');
    // goal 4 ms faster rounds to ±0.00 (white)
    tm.update(399, 401, 34.866 - 0.05, 34.866 + 0.05);
    expect(tm.events[0].kind).toBe('goal');
    expect(tm.events[0].delta).toBeCloseTo(-0.004, 9);
    expect(fmtDelta(tm.events[0].delta!)).toBe('±0.00');
    expect(deltaClass(tm.events[0].delta!)).toBe('even');
    // 5 ms rounds away from zero
    expect(fmtDelta(splitDelta(10.005, 10000)!)).toBe('+0.01');
    expect(fmtDelta(splitDelta(9.995, 10000)!)).toBe('−0.01');
    // the reference survives reset; a wrong-length reference is ignored
    tm.reset();
    tm.update(99, 101, 12, 12.01);
    expect(tm.events[0].delta).not.toBeNull();
    tm.setReference([1, 2]);
    tm.reset();
    tm.update(99, 101, 12, 12.01);
    expect(tm.events[0].delta).toBeNull();
    expect(splitDelta(1, null)).toBeNull();
  });

  it('toMs rounds to integer milliseconds', () => {
    expect(toMs(35.1234)).toBe(35123);
    expect(toMs(35.1235)).toBe(35124);
    expect(toMs(0)).toBe(0);
  });
});

describe('RunSession wrong way (SPEC 2.10)', () => {
  it('turns on after WRONG_WAY_TIME below −WRONG_WAY_SPEED and off above +WRONG_WAY_SPEED', () => {
    const r = new RunSession();
    let changed = 0;
    for (let t = 0; t < RACE.WRONG_WAY_TIME - 0.05; t += FIXED_DT) if (r.updateWrongWay(-5, FIXED_DT)) changed++;
    expect(r.wrongWay).toBe(false);
    for (let i = 0; i < 0.1 / FIXED_DT; i++) if (r.updateWrongWay(-5, FIXED_DT)) changed++;
    expect(r.wrongWay).toBe(true);
    expect(changed).toBe(1);
    r.updateWrongWay(1, FIXED_DT); // slow forward: stays on
    expect(r.wrongWay).toBe(true);
    expect(r.updateWrongWay(3, FIXED_DT)).toBe(true);
    expect(r.wrongWay).toBe(false);
    expect(r.wrongWayTime).toBeGreaterThan(0);
  });

  it('a short reverse does not trigger; reset clears', () => {
    const r = new RunSession();
    for (let i = 0; i < 0.5 / FIXED_DT; i++) r.updateWrongWay(-5, FIXED_DT);
    r.updateWrongWay(0, FIXED_DT);
    for (let i = 0; i < 0.6 / FIXED_DT; i++) r.updateWrongWay(-5, FIXED_DT);
    expect(r.wrongWay).toBe(false);
    r.mtCount[1] = 3;
    r.reset();
    expect(r.mtCount).toEqual([0, 0, 0]);
    expect(r.elapsed).toBe(0);
  });
});

describe('medalFor (SPEC 5.4)', () => {
  it('strictly faster than the medal time wins it', async () => {
    const { medalFor } = await import('../src/gameplay/Timing');
    const m = { gold: 52, silver: 57, bronze: 66 };
    expect(medalFor(51.999, m)).toBe('gold');
    expect(medalFor(52.0, m)).toBe('silver');
    expect(medalFor(56.9994, m)).toBe('silver');
    expect(medalFor(65.0, m)).toBe('bronze');
    expect(medalFor(66.0, m)).toBeNull();
  });
});
