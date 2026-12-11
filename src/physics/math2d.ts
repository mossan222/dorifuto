// 2D math on the XZ plane (see SPEC 0: forward = (sinθ, cosθ), right = (-cosθ, sinθ)).
// Pure TS, no Three.js dependency.

export type Vec2 = [number, number];
export type Polygon = Vec2[];

/** Position + heading on the XZ plane. */
export interface Pose2 {
  x: number;
  z: number;
  heading: number;
}

export const DEG = Math.PI / 180;
const TWO_PI = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

/** Deterministic PRNG (0 ≤ r < 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function smoothstep01(u: number): number {
  const t = clamp01(u);
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Wrap angle to (-π, π]. */
export function wrapPi(a: number): number {
  let r = a % TWO_PI;
  if (r <= -Math.PI) r += TWO_PI;
  else if (r > Math.PI) r -= TWO_PI;
  return r;
}

/** Interpolate angles along the shortest arc. */
export function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapPi(b - a) * t;
}

/** Move `v` toward 0 by `amount` (>= 0) without crossing zero. */
export function approachZero(v: number, amount: number): number {
  if (v > 0) return Math.max(0, v - amount);
  if (v < 0) return Math.min(0, v + amount);
  return 0;
}

export function forwardOf(heading: number): Vec2 {
  return [Math.sin(heading), Math.cos(heading)];
}

export function rightOf(heading: number): Vec2 {
  return [-Math.cos(heading), Math.sin(heading)];
}

export function dot(a: Vec2, b: Vec2): number {
  return a[0] * b[0] + a[1] * b[1];
}

/** Rotate vector by angle θ with the same convention as Three.js rotation.y. */
export function rotate(v: Vec2, theta: number): Vec2 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  // Ry: x' = x c + z s, z' = -x s + z c
  return [v[0] * c + v[1] * s, -v[0] * s + v[1] * c];
}

/**
 * Corners of an oriented rectangle centered at (cx, cz), facing `heading`.
 * Order: FL, FR, RL, RR (front-left, front-right, rear-left, rear-right).
 */
export function obbCorners(
  cx: number,
  cz: number,
  heading: number,
  length: number,
  width: number,
): [Vec2, Vec2, Vec2, Vec2] {
  const [fx, fz] = forwardOf(heading);
  const [rx, rz] = rightOf(heading);
  const hl = length / 2;
  const hw = width / 2;
  return [
    [cx + fx * hl - rx * hw, cz + fz * hl - rz * hw],
    [cx + fx * hl + rx * hw, cz + fz * hl + rz * hw],
    [cx - fx * hl - rx * hw, cz - fz * hl - rz * hw],
    [cx - fx * hl + rx * hw, cz - fz * hl + rz * hw],
  ];
}

/** Corners in polygon winding order (FL, FR, RR, RL). */
export function obbPolygon(
  cx: number,
  cz: number,
  heading: number,
  length: number,
  width: number,
): Polygon {
  const [fl, fr, rl, rr] = obbCorners(cx, cz, heading, length, width);
  return [fl, fr, rr, rl];
}

/** Absolute polygon area (shoelace formula). */
export function polygonArea(poly: Polygon): number {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

function signedArea(poly: Polygon): number {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/**
 * Sutherland–Hodgman: clip `subject` by convex polygon `clip`.
 * Works for either winding of `clip`.
 */
export function clipConvex(subject: Polygon, clip: Polygon): Polygon {
  const orient = signedArea(clip) >= 0 ? 1 : -1;
  let output: Polygon = subject.slice();
  for (let i = 0, n = clip.length; i < n && output.length > 0; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % n];
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    const side = (p: Vec2) => orient * (ex * (p[1] - a[1]) - ez * (p[0] - a[0]));
    const input = output;
    output = [];
    for (let j = 0, m = input.length; j < m; j++) {
      const cur = input[j];
      const prev = input[(j + m - 1) % m];
      const sc = side(cur);
      const sp = side(prev);
      if (sc >= 0) {
        if (sp < 0) output.push(intersect(prev, cur, sp, sc));
        output.push(cur);
      } else if (sp >= 0) {
        output.push(intersect(prev, cur, sp, sc));
      }
    }
  }
  return output;
}

function intersect(p: Vec2, q: Vec2, sp: number, sq: number): Vec2 {
  const t = sp / (sp - sq);
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
}

/** Oriented box: `length` along its heading (local Z), `width` across (local X). */
export interface Obb {
  x: number;
  z: number;
  heading: number;
  length: number;
  width: number;
}

/** Minimum translation that pushes box A out of box B: unit normal (pointing B → A) and depth. */
export interface ObbContact {
  nx: number;
  nz: number;
  depth: number;
}

/** 2D SAT on the four box axes. Returns null when the boxes do not overlap (touching = no overlap). */
export function obbContact(a: Obb, b: Obb): ObbContact | null {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const afx = Math.sin(a.heading);
  const afz = Math.cos(a.heading);
  const bfx = Math.sin(b.heading);
  const bfz = Math.cos(b.heading);
  // forward (sinθ, cosθ) and right (-cosθ, sinθ) of each box
  const axes = [afx, afz, -afz, afx, bfx, bfz, -bfz, bfx];
  let best = Infinity;
  let nx = 0;
  let nz = 0;
  for (let i = 0; i < 8; i += 2) {
    const ux = axes[i];
    const uz = axes[i + 1];
    const ra = (a.length / 2) * Math.abs(afx * ux + afz * uz) + (a.width / 2) * Math.abs(-afz * ux + afx * uz);
    const rb = (b.length / 2) * Math.abs(bfx * ux + bfz * uz) + (b.width / 2) * Math.abs(-bfz * ux + bfx * uz);
    const dist = dx * ux + dz * uz;
    const overlap = ra + rb - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < best) {
      best = overlap;
      const sgn = dist >= 0 ? 1 : -1;
      nx = ux * sgn;
      nz = uz * sgn;
    }
  }
  return { nx, nz, depth: best };
}

/** Point-in-convex-polygon test (either winding). */
export function pointInConvex(p: Vec2, poly: Polygon): boolean {
  let sign = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (c !== 0) {
      const s = c > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
  }
  return true;
}
