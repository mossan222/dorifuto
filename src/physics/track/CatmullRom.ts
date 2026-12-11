// Centripetal Catmull-Rom spline (SPEC 2.3). Same formula as THREE.CatmullRomCurve3('centripetal').
// With exact tangents (turtle paths, SPEC 2.3 v1.2) the segments become cubic Hermite curves through
// the same points: estimating the tangent from neighbours overshoots the curvature by ~1.5× where an
// arc meets a straight, exact tangents keep it at the data radius.
// Pure TS. Coefficients are precomputed per segment; evaluation does not allocate.

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Cubic coefficients c0 + c1·u + c2·u² + c3·u³ for one axis of one segment. */
function nonuniformCoeffs(
  x0: number,
  x1: number,
  x2: number,
  x3: number,
  dt0: number,
  dt1: number,
  dt2: number,
  out: Float64Array,
  o: number,
): void {
  let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
  let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
  t1 *= dt1;
  t2 *= dt1;
  out[o] = x1;
  out[o + 1] = t1;
  out[o + 2] = -3 * x1 + 3 * x2 - 2 * t1 - t2;
  out[o + 3] = 2 * x1 - 2 * x2 + t1 + t2;
}

/** Exact tangents per point (unit XZ direction, y = dy/ds) and arc length of each span (point i → i+1). */
export interface SplineTangents {
  dirs: readonly Vec3Like[];
  spans: readonly number[];
}

function hermiteCoeffs(x1: number, x2: number, t1: number, t2: number, out: Float64Array, o: number): void {
  out[o] = x1;
  out[o + 1] = t1;
  out[o + 2] = -3 * x1 + 3 * x2 - 2 * t1 - t2;
  out[o + 3] = 2 * x1 - 2 * x2 + t1 + t2;
}

export class CatmullRom {
  readonly closed: boolean;
  /** Number of spline segments (closed: n, open: n − 1). */
  readonly segmentCount: number;
  /** 12 coefficients per segment: x(4) y(4) z(4). */
  private readonly c: Float64Array;

  constructor(points: readonly Vec3Like[], closed: boolean, tangents?: SplineTangents) {
    const n = points.length;
    if (n < 2 || (closed && n < 3)) throw new Error('CatmullRom: not enough points');
    this.closed = closed;
    this.segmentCount = closed ? n : n - 1;
    this.c = new Float64Array(this.segmentCount * 12);

    const at = (i: number): Vec3Like => {
      if (closed) return points[((i % n) + n) % n];
      if (i < 0) {
        const a = points[0];
        const b = points[1];
        return { x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z };
      }
      if (i >= n) {
        const a = points[n - 1];
        const b = points[n - 2];
        return { x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z };
      }
      return points[i];
    };
    const dist2 = (a: Vec3Like, b: Vec3Like): number => {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      return dx * dx + dy * dy + dz * dz;
    };

    if (tangents) {
      const { dirs, spans } = tangents;
      if (dirs.length !== n || spans.length < this.segmentCount) throw new Error('CatmullRom: tangent count mismatch');
      for (let i = 0; i < this.segmentCount; i++) {
        const j = (i + 1) % n;
        const a = points[i];
        const b = points[j];
        const ta = dirs[i];
        const tb = dirs[j];
        // tangent magnitude = span arc length (a circle span of φ: 4R·tan(φ/4) ≈ Rφ, 0.25% off at 20°)
        const len = spans[i];
        const o = i * 12;
        hermiteCoeffs(a.x, b.x, ta.x * len, tb.x * len, this.c, o);
        hermiteCoeffs(a.y, b.y, ta.y * len, tb.y * len, this.c, o + 4);
        hermiteCoeffs(a.z, b.z, ta.z * len, tb.z * len, this.c, o + 8);
      }
      return;
    }

    for (let i = 0; i < this.segmentCount; i++) {
      const p0 = at(i - 1);
      const p1 = at(i);
      const p2 = at(i + 1);
      const p3 = at(i + 2);
      let dt0 = Math.pow(dist2(p0, p1), 0.25);
      let dt1 = Math.pow(dist2(p1, p2), 0.25);
      let dt2 = Math.pow(dist2(p2, p3), 0.25);
      if (dt1 < 1e-4) dt1 = 1.0;
      if (dt0 < 1e-4) dt0 = dt1;
      if (dt2 < 1e-4) dt2 = dt1;
      const o = i * 12;
      nonuniformCoeffs(p0.x, p1.x, p2.x, p3.x, dt0, dt1, dt2, this.c, o);
      nonuniformCoeffs(p0.y, p1.y, p2.y, p3.y, dt0, dt1, dt2, this.c, o + 4);
      nonuniformCoeffs(p0.z, p1.z, p2.z, p3.z, dt0, dt1, dt2, this.c, o + 8);
    }
  }

  /** Evaluate segment `seg` (0..segmentCount−1) at local parameter u ∈ [0, 1]. */
  evalSegment<T extends Vec3Like>(seg: number, u: number, out: T): T {
    const c = this.c;
    const o = seg * 12;
    const u2 = u * u;
    const u3 = u2 * u;
    out.x = c[o] + c[o + 1] * u + c[o + 2] * u2 + c[o + 3] * u3;
    out.y = c[o + 4] + c[o + 5] * u + c[o + 6] * u2 + c[o + 7] * u3;
    out.z = c[o + 8] + c[o + 9] * u + c[o + 10] * u2 + c[o + 11] * u3;
    return out;
  }

  /** Evaluate the XZ position only (no y), for arc-length tables. */
  evalXZ(seg: number, u: number, out: { x: number; z: number }): void {
    const c = this.c;
    const o = seg * 12;
    const u2 = u * u;
    const u3 = u2 * u;
    out.x = c[o] + c[o + 1] * u + c[o + 2] * u2 + c[o + 3] * u3;
    out.z = c[o + 8] + c[o + 9] * u + c[o + 10] * u2 + c[o + 11] * u3;
  }
}
