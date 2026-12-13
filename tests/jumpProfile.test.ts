// Jump shapes (SPEC 11.2 / 11.7, TASKS 5-6): rampHeight / deckOffset piecewise linear, swept lip test.
import { describe, expect, it } from 'vitest';
import { GAP, JUMP } from '../src/config/jump';
import { DEG } from '../src/physics/math2d';
import { flight, JumpProfile, jumpSpec, kmhRoundedUp } from '../src/physics/track/JumpProfile';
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

  it('kicker specs keep their v1.1 values (kind kicker, gap 0)', () => {
    const j = jumpSpec({ s: 0 });
    expect(j).toEqual({
      s: 0,
      rampLength: JUMP.JUMP_RAMP_LENGTH,
      lipHeight: JUMP.JUMP_LIP_HEIGHT,
      angle: JUMP.JUMP_ANGLE * DEG,
      drop: 0,
      fence: false,
      kind: 'kicker',
      gap: 0,
    });
    expect(p.gaps).toEqual([]);
    expect(p.gapAt(510)).toBe(-1);
    expect(p.gapEndCrossed(0, 1500)).toBe(-1);
  });

  it('visualLift: ramp, then the parabola of a car at that speed, then the deck', () => {
    expect(p.visualLift(488, 30)).toBeCloseTo(p.rampHeight(488), 9);
    expect(p.visualLift(510, 30)).toBeGreaterThan(JUMP.JUMP_LIP_HEIGHT);
    expect(p.visualLift(560, 30)).toBe(0);
    expect(p.visualLift(510, 5)).toBe(0); // too slow to fly
  });
});

