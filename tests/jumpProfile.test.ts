// Jump shapes (SPEC 11.2 / 11.7, TASKS 5-6): rampHeight / deckOffset piecewise linear, swept lip test.
import { describe, expect, it } from 'vitest';
import { JUMP } from '../src/config/jump';
import { flight, JumpProfile, jumpSpec } from '../src/physics/track/JumpProfile';
import { Track } from '../src/physics/track/Track';
import { MIDTOWN_SOURCE, straightSource } from './fixtures';

const straight = Track.fromSource(straightSource(1500));

describe('JumpProfile shape', () => {
  const p = new JumpProfile([{ s: 500 }, { s: 1000, drop: 2, rampLength: 30, lipHeight: 1.2 }], straight);

  it('ramp rises linearly to the lip, flat elsewhere', () => {
    expect(p.rampHeight(475)).toBe(0);
    expect(p.rampHeight(476)).toBeCloseTo(0, 9);
    expect(p.rampHeight(488)).toBeCloseTo(JUMP.JUMP_LIP_HEIGHT / 2, 9);
    expect(p.rampHeight(500)).toBeCloseTo(JUMP.JUMP_LIP_HEIGHT, 9);
    expect(p.rampHeight(500.01)).toBe(0);
    expect(p.rampHeight(985)).toBeCloseTo(0.6, 9);
  });

  it('a drop lowers the deck for JUMP_DROP_FLAT, then recovers at the given grade', () => {
    expect(p.deckOffset(999)).toBe(0);
    expect(p.deckOffset(1000)).toBe(-2);
    expect(p.deckOffset(1000 + JUMP.JUMP_DROP_FLAT)).toBe(-2);
    const rec = 2 / JUMP.JUMP_DROP_RECOVER_GRADE; // 40 m
    expect(p.deckOffset(1000 + JUMP.JUMP_DROP_FLAT + rec / 2)).toBeCloseTo(-1, 9);
    expect(p.deckOffset(1000 + JUMP.JUMP_DROP_FLAT + rec)).toBe(0);
    expect(p.deckOffset(600)).toBe(0); // no drop on the first jump
    expect(p.surface(985)).toBeCloseTo(0.6, 9);
  });

  it('lipCrossed is swept: no speed skips a lip, backwards never takes off', () => {
    for (const v of [10, 46, 75]) {
      let found = 0;
      let s = 400;
      while (s < 600) {
        const n = s + v * (1 / 120);
        if (p.lipCrossed(s, n) === 0) found++;
        s = n;
      }
      expect(found, `v ${v}`).toBe(1);
    }
    expect(p.lipCrossed(400, 700)).toBe(0); // a single huge step still sees it
    expect(p.lipCrossed(501, 499)).toBe(-1);
    expect(p.lipCrossed(500, 501)).toBe(-1); // lip at the start of the interval: already passed
    const frac = [0];
    expect(p.lipCrossed(499, 503, frac)).toBe(0);
    expect(frac[0]).toBeCloseTo(0.75, 9);
  });

  it('lap courses: lips repeat every lap on the unwrapped progress', () => {
    const lap = Track.fromSource(MIDTOWN_SOURCE);
    const q = new JumpProfile([{ s: 100 }], lap);
    expect(q.lipCrossed(99, 101)).toBe(0);
    expect(q.lipCrossed(lap.length + 99, lap.length + 101)).toBe(0);
    expect(q.lipCrossed(lap.length - 1, lap.length + 50)).toBe(-1);
    expect(q.rampHeight(lap.length + 100)).toBeCloseTo(JUMP.JUMP_LIP_HEIGHT, 6);
  });

  it('flight() matches the SPEC 11.2 table', () => {
    const j = jumpSpec({ s: 0 });
    expect(flight(j, 30).distance).toBeCloseTo(24, -0.5);
    expect(flight(j, 46).distance).toBeCloseTo(53, -0.5);
    expect(flight(j, 46).apex).toBeCloseTo(3.4, 1);
    expect(flight(j, 64).distance).toBeCloseTo(99, -0.5);
    expect(flight(jumpSpec({ s: 0, drop: 1.5 }), 64).distance).toBeCloseTo(105, -0.5);
  });

  it('visualLift: ramp, then the parabola of a car at that speed, then the deck', () => {
    expect(p.visualLift(488, 30)).toBeCloseTo(p.rampHeight(488), 9);
    expect(p.visualLift(510, 30)).toBeGreaterThan(JUMP.JUMP_LIP_HEIGHT);
    expect(p.visualLift(560, 30)).toBe(0);
    expect(p.visualLift(510, 5)).toBe(0); // too slow to fly
  });
});
