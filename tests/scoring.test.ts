import { describe, expect, it } from 'vitest';
import { RANK_CONFIG, SCORE_CONFIG } from '../src/config/ranks';
import type { DriftFinishResult } from '../src/gameplay/DriftFinish';
import type { JudgeResult } from '../src/gameplay/ParkingJudge';
import { driftBonusOf, rankOf, scoreOf, type RunStats } from '../src/gameplay/Scoring';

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

const NO_FINISH: DriftFinishResult = { ok: false, maxDeg: 0, entrySpeed: 0 };
const finish = (maxDeg: number, entrySpeed: number): DriftFinishResult => ({ ok: true, maxDeg, entrySpeed });

const stage = { timeLimit: 12, parTime: 5 };
const run = (o: Partial<RunStats> = {}): RunStats => ({
  time: 5,
  driftTime: 0,
  contacts: 0,
  pylons: 0,
  finish: NO_FINISH,
  ...o,
});

describe('rankOf', () => {
  it('position and angle both decide the rank (worse wins)', () => {
    expect(rankOf(jr({ posErrMm: 4, angleErrDeg: 0.3 }), 0, true, RANK_CONFIG)).toBe('GOD');
    expect(rankOf(jr({ posErrMm: 4, angleErrDeg: 0.8 }), 0, true, RANK_CONFIG)).toBe('S');
    expect(rankOf(jr({ posErrMm: 40, angleErrDeg: 0.1 }), 0, true, RANK_CONFIG)).toBe('A');
    expect(rankOf(jr({ posErrMm: 120, angleErrDeg: 5 }), 0, true, RANK_CONFIG)).toBe('B');
    expect(rankOf(jr({ posErrMm: 250, angleErrDeg: 1 }), 0, true, RANK_CONFIG)).toBe('C');
    expect(rankOf(jr({ posErrMm: 301, angleErrDeg: 1 }), 0, true, RANK_CONFIG)).toBe('MISS');
    expect(rankOf(jr({ posErrMm: 1, angleErrDeg: 11 }), 0, true, RANK_CONFIG)).toBe('MISS');
  });

  it('line touch caps at B, low inside ratio is MISS', () => {
    expect(rankOf(jr({ posErrMm: 2, insideRatio: 0.95, lineTouch: true }), 0, true, RANK_CONFIG)).toBe('B');
    expect(rankOf(jr({ posErrMm: 2, insideRatio: 0.85, lineTouch: true }), 0, true, RANK_CONFIG)).toBe('MISS');
  });

  it('any contact turns GOD into S', () => {
    expect(rankOf(jr({ posErrMm: 1 }), 1, true, RANK_CONFIG)).toBe('S');
    expect(rankOf(jr({ posErrMm: 100 }), 2, true, RANK_CONFIG)).toBe('B');
  });

  it('without a drift finish the rank is capped at A (no S / GOD)', () => {
    expect(rankOf(jr({ posErrMm: 1, angleErrDeg: 0.1 }), 0, false, RANK_CONFIG)).toBe('A');
    expect(rankOf(jr({ posErrMm: 15, angleErrDeg: 1 }), 0, false, RANK_CONFIG)).toBe('A');
    // worse ranks are unaffected
    expect(rankOf(jr({ posErrMm: 120 }), 0, false, RANK_CONFIG)).toBe('B');
    expect(rankOf(jr({ posErrMm: 400 }), 0, false, RANK_CONFIG)).toBe('MISS');
  });
});

describe('driftBonusOf', () => {
  it('no drift finish: per-second drift bonus, capped', () => {
    expect(driftBonusOf(run({ driftTime: 2 }), SCORE_CONFIG)).toBe(500);
    expect(driftBonusOf(run({ driftTime: 10 }), SCORE_CONFIG)).toBe(1000);
  });

  it('drift finish: base + max angle (20→70°) + entry speed (8→20 m/s)', () => {
    expect(driftBonusOf(run({ finish: finish(20, 8) }), SCORE_CONFIG)).toBe(1000);
    expect(driftBonusOf(run({ finish: finish(45, 14) }), SCORE_CONFIG)).toBe(1000 + 1000 + 1000);
    expect(driftBonusOf(run({ finish: finish(90, 30) }), SCORE_CONFIG)).toBe(5000);
    // a weak finish still beats the old per-second bonus
    expect(driftBonusOf(run({ finish: finish(20, 8), driftTime: 10 }), SCORE_CONFIG)).toBeGreaterThanOrEqual(1000);
  });
});

describe('scoreOf', () => {
  it('theoretical maximum is 26250 (drift finish ×1.25 + GOD)', () => {
    const s = scoreOf(jr(), 'GOD', run({ time: 1, finish: finish(70, 20) }), stage, SCORE_CONFIG);
    expect(s.driftFinish).toBe(true);
    expect(s.driftMult).toBe(1.25);
    expect(s.total).toBe(Math.round((6000 + 3000 + 3000 + 5000) * 1.25) + 5000);
    expect(s.total).toBe(26250);
  });

  it('without a drift finish there is no multiplier (best case A: 13000)', () => {
    const s = scoreOf(jr(), 'A', run({ time: 1, driftTime: 10 }), stage, SCORE_CONFIG);
    expect(s.driftFinish).toBe(false);
    expect(s.driftMult).toBe(1);
    expect(s.total).toBe(13000);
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
    expect(scoreOf(jr(), 'MISS', run({ finish: finish(60, 15) }), stage, SCORE_CONFIG).total).toBe(0);
    const s = scoreOf(jr({ insideRatio: 0.95, lineTouch: true }), 'B', run({ contacts: 1 }), stage, SCORE_CONFIG);
    expect(s.insideFactor).toBeCloseTo(0.95 ** 4);
    expect(s.penalty).toBe(500);
    expect(s.total).toBe(Math.round(12000 * 0.95 ** 4) - 500);
  });

  it('the drift multiplier applies before the GOD bonus and penalties', () => {
    const s = scoreOf(jr(), 'S', run({ finish: finish(20, 8), contacts: 1 }), stage, SCORE_CONFIG);
    expect(s.total).toBe(Math.round((12000 + 1000) * 1.25) - 500);
  });
});
