// v1.7 wiper timing (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.3 R-4 / 6.1) and the mirror auto fallback (2.4).
import { describe, expect, it } from 'vitest';
import { MIRROR } from '../src/config/rearView';
import { WIPER } from '../src/config/weather';
import { MirrorFallback } from '../src/render/mirrorFallback';
import { ease, easeInv, wipeAge, wiperAngle, wiperTurns } from '../src/render/weather/wiper';

describe('wiper', () => {
  it('angle: 0 → SWEEP → 0 within a cycle, then rests', () => {
    expect(wiperAngle(0)).toBe(0);
    expect(wiperAngle(WIPER.OUT)).toBeCloseTo(WIPER.SWEEP_DEG);
    expect(wiperAngle(WIPER.OUT / 2)).toBeCloseTo(WIPER.SWEEP_DEG / 2);
    expect(wiperAngle(WIPER.OUT + WIPER.BACK)).toBe(0);
    expect(wiperAngle(WIPER.OUT + WIPER.BACK + 0.1)).toBe(0);
    expect(wiperAngle(WIPER.PERIOD + WIPER.OUT)).toBeCloseTo(WIPER.SWEEP_DEG);
    let max = 0;
    for (let t = 0; t < WIPER.PERIOD; t += 0.01) max = Math.max(max, wiperAngle(t));
    expect(max).toBeLessThanOrEqual(WIPER.SWEEP_DEG + 1e-9);
  });

  it('easeInv inverts ease', () => {
    for (const u of [0, 0.1, 0.33, 0.5, 0.8, 1]) expect(easeInv(ease(u))).toBeCloseTo(u, 9);
  });

  it('wipeAge: 0 right after the blade passed, growing until the next pass', () => {
    const th = 40;
    let passes = 0;
    let prev = wipeAge(th, 0);
    for (let t = 0.001; t < WIPER.PERIOD * 2; t += 0.001) {
      const a = wipeAge(th, t);
      // the blade is at θ exactly when the age resets
      if (a < prev) {
        passes++;
        expect(a).toBeLessThan(0.005);
        expect(Math.abs(wiperAngle(t - a) - th)).toBeLessThan(0.5);
      } else expect(a - prev).toBeCloseTo(0.001, 6);
      prev = a;
    }
    expect(passes).toBe(4); // out and back, two cycles
  });

  it('every swept angle is wiped at least once per cycle; outside the sweep never', () => {
    for (let th = 0; th <= WIPER.SWEEP_DEG; th += 5) {
      let min = Infinity;
      for (let t = 0; t < WIPER.PERIOD; t += 0.002) min = Math.min(min, wipeAge(th, t));
      expect(min).toBeLessThan(0.01);
      for (let t = 0; t < WIPER.PERIOD; t += 0.05) expect(wipeAge(th, t)).toBeLessThan(WIPER.PERIOD + 1e-9);
    }
    expect(wipeAge(-1, 0.3)).toBe(Infinity);
    expect(wipeAge(WIPER.SWEEP_DEG + 1, 0.3)).toBe(Infinity);
  });

  it('turnarounds (squeak SE): two per cycle', () => {
    expect(wiperTurns(0, WIPER.PERIOD)).toBe(2);
    expect(wiperTurns(0, WIPER.OUT - 0.01)).toBe(0);
    expect(wiperTurns(WIPER.OUT - 0.01, WIPER.OUT + 0.01)).toBe(1);
    expect(wiperTurns(0, WIPER.PERIOD * 3)).toBe(6);
    expect(wiperTurns(1, 1)).toBe(0);
  });
});

describe('MirrorFallback (rear mirror → radar)', () => {
  const feed = (f: MirrorFallback, ms: number, seconds: number, active = true) => {
    let tripped = 0;
    for (let t = 0; t < seconds * 1000; t += ms) if (f.update(ms, active)) tripped++;
    return tripped;
  };

  it('stays on at 60 fps', () => {
    const f = new MirrorFallback();
    expect(feed(f, 16.7, 20)).toBe(0);
    expect(f.tripped).toBe(false);
  });

  it('trips once when the mean frame time over WATCH_S is above FALLBACK_MS', () => {
    const f = new MirrorFallback();
    expect(feed(f, MIRROR.FALLBACK_MS + 6, MIRROR.GRACE_S + MIRROR.WATCH_S + 0.5)).toBe(1);
    expect(f.tripped).toBe(true);
    expect(feed(f, 40, 10)).toBe(0); // only once
  });

  it('not during the grace time, not from single hitches / tab switches, not while the mirror is off', () => {
    const f = new MirrorFallback();
    expect(feed(f, 30, MIRROR.GRACE_S * 0.9)).toBe(0);
    const g = new MirrorFallback();
    for (let i = 0; i < 400; i++) g.update(i % 100 === 0 ? 500 : 16.7, true);
    expect(g.tripped).toBe(false);
    const h = new MirrorFallback();
    expect(feed(h, 40, 10, false)).toBe(0);
    expect(h.tripped).toBe(false);
  });

  it('reset (the setting chosen again) gives the mirror another chance', () => {
    const f = new MirrorFallback();
    feed(f, 30, 6);
    expect(f.tripped).toBe(true);
    f.reset();
    expect(f.tripped).toBe(false);
    expect(feed(f, 16, 6)).toBe(0);
  });
});
