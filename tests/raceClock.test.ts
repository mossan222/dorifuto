// SPEC 16.5 / 16.14: MP race clock — catch-up step count and its cap, hidden 5 s → retired, timeScale 1.
import { describe, expect, it } from 'vitest';
import { MP } from '../src/config/mp';
import { RACE } from '../src/config/race';
import { FIXED_DT } from '../src/config/tuning';
import { countdownAt, HiddenRetire, mpAlpha, mpSteps, mpTimeScale, raceTime } from '../src/online/mp/RaceClock';

describe('MP race clock', () => {
  it('race time from server time and startAt', () => {
    expect(raceTime(10_500, 10_000)).toBe(0.5);
    expect(raceTime(9_000, 10_000)).toBe(-1);
  });

  it('steps follow the wall clock: ~2 per 60 Hz frame, 0 when ahead, capped at 24', () => {
    expect(mpSteps(0, 1 / 60, FIXED_DT)).toBe(2);
    expect(mpSteps(1, 1 + 0.025, FIXED_DT)).toBe(3);
    expect(mpSteps(1, 0.99, FIXED_DT)).toBe(0);
    expect(mpSteps(0, 3, FIXED_DT)).toBe(MP.MP_MAX_STEPS_PER_FRAME);
    expect(MP.MP_MAX_STEPS_PER_FRAME * FIXED_DT).toBeCloseTo(0.2, 9);
  });

  it('a lag is made up over the next frames, then it runs in step', () => {
    let t = 0;
    let wall = 0;
    const frames: number[] = [];
    // the tab was away for 1.5 s: the clock is 1.5 s behind
    wall = 1.5;
    for (let i = 0; i < 40; i++) {
      wall += 1 / 60;
      const n = mpSteps(t, wall, FIXED_DT);
      t += n * FIXED_DT;
      frames.push(n);
    }
    expect(Math.max(...frames)).toBe(MP.MP_MAX_STEPS_PER_FRAME);
    expect(Math.abs(wall - t)).toBeLessThanOrEqual(FIXED_DT / 2 + 1e-9);
    expect(frames.slice(-5).every((n) => n === 2)).toBe(true);
  });

  it('alpha stays in [0, 1] and grows with the residue', () => {
    expect(mpAlpha(1, 1, FIXED_DT)).toBe(0.5);
    expect(mpAlpha(1, 1 + FIXED_DT / 2, FIXED_DT)).toBeCloseTo(1, 9);
    expect(mpAlpha(1, 1 - FIXED_DT, FIXED_DT)).toBe(0);
  });

  it('timeScale is 1 while the own run is on, the effect after', () => {
    expect(mpTimeScale(false, 0.3)).toBe(1);
    expect(mpTimeScale(false, 0)).toBe(1);
    expect(mpTimeScale(true, 0.4)).toBe(0.4);
  });

  it('countdown 3 · 2 · 1 · GO on the shared clock', () => {
    const step = RACE.COUNT_STEP;
    expect(countdownAt(-3 * step - 0.01, step)).toBeNull();
    expect(countdownAt(-3 * step + 0.01, step)).toBe(3);
    expect(countdownAt(-2 * step + 0.01, step)).toBe(2);
    expect(countdownAt(-0.01, step)).toBe(1);
    expect(countdownAt(0, step)).toBe(0);
    expect(countdownAt(2, step)).toBe(0);
  });

  it('hidden: back within 5 s resumes, 5 s or more retires', () => {
    const h = new HiddenRetire();
    h.hide(1000);
    expect(h.hidden).toBe(true);
    expect(h.check(3999)).toBe(false);
    expect(h.show(4000)).toBe('resume');
    expect(h.retired).toBe(false);
    h.hide(10_000);
    expect(h.msLeft(12_000)).toBe(MP.MP_HIDDEN_RETIRE * 1000 - 2000);
    expect(h.check(10_000 + MP.MP_HIDDEN_RETIRE * 1000)).toBe(true);
    expect(h.show(20_000)).toBe('retired');
    h.reset();
    expect(h.retired).toBe(false);
    h.hide(0);
    expect(h.show(6000)).toBe('retired'); // timers may not run while hidden: decided on return
  });
});
