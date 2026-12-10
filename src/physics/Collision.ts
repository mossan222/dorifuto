// Car vs static obstacles (SPEC 2.4): OBB push-out + impulse. Pure TS, in-place.
import type { Tuning } from '../config/tuning';
import type { CarState } from './CarPhysics';
import { clamp01, obbContact, type Obb } from './math2d';

const carBox: Obb = { x: 0, z: 0, heading: 0, length: 0, width: 0 };

/**
 * Resolve every overlap of the car with `boxes` in place: push the car out along the minimum
 * translation axis, reflect the inbound normal speed with restitution and scrub tangential speed /
 * yaw in proportion to the impact. Returns the largest inbound impact speed (m/s) this step, 0 if none.
 */
export function collideCar(s: CarState, boxes: readonly Obb[], p: Tuning): number {
  let maxImpact = 0;
  carBox.length = p.CAR_LENGTH;
  carBox.width = p.CAR_WIDTH;
  for (const b of boxes) {
    carBox.x = s.x;
    carBox.z = s.z;
    carBox.heading = s.heading;
    const c = obbContact(carBox, b);
    if (!c) continue;
    s.x += c.nx * c.depth;
    s.z += c.nz * c.depth;
    const vN = s.vx * c.nx + s.vz * c.nz;
    if (vN >= 0) continue; // already separating
    const impact = -vN;
    // light touches barely scrub, impacts at CONTACT_SPEED or faster get the full friction
    const keep = 1 - (1 - p.COLLISION_FRICTION) * clamp01(impact / p.CONTACT_SPEED);
    const tx = (s.vx - vN * c.nx) * keep;
    const tz = (s.vz - vN * c.nz) * keep;
    const out = impact * p.COLLISION_RESTITUTION;
    s.vx = tx + c.nx * out;
    s.vz = tz + c.nz * out;
    s.yawRate *= keep;
    if (impact > maxImpact) maxImpact = impact;
  }
  return maxImpact;
}
