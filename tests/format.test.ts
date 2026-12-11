import { describe, expect, it } from 'vitest';
import { deltaClass, fmtDelta, fmtKmh, fmtTime } from '../src/ui/format';

describe('format (SPEC 5.3)', () => {
  it('fmtTime: M:SS.cc, hundredths truncated', () => {
    expect(fmtTime(0)).toBe('0:00.00');
    expect(fmtTime(23.479)).toBe('0:23.47');
    expect(fmtTime(35.12)).toBe('0:35.12'); // float 35.12 must not become 35.11
    expect(fmtTime(59.999)).toBe('0:59.99');
    expect(fmtTime(60)).toBe('1:00.00');
    expect(fmtTime(125.5)).toBe('2:05.50');
    expect(fmtTime(-1)).toBe('0:00.00');
  });

  it('fmtDelta: rounded to 0.01 s with a mandatory sign', () => {
    expect(fmtDelta(-0.244)).toBe('−0.24');
    expect(fmtDelta(-0.245)).toBe('−0.25');
    expect(fmtDelta(0.18)).toBe('+0.18');
    expect(fmtDelta(0.004)).toBe('±0.00');
    expect(fmtDelta(-0.004)).toBe('±0.00');
    expect(fmtDelta(0)).toBe('±0.00');
    expect(fmtDelta(1.5)).toBe('+1.50');
    expect(fmtDelta(-12.345)).toBe('−12.35');
    expect(fmtDelta(62.3)).toBe('+1:02.30');
  });

  it('deltaClass', () => {
    expect(deltaClass(-0.1)).toBe('good');
    expect(deltaClass(0.1)).toBe('bad');
    expect(deltaClass(0.004)).toBe('even');
  });

  it('fmtKmh', () => {
    expect(fmtKmh(50)).toBe('180');
    expect(fmtKmh(-7)).toBe('25');
  });
});
