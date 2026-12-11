import { describe, expect, it } from 'vitest';
import { TRACK } from '../src/config/track';
import { DEG } from '../src/physics/math2d';
import { bayside } from '../src/courses/bayside';
import { buildPath, segLength } from '../src/physics/track/PathBuilder';
import { MIDTOWN_HALF } from './fixtures';

const O = { x: 0, y: 14, z: 0, heading: 0 };

// SPEC 8.2 (bayside) segment start s
const BAYSIDE = bayside.path;
const BAYSIDE_SEG_S = [0, 200, 348, 488, 654, 774, 895, 1015, 1175, 1387, 1537, 1646, 1755, 1895, 2060, 2190, 2294];

describe('PathBuilder', () => {
  it('R100 90° right ends at (−100, 100) facing ψ = −90°', () => {
    const r = buildPath({ x: 0, y: 0, z: 0, heading: 0 }, [{ kind: 'arc', radius: 100, angle: 90 }], 'sprint');
    expect(r.end.x).toBeCloseTo(-100, 9);
    expect(r.end.z).toBeCloseTo(100, 9);
    expect(r.end.heading).toBeCloseTo(-90 * DEG, 12);
    expect(r.length).toBeCloseTo(50 * Math.PI, 9);
  });

  it('left arc mirrors the right arc', () => {
    const r = buildPath({ x: 0, y: 0, z: 0, heading: 0 }, [{ kind: 'arc', radius: 100, angle: -90 }], 'sprint');
    expect(r.end.x).toBeCloseTo(100, 9);
    expect(r.end.z).toBeCloseTo(100, 9);
    expect(r.end.heading).toBeCloseTo(90 * DEG, 12);
  });

  it('control points every ~CONTROL_SPACING, start emitted once, all on the arc', () => {
    const r = buildPath(
      { x: 0, y: 0, z: 0, heading: 0 },
      [
        { kind: 'straight', length: 100 },
        { kind: 'arc', radius: 100, angle: 90 },
      ],
      'sprint',
    );
    // 100/20 = 5, 157/20 → 8
    expect(r.points.length).toBe(1 + 5 + 8);
    for (let i = 6; i < r.points.length; i++) {
      const p = r.points[i];
      expect(Math.hypot(p.x - -100, p.z - 100)).toBeCloseTo(100, 9); // arc centre (−100, 100)
    }
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1];
      const b = r.points[i];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      expect(d).toBeGreaterThan(TRACK.CONTROL_SPACING * 0.75);
      expect(d).toBeLessThan(TRACK.CONTROL_SPACING * 1.25);
    }
  });

  it('rise follows smoothstep within the segment', () => {
    const r = buildPath({ x: 0, y: 10, z: 0, heading: 0 }, [{ kind: 'straight', length: 100, rise: 4 }], 'sprint');
    const expected = [0, 0.104, 0.352, 0.648, 0.896, 1].map((f) => 10 + 4 * f);
    expect(r.points.length).toBe(expected.length);
    expected.forEach((y, i) => expect(r.points[i].y).toBeCloseTo(y, 9));
    expect(r.end.y).toBe(14);
  });

  it('bayside: segment lengths sum to L = 2734 ± 0.1 m and boundaries match SPEC 8.2', () => {
    const r = buildPath(O, BAYSIDE, 'sprint');
    expect(r.closed).toBe(false);
    expect(Math.abs(r.length - 2734)).toBeLessThan(0.1);
    expect(r.segS.length).toBe(BAYSIDE.length + 1);
    BAYSIDE_SEG_S.forEach((s, i) => expect(Math.abs(r.segS[i] - s)).toBeLessThan(1));
    expect(r.segS[r.segS.length - 1]).toBeCloseTo(r.length, 9);
    expect(BAYSIDE.reduce((a, s) => a + segLength(s), 0)).toBeCloseTo(r.length, 9);
  });

  it('midtown: two point-symmetric halves close within 0.01 m with −360° yaw', () => {
    const r = buildPath(O, [...MIDTOWN_HALF, ...MIDTOWN_HALF], 'lap');
    expect(r.closed).toBe(true);
    expect(r.closureError).toBeLessThan(0.01);
    expect(r.yawTotal).toBeCloseTo(-2 * Math.PI, 9);
    expect(Math.abs(r.length - 1788.1)).toBeLessThan(0.1);
    // final duplicate removed
    const last = r.points[r.points.length - 1];
    expect(Math.hypot(last.x - O.x, last.z - O.z)).toBeGreaterThan(1);
  });

  it('a lap that does not close throws', () => {
    expect(() => buildPath(O, MIDTOWN_HALF, 'lap')).toThrow();
  });
});
