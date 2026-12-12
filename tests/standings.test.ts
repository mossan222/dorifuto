// SPEC 16.8 / 16.9 / 16.14: race order (goal → running → ended → disconnected, ties) and the end of a race.
import { describe, expect, it } from 'vitest';
import { finalResults, raceOver, standings, type StandingInput } from '../src/online/mp/Standings';

const e = (uid: string, slot: number, status: StandingInput['status'], sU: number, timeMs: number | null = null): StandingInput => ({
  uid,
  slot,
  status,
  sU,
  timeMs,
});

describe('standings', () => {
  it('goal (time) → running (sU) → crash / courseOut / retired (sU) → disconnected', () => {
    const r = standings([
      e('dc', 0, 'disconnected', 3000),
      e('run1', 1, 'running', 1200),
      e('crash', 2, 'crash', 1500),
      e('goalB', 3, 'goal', 1800, 50_120),
      e('run2', 4, 'running', 1400),
      e('goalA', 5, 'goal', 1800, 48_200),
      e('out', 6, 'courseOut', 900),
      e('ret', 7, 'retired', 1600),
    ]);
    expect(r.map((x) => x.uid)).toEqual(['goalA', 'goalB', 'run2', 'run1', 'ret', 'crash', 'out', 'dc']);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('same goal time shares the rank; other ties go by slot', () => {
    const r = standings([e('b', 2, 'goal', 1800, 50_000), e('a', 1, 'goal', 1800, 50_000), e('c', 0, 'goal', 1800, 51_000)]);
    expect(r.map((x) => [x.uid, x.rank])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 3],
    ]);
    const s = standings([e('y', 3, 'running', 500), e('x', 1, 'running', 500)]);
    expect(s.map((x) => x.uid)).toEqual(['x', 'y']);
  });

  it('race over: every connected racer has a result, or the time limit + grace passed', () => {
    const base = {
      racers: [
        { uid: 'a', connected: true },
        { uid: 'b', connected: true },
        { uid: 'c', connected: false },
      ],
      results: { a: { outcome: 'goal' as const, timeMs: 50_000, sU: 1800 } },
      startAt: 1_000_000,
      timeLimit: 90,
      grace: 10,
      now: 1_060_000,
    };
    expect(raceOver(base)).toBe(false);
    const withB = { ...base, results: { ...base.results, b: { outcome: 'crash' as const, timeMs: null, sU: 900 } } };
    expect(raceOver(withB)).toBe(true); // c is gone: not waited for
    expect(raceOver({ ...base, now: 1_000_000 + 100_000 })).toBe(true);
    expect(raceOver({ ...base, now: 1_000_000 + 99_999 })).toBe(false);
    const fin = finalResults({ ...base, now: 1_100_000 });
    expect(fin.a.outcome).toBe('goal');
    expect(fin.b.outcome).toBe('dnf');
    expect(fin.c.outcome).toBe('disconnected');
  });
});
