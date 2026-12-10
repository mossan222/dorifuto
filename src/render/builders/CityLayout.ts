// Procedural city layout from a StageDef (pure TS, no Three.js → unit-testable).
// Produces sidewalks, building blocks, trees, street lamps, guardrails and cones placed
// around the stage roads without overlapping roads, spots or obstacles.
import { forwardOf, obbPolygon, rightOf, type Polygon, type Vec2 } from '../../physics/math2d';
import type { RoadDef, StageDef } from '../../stages/StageTypes';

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
  color: number; // palette index
}

export interface PropPlacement {
  x: number;
  z: number;
  rot: number; // rotation.y
  scale: number;
}

export interface CityLayout {
  sidewalks: Rect[];
  buildings: BuildingLot[];
  trees: (PropPlacement & { kind: 0 | 1 })[];
  lamps: PropPlacement[];
  guardrails: PropPlacement[]; // one 4 m segment each, along local Z
  cones: PropPlacement[];
}

export const CITY = {
  sidewalkWidth: 3.0,
  sidewalkHeight: 0.12,
  sidewalkSegment: 2.0,
  treeSpacing: 10,
  lampSpacing: 20,
  guardrailLength: 4,
  guardrailRun: 3, // segments per run
  guardrailGap: 2, // segments skipped between runs
  buildingSetback: 2.5,
  frontage: [7, 13] as [number, number],
  depth: [8, 14] as [number, number],
  floorHeight: 3.2,
  floorsRow1: [2, 4] as [number, number],
  floorsRow2: [4, 9] as [number, number],
  scatterCount: 70,
  scatterMargin: 70,
  paletteSize: 7,
};

// ---------- helpers ----------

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

/** SAT overlap test for convex polygons. */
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

function pointInRect(x: number, z: number, r: Rect, grow = 0): boolean {
  const [fx, fz] = forwardOf(r.heading);
  const [rx, rz] = rightOf(r.heading);
  const dx = x - r.x;
  const dz = z - r.z;
  return (
    Math.abs(dx * rx + dz * rz) <= r.w / 2 + grow && Math.abs(dx * fx + dz * fz) <= r.l / 2 + grow
  );
}

function roadRect(r: RoadDef): Rect {
  return { x: r.x, z: r.z, w: r.width, l: r.length, heading: r.heading };
}

const range = (rnd: () => number, [a, b]: [number, number]) => a + (b - a) * rnd();
const irange = (rnd: () => number, [a, b]: [number, number]) => Math.floor(a + (b - a + 1) * rnd());

// ---------- main ----------

