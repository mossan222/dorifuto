// Car vs moving traffic boxes (SPEC 4.5): OBB push-out + an impulse split between the player and
// the (kinematic) traffic car. Pure TS, in-place, no allocation per step.
import type { Tuning } from '../config/tuning';
import { endDrift, type CarState } from './CarPhysics';
import { clamp01, obbContact, type Obb } from './math2d';

/** Traffic car box with its world velocity and lateral track offset d. */
export interface MovingObb extends Obb {
  vx: number;
  vz: number;
  d: number;
}

/** One real (penalised) contact. The traffic car receives −n·dT (n points from it to the player). */
export interface BoxHit {
  index: number; // index into the boxes array
  impact: number; // inbound relative normal speed (m/s)
  sev: number; // 0..1
  nx: number;
  nz: number;
  px: number; // contact point (player centre − n·half extent)
  pz: number;
  dT: number; // normal speed change given to the traffic car (m/s)
}

export function createBoxHit(): BoxHit {
  return { index: -1, impact: 0, sev: 0, nx: 0, nz: 0, px: 0, pz: 0, dT: 0 };
}

/** Player position across the track (d) and the track direction ψ at the player. */
export interface PlayerTrackPos {
  d: number;
  psi: number;
}

const carBox: Obb = { x: 0, z: 0, heading: 0, length: 0, width: 0 };

/**
 * Resolve overlaps with boxes[0..count). Ignored boxes (contact timer running) and soft touches
 * (impact < CONTACT_SPEED) only lose the inbound relative normal speed; real contacts get the
 * SPEC 4.5 impulse, friction, side / yaw kick and may cancel the drift. Hits are written to `out`
 * (grown if needed). Returns the number of real contacts. `touch(i)` is called for every
 * overlapping box, penalised or not (a touched car voids its near miss, SPEC 4.4).
 */
export function collideCarMoving(
  s: CarState,
  f: PlayerTrackPos,
  boxes: readonly MovingObb[],
  count: number,
  ignore: (i: number) => boolean,
  p: Tuning,
  out: BoxHit[],
  touch?: (i: number) => void,
): number {
  let hits = 0;
  carBox.length = p.CAR_LENGTH;
  carBox.width = p.CAR_WIDTH;
  const ntx = -Math.cos(f.psi); // track right normal at the player
  const ntz = Math.sin(f.psi);
  for (let i = 0; i < count; i++) {
    const b = boxes[i];
    carBox.x = s.x;
    carBox.z = s.z;
    carBox.heading = s.heading;
    const c = obbContact(carBox, b);
    if (!c) continue;
    touch?.(i);
    const nx = c.nx;
    const nz = c.nz;
    s.x += nx * c.depth;
    s.z += nz * c.depth;
    const rvx = s.vx - b.vx;
    const rvz = s.vz - b.vz;
    const vn = rvx * nx + rvz * nz;
    if (vn >= 0) continue; // already separating
    const impact = -vn;
    if (ignore(i) || impact < p.CONTACT_SPEED) {
      s.vx -= nx * vn;
      s.vz -= nz * vn;
      continue;
    }
    const sev = clamp01(impact / p.TRAFFIC_FULL_IMPACT);
    const J = (1 + p.TRAFFIC_RESTITUTION) * impact;
    const dT = Math.min(J * p.TRAFFIC_SHARE, p.TRAFFIC_BUMP_MAX_DV);
    const dP = J - dT; // dP + dT = J → relative normal speed ends at +e·impact (separating)
    s.vx += nx * dP;
    s.vz += nz * dP;
    const fr = p.TRAFFIC_FRICTION * sev;
    s.vx -= (rvx - vn * nx) * fr;
    s.vz -= (rvz - vn * nz) * fr;
    const dd = f.d - b.d;
    const side = dd > 0 ? 1 : dd < 0 ? -1 : Math.sign(s.steer);
    s.vx += ntx * side * p.TRAFFIC_SIDE_KICK * sev;
    s.vz += ntz * side * p.TRAFFIC_SIDE_KICK * sev;
    s.yawRate += side * p.TRAFFIC_YAW_KICK * sev;

    const fx = Math.sin(s.heading);
    const fz = Math.cos(s.heading);
    const half = (p.CAR_LENGTH / 2) * Math.abs(fx * nx + fz * nz) + (p.CAR_WIDTH / 2) * Math.abs(-fz * nx + fx * nz);
    if (hits >= out.length) out.push(createBoxHit());
    const h = out[hits++];
    h.index = i;
    h.impact = impact;
    h.sev = sev;
    h.nx = nx;
    h.nz = nz;
    h.px = s.x - nx * half;
    h.pz = s.z - nz * half;
    h.dT = dT;
    if (sev >= p.TRAFFIC_DRIFT_CANCEL_SEV) endDrift(s, 'cancel');
  }
  return hits;
}
