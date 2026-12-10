import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning';
import { createCarState, resetCarState, type CarState } from '../src/physics/CarPhysics';
import { collideCar } from '../src/physics/Collision';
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

describe('collideCar', () => {
  // wall across +Z in front of the car: z = 3 … 4
  const wall: Obb = { x: 0, z: 3.5, heading: 0, length: 1, width: 20 };

  it('pushes the car out, reflects the normal speed with restitution and reports the impact', () => {
    const s = car(0, 3 - TUNING.CAR_LENGTH / 2 + 0.05, 0, 0, 10); // nose 5 cm into the wall
    const impact = collideCar(s, [wall], TUNING);
    expect(impact).toBeCloseTo(10, 9);
    expect(s.z + TUNING.CAR_LENGTH / 2).toBeCloseTo(3, 9);
    expect(s.vz).toBeCloseTo(-10 * TUNING.COLLISION_RESTITUTION, 9);
    expect(impact).toBeGreaterThan(TUNING.CONTACT_SPEED);
  });

  it('a hard glancing hit scrubs tangential speed; a gentle touch barely does', () => {
    const hard = car(0, 3 - TUNING.CAR_LENGTH / 2 + 0.01, 0, 5, 3);
    collideCar(hard, [wall], TUNING);
    expect(hard.vx).toBeCloseTo(5 * TUNING.COLLISION_FRICTION, 9);
    const soft = car(0, 3 - TUNING.CAR_LENGTH / 2 + 0.01, 0, 5, 0.1);
    const impact = collideCar(soft, [wall], TUNING);
    expect(impact).toBeLessThan(TUNING.CONTACT_SPEED);
    expect(soft.vx).toBeGreaterThan(4.9);
  });

  it('does nothing when clear of every box, and does not pull a separating car back', () => {
    const s = car(0, 0, 0, 0, 10);
    expect(collideCar(s, [wall], TUNING)).toBe(0);
    expect(s.z).toBe(0);
    expect(s.vz).toBe(10);
    const leaving = car(0, 3 - TUNING.CAR_LENGTH / 2 + 0.02, 0, 0, -2);
    expect(collideCar(leaving, [wall], TUNING)).toBe(0);
    expect(leaving.vz).toBe(-2);
    expect(leaving.z + TUNING.CAR_LENGTH / 2).toBeCloseTo(3, 9);
  });

  it('a sideways-sliding car stops against a parked car side-on', () => {
    // car rotated 90° (nose −X) sliding +Z into a parked car lying along X
    const parked: Obb = { x: 0, z: 3, heading: Math.PI / 2, length: 4.2, width: 1.8 };
    const s = car(0, 3 - 1.8 + 0.05, -Math.PI / 2, 0, 4);
    const impact = collideCar(s, [parked], TUNING);
    expect(impact).toBeCloseTo(4, 9);
    expect(s.z).toBeCloseTo(3 - 1.8, 9);
  });
});
