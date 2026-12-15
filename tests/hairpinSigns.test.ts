// Hairpin advisory speed (SPEC 11.5): round(sqrt(GRIP_LAT_ACCEL·R)·3.6 / 5)·5 km/h.
import { describe, expect, it } from 'vitest';
import { getCourseById } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { hairpinAdvisoryKmh, hairpinSignPlan } from '../src/render/builders/HairpinSigns';

describe('hairpinAdvisoryKmh', () => {
  it('matches the grip limit of SPEC 11.5 rounded to 5 km/h', () => {
    expect(hairpinAdvisoryKmh(55)).toBe(105); // 29.7 m/s
    expect(hairpinAdvisoryKmh(60)).toBe(110); // 31.0
    expect(hairpinAdvisoryKmh(65)).toBe(115); // 32.2
    expect(hairpinAdvisoryKmh(75)).toBe(125); // 34.6
  });
});

describe('hairpinSignPlan (SPEC_TOUGE_COURSE 1.5: switchbacks)', () => {
  const inRange = () => true;
  const hp = (sStart: number, sEnd: number) => ({ seg0: 0, seg1: 0, sStart, sEnd, minRadius: 50, angle: 180 });

  it('a lone hairpin: sign 200 m before, boards 150 / 100 / 50 m before', () => {
    expect(hairpinSignPlan([hp(1000, 1150)], inRange)).toEqual([
      { sign: 800, boards: [{ s: 850, row: 0 }, { s: 900, row: 1 }, { s: 950, row: 2 }] },
    ]);
  });

  it('nothing goes inside the previous hairpin: the sign moves up to its end + 10, boards that do not fit are left out', () => {
    const [, second] = hairpinSignPlan([hp(653, 817), hp(907, 1058)], inRange);
    expect(second.sign).toBe(827);
    expect(second.boards).toEqual([{ s: 857, row: 2 }]);
    // a leg shorter than PREV_CLEAR + MIN_SIGN_LEAD: no sign at all
    expect(hairpinSignPlan([hp(653, 817), hp(860, 1000)], inRange)[1].sign).toBeNull();
  });

  it('moonridge: no sign or board of any hairpin lies inside another hairpin', () => {
    const c = getCourseById('moonridge')!;
    const hps = findHairpins(c);
    const plans = hairpinSignPlan(hps, inRange);
    const inside = (s: number) => hps.some((h) => s >= h.sStart - 1e-6 && s <= h.sEnd + 1e-6);
    for (const p of plans) {
      expect(p.sign).not.toBeNull();
      expect(inside(p.sign!)).toBe(false);
      for (const b of p.boards) expect(inside(b.s)).toBe(false);
    }
  });
});