export function generateCity(stage: StageDef, cfg = CITY): CityLayout {
  const rnd = mulberry32(stage.decor.seed * 9973 + 17);
  const out: CityLayout = { sidewalks: [], buildings: [], trees: [], lamps: [], guardrails: [], cones: [] };

  const roads = stage.roads.filter((r) => r.kind !== 'crosswalk');
  const crosswalks = stage.roads.filter((r) => r.kind === 'crosswalk');
  const roadRects = roads.map(roadRect);
  const sw = cfg.sidewalkWidth;

  // Areas nothing may overlap: roads (+ sidewalks), spots, obstacles.
  const blockers: Polygon[] = [
    ...roadRects.map((r) => rectPolygon(r, sw + 0.5)),
    ...[stage.spot, ...stage.dummySpots].map((s) =>
      rectPolygon({ x: s.x, z: s.z, w: s.width, l: s.length, heading: s.heading }, 1.5),
    ),
    ...stage.obstacles.map((o) => rectPolygon({ x: o.x, z: o.z, w: o.width, l: o.length, heading: o.heading }, 1.0)),
  ];
  const buildingPolys: Polygon[] = [];
  const free = (poly: Polygon) =>
    !blockers.some((b) => polygonsOverlap(poly, b)) && !buildingPolys.some((b) => polygonsOverlap(poly, b));
  const tryBuilding = (lot: BuildingLot): boolean => {
    const poly = rectPolygon(lot, 0.3);
    if (!free(poly)) return false;
    buildingPolys.push(poly);
    out.buildings.push(lot);
    return true;
  };
  const onOtherRoad = (x: number, z: number, self: number, grow = 0) =>
    roadRects.some((r, i) => i !== self && pointInRect(x, z, r, grow));
  const nearCrosswalk = (x: number, z: number, margin: number) =>
    crosswalks.some((c) => pointInRect(x, z, roadRect(c), margin));

  roads.forEach((road, ri) => {
    if (road.kind !== 'road') return;
    const [fx, fz] = forwardOf(road.heading);
    const [rx, rz] = rightOf(road.heading);
    const at = (across: number, along: number): Vec2 => [
      road.x + rx * across + fx * along,
      road.z + rz * across + fz * along,
    ];
    const hw = road.width / 2;
    const half = road.length / 2;

    for (const side of [-1, 1]) {
      // --- sidewalk segments (skipped where they would cross another road) ---
      const n = Math.max(1, Math.ceil(road.length / cfg.sidewalkSegment));
      const seg = road.length / n;
      for (let i = 0; i < n; i++) {
        const [x, z] = at(side * (hw + sw / 2), -half + seg * (i + 0.5));
        if (onOtherRoad(x, z, ri, 0.5)) continue;
        out.sidewalks.push({ x, z, w: sw, l: seg, heading: road.heading });
      }

      // --- trees on the building side of the sidewalk ---
      for (let s = -half + 4; s < half - 2; s += cfg.treeSpacing) {
        const [x, z] = at(side * (hw + sw - 0.75), s);
        if (onOtherRoad(x, z, ri, 1) || nearCrosswalk(x, z, 2.5)) continue;
        out.trees.push({ x, z, rot: rnd() * Math.PI * 2, scale: 0.8 + rnd() * 0.5, kind: rnd() < 0.5 ? 0 : 1 });
      }

      // --- street lamps at the curb, arm pointing over the road ---
      const lampS: number[] = [];
      for (let s = -half + 9; s < half - 2; s += cfg.lampSpacing) {
        const [x, z] = at(side * (hw + 0.4), s);
        if (onOtherRoad(x, z, ri, 1) || nearCrosswalk(x, z, 1.5)) continue;
        out.lamps.push({ x, z, rot: side > 0 ? road.heading : road.heading + Math.PI, scale: 1 });
        lampS.push(s);
      }

      // --- guardrail runs along the curb ---
      const gl = cfg.guardrailLength;
      const period = cfg.guardrailRun + cfg.guardrailGap;
      let k = 0;
      for (let s = -half + gl / 2 + 2; s < half - gl / 2; s += gl, k++) {
        if (k % period >= cfg.guardrailRun) continue;
        const [x, z] = at(side * (hw + 0.75), s);
        if (onOtherRoad(x, z, ri, 1.5) || nearCrosswalk(x, z, gl / 2 + 1)) continue;
        if (lampS.some((ls) => Math.abs(ls - s) < gl / 2 + 0.4)) continue;
        out.guardrails.push({ x, z, rot: road.heading, scale: 1 });
      }

      // --- building rows facing the road ---
      const rows: { floors: [number, number]; extra: number }[] = [
        { floors: cfg.floorsRow1, extra: 0 },
        { floors: cfg.floorsRow2, extra: cfg.depth[1] + 4 },
      ];
      for (const row of rows) {
        let s = -half - 10;
        while (s < half + 10) {
          const front = range(rnd, cfg.frontage);
          const depth = range(rnd, cfg.depth);
          const floors = irange(rnd, row.floors);
          const across = hw + sw + cfg.buildingSetback + row.extra + depth / 2;
          const [x, z] = at(side * across, s + front / 2);
          tryBuilding({
            x,
            z,
            w: depth,
            l: front,
            heading: road.heading,
            h: floors * cfg.floorHeight + 0.6,
            color: Math.floor(rnd() * cfg.paletteSize),
          });
          s += front + 0.8 + rnd() * 2.2;
        }
      }
    }
  });

  // --- obstacle buildings defined by the stage keep their own size ---
  // (rendered by the building builder, not added here)

  // --- skyline: scatter buildings around the play area ---
  const b = stage.bounds;
  const m = cfg.scatterMargin;
  const baseHeading = roads[0]?.heading ?? 0;
  for (let i = 0, placed = 0; i < cfg.scatterCount * 6 && placed < cfg.scatterCount; i++) {
    const x = b.minX - m + rnd() * (b.maxX - b.minX + 2 * m);
    const z = b.minZ - m + rnd() * (b.maxZ - b.minZ + 2 * m);
    const ok = tryBuilding({
      x,
      z,
      w: range(rnd, cfg.depth),
      l: range(rnd, cfg.frontage),
      heading: baseHeading,
      h: irange(rnd, cfg.floorsRow2) * cfg.floorHeight + 0.6,
      color: Math.floor(rnd() * cfg.paletteSize),
    });
    if (ok) placed++;
  }

  // --- cones from stage data ---
  for (const [x, z] of stage.decor.cones ?? []) {
    out.cones.push({ x, z, rot: rnd() * Math.PI, scale: 1 });
  }

  return out;
}
