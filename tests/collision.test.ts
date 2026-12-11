import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning';
import { createCarState, resetCarState, type CarState } from '../src/physics/CarPhysics';
import { collideCarMoving, type BoxHit, type MovingObb } from '../src/physics/Collision';
import { obbContact, type Obb } from '../src/physics/math2d';

const box = (x: number, z: number, heading = 0, length = 2, width = 2): Obb => ({ x, z, heading, length, width });

function car(x: number, z: number, heading: number, vx: number, vz: number): CarState {
  const s = createCarState();
  resetCarState(s, x, z, heading, 0);
  s.vx = vx;
  s.vz = vz;
  return s;
}

describe('obbContact (SAT)', () => {
  it('separated or just touching boxes do not collide', () => {
    expect(obbContact(box(0, 0), box(3, 0))).toBeNull();
    expect(obbContact(box(0, 0), box(2, 0))).toBeNull();
    // diagonal near-miss that AABBs would report as overlapping
    expect(obbContact(box(0, 0), box(2.3, 2.3, Math.PI / 4))).toBeNull();
  });

  it('returns the minimum push-out axis, pointing from B to A', () => {
    const c = obbContact(box(1.5, 0.2), box(0, 0))!;
    expect(c.depth).toBeCloseTo(0.5, 9);
    expect(c.nx).toBeCloseTo(1, 9);
    expect(c.nz).toBeCloseTo(0, 9);
    const d = obbContact(box(0, -1.7), box(0, 0))!;
    expect(d.depth).toBeCloseTo(0.3, 9);
    expect(d.nz).toBeCloseTo(-1, 9);
  });

  it('handles rotated boxes', () => {
    const c = obbContact(box(0, 2.2, Math.PI / 4), box(0, 0))!;
    // A's corner pokes down into B: push straight up by (1 + √2) - 2.2
    expect(c.depth).toBeCloseTo(1 + Math.SQRT2 - 2.2, 9);
    expect(c.nz).toBeCloseTo(1, 9);
  });
});

describe('collideCarMoving (basics)', () => {
  const p = TUNING;
  const pos = { d: 0, psi: 0 };
  const never = () => false;
  const moving = (x: number, z: number, vx: number, vz: number, d = 0): MovingObb => ({
    x,
    z,
    heading: 0,
    length: 4.4,
    width: 1.8,
    vx,
    vz,
    d,
  });

  it('does nothing when clear of every box', () => {
    const s = car(0, 0, 0, 0, 30);
    const hits: BoxHit[] = [];
    expect(collideCarMoving(s, pos, [moving(0, 20, 0, 20)], 1, never, p, hits)).toBe(0);
    expect(s.vz).toBe(30);
    expect(s.z).toBe(0);
  });

  it('pushes the car out of the box and never leaves it approaching the bumped car', () => {
    const s = car(0, -(p.CAR_LENGTH + 4.4) / 2 + 0.3, 0, 0, 30); // nose 30 cm into the box
    const hits: BoxHit[] = [];
    expect(collideCarMoving(s, pos, [moving(0, 0, 0, 20)], 1, never, p, hits)).toBe(1);
    expect(s.z + p.CAR_LENGTH / 2).toBeCloseTo(-2.2, 9);
    expect(s.vz).toBeLessThan(30);
    expect(s.vz).toBeLessThanOrEqual(20 + hits[0].dT); // the traffic car leaves at 20 + dT
  });

  it('a separating car is pushed out but keeps its speed', () => {
    const s = car(0, -(p.CAR_LENGTH + 4.4) / 2 + 0.1, 0, 0, 10);
    const hits: BoxHit[] = [];
    expect(collideCarMoving(s, pos, [moving(0, 0, 0, 20)], 1, never, p, hits)).toBe(0);
    expect(s.vz).toBe(10);
  });

  it('a soft touch (below CONTACT_SPEED) only removes the closing speed, no contact', () => {
    const s = car(0, -(p.CAR_LENGTH + 4.4) / 2 + 0.05, 0, 0, 21);
    const hits: BoxHit[] = [];
    expect(collideCarMoving(s, pos, [moving(0, 0, 0, 20)], 1, never, p, hits)).toBe(0);
    expect(s.vz).toBeCloseTo(20, 9);
  });
});
