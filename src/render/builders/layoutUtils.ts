// Generic layout helpers shared by the city generators (pure TS, no Three.js).
import { obbPolygon, type Polygon, type Vec2 } from '../../physics/math2d';

/** Oriented rectangle: w across (local X), l along (local Z). */
export interface Rect {
  x: number;
  z: number;
  w: number;
  l: number;
  heading: number;
}

export interface BuildingLot extends Rect {
  h: number;
  color: number; // palette index (procedural fallback)
  /** rotation.y that points local +X at the street (the building front). */
  face: number;
  /** Catalogue id of the model whose footprint this lot was sized for. */
  model?: string;
}

export interface PropPlacement {
  x: number;
  z: number;
  /** Base height (m). Omitted → the caller's default. */
  y?: number;
  /** rotation.y that points local +X in the facing direction (lamps: at the road). */
  rot: number;
  scale: number;
}

/** Model footprint in metres (w = frontage along model X, d = depth along model Z). */
export interface ModelFootprint {
  id: string;
  w: number;
  d: number;
  h: number;
}

export interface CityCatalog {
  front: ModelFootprint[];
  back: ModelFootprint[];
  skyline: ModelFootprint[];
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

export function rectPolygon(r: Rect, grow = 0): Polygon {
  return obbPolygon(r.x, r.z, r.heading, r.l + grow * 2, r.w + grow * 2);
}

/** rotation.y that points local +X along (dx, dz). */
export function yawToward(dx: number, dz: number): number {
  return Math.atan2(-dz, dx);
}

function project(poly: Polygon, ax: Vec2): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const d = p[0] * ax[0] + p[1] * ax[1];
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

/** SAT overlap test for convex polygons (touching edges do not count). */
export function polygonsOverlap(a: Polygon, b: Polygon): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const ax: Vec2 = [-(q[1] - p[1]), q[0] - p[0]];
      const [a0, a1] = project(a, ax);
      const [b0, b1] = project(b, ax);
      if (a1 <= b0 || b1 <= a0) return false;
    }
  }
  return true;
}

/** Distance from a point to an oriented rectangle (0 inside). */
export function pointRectDistance(px: number, pz: number, r: Rect): number {
  const fx = Math.sin(r.heading);
  const fz = Math.cos(r.heading);
  const dx = px - r.x;
  const dz = pz - r.z;
  const along = dx * fx + dz * fz;
  const across = -dx * fz + dz * fx;
  const ea = Math.max(0, Math.abs(along) - r.l / 2);
  const ec = Math.max(0, Math.abs(across) - r.w / 2);
  return Math.hypot(ea, ec);
}

export const range = (rnd: () => number, a: number, b: number) => a + (b - a) * rnd();

export const pick = <T>(rnd: () => number, list: readonly T[]): T | undefined =>
  list.length ? list[Math.floor(rnd() * list.length)] : undefined;
