// Hairpin advisory speed (SPEC 11.5): round(sqrt(GRIP_LAT_ACCEL·R)·3.6 / 5)·5 km/h.
import { describe, expect, it } from 'vitest';
import { hairpinAdvisoryKmh } from '../src/render/builders/HairpinSigns';

describe('hairpinAdvisoryKmh', () => {
  it('matches the grip limit of SPEC 11.5 rounded to 5 km/h', () => {
    expect(hairpinAdvisoryKmh(55)).toBe(105); // 29.7 m/s
    expect(hairpinAdvisoryKmh(60)).toBe(110); // 31.0
    expect(hairpinAdvisoryKmh(65)).toBe(115); // 32.2
    expect(hairpinAdvisoryKmh(75)).toBe(125); // 34.6
  });
});
