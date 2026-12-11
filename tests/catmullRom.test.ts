import { describe, expect, it } from 'vitest';
import { CatmullRomCurve3, Vector3 } from 'three';
import { CatmullRom } from '../src/physics/track/CatmullRom';

// irregular spacing + elevation so the centripetal parameterisation actually matters
const PTS = [
  { x: 0, y: 14, z: 0 },
  { x: 3, y: 14.5, z: 20 },
  { x: -8, y: 15, z: 41 },
  { x: -30, y: 15.2, z: 55 },
  { x: -52, y: 15, z: 57 },
  { x: -60, y: 14.2, z: 80 },
  { x: -61, y: 14, z: 81.5 }, // short segment
  { x: -70, y: 13, z: 110 },
];

function compare(closed: boolean): number {
  const mine = new CatmullRom(PTS, closed);
  const three = new CatmullRomCurve3(
    PTS.map((p) => new Vector3(p.x, p.y, p.z)),
    closed,
    'centripetal',
  );
  const segs = mine.segmentCount;
  const out = { x: 0, y: 0, z: 0 };
  const v = new Vector3();
  let maxErr = 0;
  for (let i = 0; i < segs; i++) {
    for (const u of [0, 0.25, 0.5, 0.75]) {
      mine.evalSegment(i, u, out);
      three.getPoint((i + u) / segs, v);
      maxErr = Math.max(maxErr, Math.abs(out.x - v.x), Math.abs(out.y - v.y), Math.abs(out.z - v.z));
    }
  }
  return maxErr;
}

describe('CatmullRom (centripetal)', () => {
  it('passes through every control point (open)', () => {
    const c = new CatmullRom(PTS, false);
    expect(c.segmentCount).toBe(PTS.length - 1);
    const out = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < c.segmentCount; i++) {
      c.evalSegment(i, 0, out);
      expect(out.x).toBeCloseTo(PTS[i].x, 12);
      expect(out.y).toBeCloseTo(PTS[i].y, 12);
      expect(out.z).toBeCloseTo(PTS[i].z, 12);
      c.evalSegment(i, 1, out);
      expect(out.x).toBeCloseTo(PTS[i + 1].x, 12);
      expect(out.z).toBeCloseTo(PTS[i + 1].z, 12);
    }
  });

  it('closed: wraps around and returns to the first point', () => {
    const c = new CatmullRom(PTS, true);
    expect(c.segmentCount).toBe(PTS.length);
    const out = { x: 0, y: 0, z: 0 };
    c.evalSegment(c.segmentCount - 1, 1, out);
    expect(out.x).toBeCloseTo(PTS[0].x, 12);
    expect(out.y).toBeCloseTo(PTS[0].y, 12);
    expect(out.z).toBeCloseTo(PTS[0].z, 12);
  });

  it('matches THREE.CatmullRomCurve3 centripetal (open) within 1e-9', () => {
    expect(compare(false)).toBeLessThan(1e-9);
  });

  it('matches THREE.CatmullRomCurve3 centripetal (closed) within 1e-9', () => {
    expect(compare(true)).toBeLessThan(1e-9);
  });

  it('evalXZ agrees with evalSegment', () => {
    const c = new CatmullRom(PTS, false);
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 0, z: 0 };
    c.evalSegment(3, 0.37, a);
    c.evalXZ(3, 0.37, b);
    expect(b.x).toBe(a.x);
    expect(b.z).toBe(a.z);
  });
});

describe('exact tangents (Hermite, SPEC 2.3 v1.2)', () => {
  it('reproduces a circular arc between straights without curvature overshoot', async () => {
    const { buildPath } = await import('../src/physics/track/PathBuilder');
    const R = 60;
    const b = buildPath({ x: 0, y: 0, z: 0, heading: 0 }, [
      { kind: 'straight', length: 100 },
      { kind: 'arc', radius: R, angle: 180 },
      { kind: 'straight', length: 100 },
    ], 'sprint');
    expect(b.tangents.dirs.length).toBe(b.points.length);
    expect(b.tangents.spans.length).toBe(b.points.length - 1);
    const c = new CatmullRom(b.points, false, b.tangents);
    const plain = new CatmullRom(b.points, false);
    // arc centre: right turn from heading +Z → centre at (−R, 0, 100)
    const p = { x: 0, y: 0, z: 0 };
    let maxErr = 0;
    let maxErrPlain = 0;
    const first = 5; // 100 m straight = 5 spans
    const arcSpans = Math.round((Math.PI * R) / 20);
    for (let seg = first; seg < first + arcSpans; seg++) {
      for (let u = 0; u <= 1; u += 0.05) {
        c.evalSegment(seg, u, p);
        maxErr = Math.max(maxErr, Math.abs(Math.hypot(p.x + R, p.z - 100) - R));
        plain.evalSegment(seg, u, p);
        maxErrPlain = Math.max(maxErrPlain, Math.abs(Math.hypot(p.x + R, p.z - 100) - R));
      }
    }
    expect(maxErr).toBeLessThan(0.01);
    expect(maxErrPlain).toBeGreaterThan(maxErr * 5);
  });
});