// v1.3 gap jumps (SPEC 13.1 / 13.2 / 13.9, TASKS 6-1)
describe('JumpProfile gap (SPEC 13)', () => {
  const g = new JumpProfile([{ s: 300 }, { s: 800, kind: 'gap', gap: 40 }], straight);

  it('fills the gap-type defaults (ramp 40 / lip 1.5 / 14° / drop 2.0, never fenced); overrides still apply', () => {
    expect(jumpSpec({ s: 800, kind: 'gap', gap: 40 })).toEqual({
      s: 800,
      rampLength: GAP.GAP_RAMP_LENGTH,
      lipHeight: GAP.GAP_LIP_HEIGHT,
      angle: GAP.GAP_ANGLE * DEG,
      drop: GAP.GAP_DROP,
      fence: false,
      kind: 'gap',
      gap: 40,
    });
    const o = jumpSpec({ s: 0, kind: 'gap', gap: 30, rampLength: 50, drop: 1, fence: true });
    expect([o.rampLength, o.drop, o.fence]).toEqual([50, 1, false]);
  });

  it('gapAt: open interval (lip, gapEnd); kickers have none', () => {
    expect(g.gapAt(800)).toBe(-1);
    expect(g.gapAt(800.01)).toBe(1);
    expect(g.gapAt(839.99)).toBe(1);
    expect(g.gapAt(840)).toBe(-1);
    expect(g.gapAt(310)).toBe(-1);
  });

  it('gapEndCrossed is swept: one crossing at any speed up to 75 m/s, forward only, with the step share', () => {
    for (const v of [10, 48, 75]) {
      let found = 0;
      let s = 790;
      while (s < 900) {
        const n = s + v * (1 / 120);
        if (g.gapEndCrossed(s, n) === 1) found++;
        s = n;
      }
      expect(found, `v ${v}`).toBe(1);
    }
    expect(g.gapEndCrossed(841, 839)).toBe(-1);
    expect(g.gapEndCrossed(840, 841)).toBe(-1);
    const frac = [0];
    expect(g.gapEndCrossed(839, 843, frac)).toBe(1);
    expect(frac[0]).toBeCloseTo(0.75, 9);
  });

  it('gapEndCrossed on a lap: repeats every lap and is seen across s = L', () => {
    const lap = Track.fromSource(MIDTOWN_SOURCE);
    const L = lap.length;
    const q = new JumpProfile([{ s: L - 20, kind: 'gap', gap: 40 }], lap);
    expect(q.gapEndCrossed(L + 19, L + 21)).toBe(0); // gapEnd = L + 20 → s 20 of the next lap
    expect(q.gapEndCrossed(2 * L + 19, 2 * L + 21)).toBe(0);
    expect(q.gapAt(lap.wrapS(L + 5))).toBe(0);
    expect(q.gapAt(lap.wrapS(L - 21))).toBe(-1);
  });

  it('deckOffset: −drop from the lip over the gap and GAP_LAND_FLAT of landing deck, then recovers', () => {
    expect(g.deckOffset(799)).toBe(0);
    expect(g.deckOffset(841)).toBe(-GAP.GAP_DROP);
    expect(g.deckOffset(840 + GAP.GAP_LAND_FLAT)).toBe(-GAP.GAP_DROP);
    const rec = GAP.GAP_DROP / JUMP.JUMP_DROP_RECOVER_GRADE;
    expect(g.deckOffset(840 + GAP.GAP_LAND_FLAT + rec / 2)).toBeCloseTo(-GAP.GAP_DROP / 2, 9);
    expect(g.deckOffset(840 + GAP.GAP_LAND_FLAT + rec)).toBe(0);
    expect(g.rampHeight(780)).toBeCloseTo(GAP.GAP_LIP_HEIGHT / 2, 9); // 40 m ramp
  });

  it('flight() matches the SPEC 13.2 table (±1 %, no drag)', () => {
    const j = jumpSpec({ s: 0, kind: 'gap', gap: 40 });
    const table: [number, number, number, number][] = [
      // v, apex, time, distance
      [36, 3.6, 1.27, 46],
      [40, 4.1, 1.36, 54],
      [44, 4.6, 1.45, 64],
      [48, 5.2, 1.54, 74],
      [50, 5.6, 1.59, 79],
      [56, 6.6, 1.73, 97],
      [62, 7.8, 1.87, 116],
      [64, 8.2, 1.92, 123],
    ];
    for (const [v, apex, time, dist] of table) {
      const f = flight(j, v);
      expect(Math.abs(f.distance - dist) / dist, `${v} dist`).toBeLessThan(0.01);
      expect(Math.abs(f.time - time) / time, `${v} time`).toBeLessThan(0.01);
      expect(Math.abs(f.apex - apex), `${v} apex`).toBeLessThan(0.06);
    }
  });

  it('gapSpec: vMin / vRec by bisection, km/h rounded up to 5, the closed window', () => {
    const s40 = g.gapSpec(1)!;
    expect(g.gapSpec(0)).toBeNull();
    expect(flight(g.jumps[1], s40.vMin).distance).toBeCloseTo(40, 6);
    expect(flight(g.jumps[1], s40.vRec).distance).toBeCloseTo(40 + GAP.GAP_LAND_MARGIN, 6);
    expect(s40.vRec).toBeCloseTo(35.6, 1); // 13.10: GAP_LAND_MARGIN 5 m
    expect(s40.vRecKmh).toBe(130);
    expect(Math.abs(s40.vMin * 3.6 - 121)).toBeLessThan(3); // SPEC 13.8 "≈ 121 km/h" (exact: 119)
    expect([s40.lip, s40.gapEnd, s40.closeFrom, s40.closeTo]).toEqual([800, 840, 800 - GAP.GAP_TRAFFIC_BEFORE, 840 + GAP.GAP_TRAFFIC_AFTER]);
    const s50 = new JumpProfile([{ s: 800, kind: 'gap', gap: 50 }], straight).gapSpec(0)!;
    expect(s50.vRec).toBeCloseTo(40.2, 1);
    expect(s50.vRecKmh).toBe(145);
    expect(Math.abs(s50.vMin * 3.6 - 137)).toBeLessThan(3);
    expect(kmhRoundedUp(10)).toBe(40); // 36 km/h → 40
    expect(kmhRoundedUp(100 / 3.6)).toBe(100);
  });

  it('distToLip(gapOnly) ignores kickers', () => {
    expect(g.distToLip(200)).toBe(100);
    expect(g.distToLip(200, true)).toBe(600);
  });
});
