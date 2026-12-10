import { describe, expect, it } from 'vitest';
import {
  approachZero,
  clipConvex,
  DEG,
  forwardOf,
  lerpAngle,
  obbCorners,
  obbPolygon,
  pointInConvex,
  polygonArea,
  rightOf,
  rotate,
  wrapPi,
  type Polygon,
} from '../src/physics/math2d';

const square = (cx: number, cz: number, s: number): Polygon => [
  [cx - s / 2, cz - s / 2],
  [cx + s / 2, cz - s / 2],
  [cx + s / 2, cz + s / 2],
  [cx - s / 2, cz + s / 2],
];

describe('math2d', () => {
  it('wrapPi wraps into (-π, π]', () => {
    expect(wrapPi(0)).toBe(0);
    expect(wrapPi(Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapPi(-Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapPi(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapPi(190 * DEG)).toBeCloseTo(-170 * DEG);
    expect(wrapPi(-370 * DEG)).toBeCloseTo(-10 * DEG);
  });

  it('lerpAngle takes the shortest arc', () => {
    expect(lerpAngle(170 * DEG, -170 * DEG, 0.5)).toBeCloseTo(180 * DEG);
    expect(lerpAngle(10 * DEG, 30 * DEG, 0.5)).toBeCloseTo(20 * DEG);
  });

  it('approachZero never crosses zero', () => {
    expect(approachZero(1, 0.3)).toBeCloseTo(0.7);
    expect(approachZero(0.1, 0.3)).toBe(0);
    expect(approachZero(-0.1, 0.3)).toBe(0);
    expect(approachZero(-1, 0.3)).toBeCloseTo(-0.7);
  });

  it('forward/right follow the Three.js rotation.y convention', () => {
    const [fx, fz] = forwardOf(0);
    expect(fx).toBeCloseTo(0);
    expect(fz).toBeCloseTo(1);
    const [rx, rz] = rightOf(0);
    expect(rx).toBeCloseTo(-1);
    expect(rz).toBeCloseTo(0);
    // rotate((0,1), θ) equals forwardOf(θ)
    const r = rotate([0, 1], 0.7);
    const f = forwardOf(0.7);
    expect(r[0]).toBeCloseTo(f[0]);
    expect(r[1]).toBeCloseTo(f[1]);
  });

  it('obbCorners at 45° are on the expected diagonal', () => {
    // 2x2 square rotated 45° -> corners on axes at distance √2
    const c = obbCorners(0, 0, 45 * DEG, 2, 2);
    for (const p of c) {
      expect(Math.hypot(p[0], p[1])).toBeCloseTo(Math.SQRT2);
    }
    // front-left / front-right of a heading-0 car: front is +Z, right is -X
    const [fl, fr, rl, rr] = obbCorners(0, 0, 0, 4, 2);
    expect(fl).toEqual([1, 2]);
    expect(fr).toEqual([-1, 2]);
    expect(rl).toEqual([1, -2]);
    expect(rr).toEqual([-1, -2]);
  });

  it('polygonArea of rectangles and rotated rectangles', () => {
    expect(polygonArea(square(0, 0, 2))).toBeCloseTo(4);
    expect(polygonArea(obbPolygon(3, -2, 0.6, 4.2, 1.8))).toBeCloseTo(4.2 * 1.8);
  });

  it('clipConvex gives 50% overlap for half-shifted squares', () => {
    const a = square(0, 0, 2);
    const b = square(1, 0, 2);
    expect(polygonArea(clipConvex(a, b))).toBeCloseTo(2);
    // reversed winding of the clip polygon gives the same result
    expect(polygonArea(clipConvex(a, b.slice().reverse()))).toBeCloseTo(2);
  });

  it('clipConvex handles containment and disjoint cases', () => {
    expect(polygonArea(clipConvex(square(0, 0, 1), square(0, 0, 4)))).toBeCloseTo(1);
    expect(polygonArea(clipConvex(square(0, 0, 4), square(0, 0, 1)))).toBeCloseTo(1);
    expect(clipConvex(square(0, 0, 1), square(10, 0, 1)).length).toBe(0);
  });

  it('pointInConvex', () => {
    const sq = square(0, 0, 2);
    expect(pointInConvex([0.5, 0.5], sq)).toBe(true);
    expect(pointInConvex([1.5, 0], sq)).toBe(false);
  });
});
