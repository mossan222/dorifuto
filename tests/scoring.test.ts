import { describe, expect, it } from 'vitest';
import { RANK_CONFIG, SCORE_CONFIG } from '../src/config/ranks';
import type { JudgeResult } from '../src/gameplay/ParkingJudge';
import { rankOf, scoreOf } from '../src/gameplay/Scoring';

const jr = (o: Partial<JudgeResult> = {}): JudgeResult => ({
  posErrMm: 0,
  dLongMm: 0,
  dLatMm: 0,
  angleErrDeg: 0,
  signedAngleDeg: 0,
  reversed: false,
  cornerErrMm: [0, 0, 0, 0],
  maxCornerErrMm: 0,
  insideRatio: 1,
  lineTouch: false,
  distToSpot: 0,
  ...o,
});

const stage = { timeLimit: 12, parTime: 5 };
const run = (o = {}) => ({ time: 5, driftTime: 0, contacts: 0, pylons: 0, ...o });

describe('rankOf', () => {
  it('position and angle both decide the rank (worse wins)', () => {
    expect(rankOf(jr({ posErrMm: 4, angleErrDeg: 0.3 }), 0, RANK_CONFIG)).toBe('GOD');
    expect(rankOf(jr({ posErrMm: 4, angleErrDeg: 0.8 }), 0, RANK_CONFIG)).toBe('S');
    expect(rankOf(jr({ posErrMm: 40, angleErrDeg: 0.1 }), 0, RANK_CONFIG)).toBe('A');
    expect(rankOf(jr({ posErrMm: 120, angleErrDeg: 5 }), 0, RANK_CONFIG)).toBe('B');
    expect(rankOf(jr({ posErrMm: 250, angleErrDeg: 1 }), 0, RANK_CONFIG)).toBe('C');
    expect(rankOf(jr({ posErrMm: 301, angleErrDeg: 1 }), 0, RANK_CONFIG)).toBe('MISS');
    expect(rankOf(jr({ posErrMm: 1, angleErrDeg: 11 }), 0, RANK_CONFIG)).toBe('MISS');
  });

  it('line touch caps at B, low inside ratio is MISS', () => {
    expect(rankOf(jr({ posErrMm: 2, insideRatio: 0.95, lineTouch: true }), 0, RANK_CONFIG)).toBe('B');
    expect(rankOf(jr({ posErrMm: 2, insideRatio: 0.85, lineTouch: true }), 0, RANK_CONFIG)).toBe('MISS');
  });

  it('any contact turns GOD into S', () => {
    expect(rankOf(jr({ posErrMm: 1 }), 1, RANK_CONFIG)).toBe('S');
    expect(rankOf(jr({ posErrMm: 100 }), 2, RANK_CONFIG)).toBe('B');
  });
});

describe('scoreOf', () => {
  it('theoretical maximum is 18000', () => {
    const s = scoreOf(jr(), 'GOD', run({ time: 1, driftTime: 10 }), stage, SCORE_CONFIG);
    expect(s.total).toBe(18000);
  });

  it('matches the documented sample values', () => {
    const s = scoreOf(jr({ posErrMm: 5, angleErrDeg: 0.5 }), 'GOD', run(), stage, SCORE_CONFIG);
    expect(s.posScore).toBe(5636);
    expect(s.angScore).toBe(2539);
    expect(s.timeScore).toBe(3000);
  });

  it('time score interpolates between par and limit', () => {
    const s = scoreOf(jr(), 'A', run({ time: 8.5 }), stage, SCORE_CONFIG);
    expect(s.timeScore).toBe(1500);
    expect(scoreOf(jr(), 'A', run({ time: 12 }), stage, SCORE_CONFIG).timeScore).toBe(0);
  });

  it('MISS scores zero; penalties and inside factor apply', () => {
    expect(scoreOf(jr(), 'MISS', run(), stage, SCORE_CONFIG).total).toBe(0);
    const s = scoreOf(jr({ insideRatio: 0.95, lineTouch: true }), 'B', run({ contacts: 1 }), stage, SCORE_CONFIG);
    expect(s.insideFactor).toBeCloseTo(0.95 ** 4);
    expect(s.penalty).toBe(500);
    expect(s.total).toBe(Math.round(12000 * 0.95 ** 4) - 500);
  });
});
