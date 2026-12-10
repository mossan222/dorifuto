import { describe, expect, it } from 'vitest';
import { judge, type SpotDef } from '../src/gameplay/ParkingJudge';
import { DEG } from '../src/physics/math2d';

const dims = { length: 4.2, width: 1.8 };
const spot: SpotDef = { x: 10, z: 20, heading: 0.3, width: 2.5, length: 5.0, allowReverse: false };

describe('ParkingJudge', () => {
  it('ideal pose gives zero error and full inside ratio', () => {
    const j = judge({ x: spot.x, z: spot.z, heading: spot.heading }, spot, dims);
    expect(j.posErrMm).toBeCloseTo(0, 6);
    expect(j.angleErrDeg).toBeCloseTo(0, 6);
    expect(j.maxCornerErrMm).toBeCloseTo(0, 6);
    expect(j.insideRatio).toBeCloseTo(1, 6);
    expect(j.lineTouch).toBe(false);
  });

  it('3 mm to the right → posErr 3.0, dLat +3', () => {
    const rx = -Math.cos(spot.heading);
    const rz = Math.sin(spot.heading);
    const j = judge({ x: spot.x + rx * 0.003, z: spot.z + rz * 0.003, heading: spot.heading }, spot, dims);
    expect(j.posErrMm).toBeCloseTo(3, 6);
    expect(j.dLatMm).toBeCloseTo(3, 6);
    expect(j.dLongMm).toBeCloseTo(0, 6);
    for (const c of j.cornerErrMm) expect(c).toBeCloseTo(3, 6);
  });

  it('forward overshoot gives positive dLong', () => {
    const j = judge(
      { x: spot.x + Math.sin(spot.heading) * 0.05, z: spot.z + Math.cos(spot.heading) * 0.05, heading: spot.heading },
      spot,
      dims,
    );
    expect(j.dLongMm).toBeCloseTo(50, 6);
  });

  it('angle error, and reverse parking when allowed', () => {
    const j = judge({ x: spot.x, z: spot.z, heading: spot.heading + 2 * DEG }, spot, dims);
    expect(j.angleErrDeg).toBeCloseTo(2, 6);
    expect(j.signedAngleDeg).toBeCloseTo(2, 6);

    const flipped = { x: spot.x, z: spot.z, heading: spot.heading + Math.PI };
    expect(judge(flipped, spot, dims).angleErrDeg).toBeCloseTo(180, 6);
    const rev = judge(flipped, { ...spot, allowReverse: true }, dims);
    expect(rev.angleErrDeg).toBeCloseTo(0, 6);
    expect(rev.reversed).toBe(true);
    expect(rev.maxCornerErrMm).toBeCloseTo(0, 6);
  });

  it('car half outside the spot → insideRatio ≈ 0.5', () => {
    // move forward by half the car length past the spot's front line
    const shift = spot.length / 2;
    const j = judge(
      { x: spot.x + Math.sin(spot.heading) * shift, z: spot.z + Math.cos(spot.heading) * shift, heading: spot.heading },
      spot,
      dims,
    );
    expect(j.insideRatio).toBeCloseTo(0.5, 6);
    expect(j.lineTouch).toBe(true);
  });

  it('small rotation keeps the car fully inside a wide spot', () => {
    const j = judge({ x: spot.x, z: spot.z, heading: spot.heading + 1 * DEG }, spot, dims);
    expect(j.insideRatio).toBeCloseTo(1, 6);
    // 1° rotation moves corners by roughly half-diagonal * angle ≈ 39.8 mm
    expect(j.maxCornerErrMm).toBeGreaterThan(35);
    expect(j.maxCornerErrMm).toBeLessThan(45);
  });
});
