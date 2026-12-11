// Turtle path → spline control points (SPEC 2.2). Pure TS.
import { TRACK, type TrackConfig } from '../../config/track';
import { DEG, wrapPi } from '../math2d';
import type { SplineTangents, Vec3Like } from './CatmullRom';

export type PathSeg =
  | { kind: 'straight'; length: number; rise?: number } // m, elevation change m
  | { kind: 'arc'; radius: number; angle: number; rise?: number }; // angle: deg, + = right turn

export interface PathOrigin {
  x: number;
  y: number;
  z: number;
  heading: number; // rad
}

export interface BuiltPath {
  /** Control points (lap: final duplicate removed → use as a closed spline). */
  points: Vec3Like[];
  /**
   * Exact turtle tangent at each point (unit XZ heading, y = dy/ds) and the Hermite tangent magnitude
   * of each span (≈ its arc length; arcs: 4R·tan(φ/4) so a span reproduces the circle). SPEC 2.3.
   */
  tangents: SplineTangents;
  closed: boolean;
  /** Turtle arc length at each segment boundary (length = path.length + 1). */
  segS: number[];
  /** Total turtle length. */
  length: number;
  end: PathOrigin;
  /** Cumulative heading change (rad, unwrapped; right turns negative). */
  yawTotal: number;
  /** Distance between the end pose and the origin (XZ+Y). */
  closureError: number;
}

export function segLength(seg: PathSeg): number {
  return seg.kind === 'straight' ? seg.length : seg.radius * Math.abs(seg.angle) * DEG;
}

function smoothstep(u: number): number {
  return u * u * (3 - 2 * u);
}

/** Pose after travelling fraction u ∈ [0,1] of `seg` from (x, z, psi). */
function advance(
  seg: PathSeg,
  x: number,
  z: number,
  psi: number,
  u: number,
  out: { x: number; z: number; psi: number },
): void {
  const fx = Math.sin(psi);
  const fz = Math.cos(psi);
  if (seg.kind === 'straight') {
    const l = seg.length * u;
    out.x = x + fx * l;
    out.z = z + fz * l;
    out.psi = psi;
    return;
  }
  const sgn = seg.angle >= 0 ? 1 : -1;
  const a = Math.abs(seg.angle) * DEG * u;
  const R = seg.radius;
  const rx = -fz; // right = (-cosψ, sinψ)
  const rz = fx;
  const sa = Math.sin(a);
  const ca = 1 - Math.cos(a);
  out.x = x + R * (fx * sa + sgn * rx * ca);
  out.z = z + R * (fz * sa + sgn * rz * ca);
  out.psi = psi - sgn * a;
}

/**
 * Integrate the turtle path into control points every CONTROL_SPACING m.
 * For `type === 'lap'` the end must return to the origin (error < LAP_CLOSURE_TOL, total yaw ±360°);
 * otherwise this throws.
 */
export function buildPath(
  origin: PathOrigin,
  path: readonly PathSeg[],
  type: 'sprint' | 'lap',
  cfg: TrackConfig = TRACK,
): BuiltPath {
  const points: Vec3Like[] = [{ x: origin.x, y: origin.y, z: origin.z }];
  const dirs: Vec3Like[] = [{ x: Math.sin(origin.heading), y: 0, z: Math.cos(origin.heading) }];
  const spans: number[] = [];
  const segS: number[] = [0];
  let x = origin.x;
  let y = origin.y;
  let z = origin.z;
  let psi = origin.heading;
  let s = 0;
  let yawTotal = 0;
  const tmp = { x: 0, z: 0, psi: 0 };

  for (const seg of path) {
    const len = segLength(seg);
    const rise = seg.rise ?? 0;
    const n = Math.max(1, Math.round(len / cfg.CONTROL_SPACING));
    const spanMag = seg.kind === 'arc' ? 4 * seg.radius * Math.tan(len / n / seg.radius / 4) : len / n;
    for (let j = 1; j <= n; j++) {
      const u = j / n;
      advance(seg, x, z, psi, u, tmp);
      points.push({ x: tmp.x, y: y + rise * smoothstep(u), z: tmp.z });
      // d/ds of rise·smoothstep(s/len) = rise·6u(1 − u)/len
      dirs.push({ x: Math.sin(tmp.psi), y: (rise * 6 * u * (1 - u)) / len, z: Math.cos(tmp.psi) });
      spans.push(spanMag);
    }
    advance(seg, x, z, psi, 1, tmp);
    x = tmp.x;
    z = tmp.z;
    yawTotal += seg.kind === 'arc' ? -seg.angle * DEG : 0;
    psi = tmp.psi;
    y += rise;
    s += len;
    segS.push(s);
  }

  const end: PathOrigin = { x, y, z, heading: wrapPi(psi) };
  const closureError = Math.hypot(x - origin.x, y - origin.y, z - origin.z);
  const closed = type === 'lap';
  if (closed) {
    const turns = Math.abs(yawTotal) / (2 * Math.PI);
    if (closureError >= cfg.LAP_CLOSURE_TOL || Math.abs(turns - 1) > 1e-6) {
      throw new Error(
        `buildPath: lap does not close (error ${closureError.toFixed(4)} m, yaw ${(yawTotal / DEG).toFixed(2)}°)`,
      );
    }
    points.pop(); // duplicate of the first point
    dirs.pop();
  }
  return { points, tangents: { dirs, spans }, closed, segS, length: s, end, yawTotal, closureError };
}
