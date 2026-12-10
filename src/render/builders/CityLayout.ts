// Procedural city layout from a StageDef (pure TS, no Three.js → unit-testable).
// Produces sidewalks, building lots lined up flush behind the sidewalks (sized to the GLB
// footprints of an optional catalogue), a skyline scatter, and street furniture (traffic lights,
// signs, lamps, trees, café parasols, dumpsters, cones) that never overlaps roads, spots,
// obstacles or each other.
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
  color: number; // palette index (procedural fallback)
  /** rotation.y that points local +X at the street (the building front). */
  face: number;
  /** Catalogue id of the model whose footprint this lot was sized for. */
  model?: string;
}

export interface PropPlacement {
  x: number;
  z: number;
  /** rotation.y that points local +X in the facing direction (lamps: at the road). */
  rot: number;
  scale: number;
}

/** Model footprint in metres: w = frontage (model X), d = depth (model Z), h = height. */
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

export interface CityLayout {
  sidewalks: Rect[];
  buildings: BuildingLot[];
  trees: (PropPlacement & { kind: 0 | 1 })[];
  lamps: PropPlacement[];
  trafficLights: PropPlacement[];
  signs: PropPlacement[];
  parasols: PropPlacement[];
  dumpsters: PropPlacement[];
  cones: PropPlacement[];
}

export const CITY = {
  sidewalkWidth: 3.0,
  sidewalkHeight: 0.12,
  sidewalkSegment: 2.0,
  // street furniture: "inset" = distance from the curb line into the sidewalk, "radius" = keep-out
  treeSpacing: 10,
  treeStart: 4,
  treeInset: 1.6, // canopy (r ≈ 1.35 × scale) stays between the curb and the facades
  treeScale: [0.7, 1.0] as [number, number],
  treeRadius: 1.4,
  lampSpacing: 20,
  lampStart: 9,
  lampInset: 0.4,
  lampRadius: 0.8,
  trafficLightInset: 0.5,
  trafficLightGap: 0.8, // along the road beyond the crosswalk edge
  signLead: 14, // crossing-ahead warning sign this far before a crosswalk
  signInset: 0.45,
  poleRadius: 0.6, // traffic lights / signs
  parasolChance: 0.35, // per front-row building
  parasolInset: 1.2, // from the facade
  parasolSpacing: 2.6,
  parasolRadius: 1.1,
  dumpsterChance: 0.12,
  dumpsterInset: 0.8, // from the facade
  dumpsterRadius: 1.1,
  coneRadius: 0.4,
  // buildings
  buildingSetback: 0.05, // front face sits just behind the sidewalk
  buildingGap: 0.1, // between neighbours along the street
  buildingClearance: 0.02, // overlap-test margin
  rowGap: 0.5, // between the front row and the row behind it
  streetOverrun: 10, // rows continue this far past the road ends
  frontage: [7, 13] as [number, number], // procedural fallback sizes
  depth: [8, 14] as [number, number],
  floorHeight: 3.2,
  floorsRow1: [2, 4] as [number, number],
  floorsRow2: [4, 9] as [number, number],
  scatterCount: 220,
  scatterMargin: 120,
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
const pick = <T>(rnd: () => number, list: readonly T[]): T | undefined =>
  list.length ? list[Math.floor(rnd() * list.length)] : undefined;

/** One side of one road: local frame + what was placed along it. */
interface StreetSide {
  ri: number;
  road: RoadDef;
  side: -1 | 1; // +1 = right of the road heading
  hw: number;
  half: number;
  fwd: Vec2;
  at(across: number, along: number): Vec2;
  /** Crosswalks on this road: centre along the road and half extent along it. */
  crossings: { s: number; half: number }[];
  /** Front-row buildings: along-road span. */
  frontLots: { s0: number; s1: number }[];
}

// ---------- main ----------

export function generateCity(stage: StageDef, cfg = CITY, catalog?: CityCatalog): CityLayout {
  const rnd = mulberry32(stage.decor.seed * 9973 + 17);
  const out: CityLayout = {
    sidewalks: [],
    buildings: [],
    trees: [],
    lamps: [],
    trafficLights: [],
    signs: [],
    parasols: [],
    dumpsters: [],
    cones: [],
  };

  const roads = stage.roads.filter((r) => r.kind !== 'crosswalk');
  const crosswalks = stage.roads.filter((r) => r.kind === 'crosswalk');
  const roadRects = roads.map(roadRect);
  const sw = cfg.sidewalkWidth;

  // Areas no building may overlap: roads (+ sidewalks), spots, obstacles.
  const blockers: Polygon[] = [
    ...roadRects.map((r) => rectPolygon(r, sw)),
    ...[stage.spot, ...stage.dummySpots].map((s) =>
      rectPolygon({ x: s.x, z: s.z, w: s.width, l: s.length, heading: s.heading }, 1.5),
    ),
    ...stage.obstacles.map((o) => rectPolygon({ x: o.x, z: o.z, w: o.width, l: o.length, heading: o.heading }, 1.0)),
  ];
  // placed buildings with a bounding circle for a cheap pre-test before SAT
  const placed: { poly: Polygon; x: number; z: number; r: number }[] = [];
  const tryBuilding = (lot: BuildingLot): boolean => {
    const poly = rectPolygon(lot, cfg.buildingClearance);
    const r = Math.hypot(lot.w, lot.l) / 2 + cfg.buildingClearance;
    if (blockers.some((b) => polygonsOverlap(poly, b))) return false;
    if (placed.some((p) => Math.hypot(p.x - lot.x, p.z - lot.z) < p.r + r && polygonsOverlap(poly, p.poly))) return false;
    placed.push({ poly, x: lot.x, z: lot.z, r });
    out.buildings.push(lot);
    return true;
  };
  const onOtherRoad = (x: number, z: number, self: number, grow = 0) =>
    roadRects.some((r, i) => i !== self && pointInRect(x, z, r, grow));
  const nearCrosswalk = (x: number, z: number, margin: number) =>
    crosswalks.some((c) => pointInRect(x, z, roadRect(c), margin));

  // Street furniture keep-out circles.
  const taken: { x: number; z: number; r: number }[] = [];
  const fits = (x: number, z: number, r: number) => taken.every((t) => Math.hypot(t.x - x, t.z - z) >= t.r + r);
  const claim = (list: PropPlacement[], p: PropPlacement, r: number) => {
    taken.push({ x: p.x, z: p.z, r });
    list.push(p);
  };

  // A model (or a procedural size) for a lot; `avoid` keeps neighbours from repeating a model.
  const lotSize = (set: ModelFootprint[] | undefined, floors: [number, number], avoid?: string) => {
    const pool = set && set.length > 1 && avoid ? set.filter((f) => f.id !== avoid) : set;
    const fp = pool && pick(rnd, pool);
    if (fp) return { front: fp.w, depth: fp.d, h: fp.h, model: fp.id };
    return {
      front: range(rnd, cfg.frontage),
      depth: range(rnd, cfg.depth),
      h: irange(rnd, floors) * cfg.floorHeight + 0.6,
      model: undefined,
    };
  };
  const maxFrontDepth = catalog?.front.length ? Math.max(...catalog.front.map((f) => f.d)) : cfg.depth[1];

  const sides: StreetSide[] = [];
  roads.forEach((road, ri) => {
    if (road.kind !== 'road') return;
    const [fx, fz] = forwardOf(road.heading);
    const [rx, rz] = rightOf(road.heading);
    const hw = road.width / 2;
    const half = road.length / 2;
    const crossings = crosswalks.flatMap((c) => {
      const dx = c.x - road.x;
      const dz = c.z - road.z;
      const s = dx * fx + dz * fz;
      const lat = dx * rx + dz * rz;
      if (Math.abs(s) > half || Math.abs(lat) > hw) return [];
      const dh = c.heading - road.heading;
      return [{ s, half: Math.abs((c.length / 2) * Math.cos(dh)) + Math.abs((c.width / 2) * Math.sin(dh)) }];
    });
    for (const side of [-1, 1] as const) {
      sides.push({
        ri,
        road,
        side,
        hw,
        half,
        fwd: [fx, fz],
        at: (across, along) => [road.x + rx * across * side + fx * along, road.z + rz * across * side + fz * along],
        crossings,
        frontLots: [],
      });
    }
  });

  // --- 1. sidewalks + building rows flush behind them, fronts facing the road ---
  for (const st of sides) {
    const { road, hw, half } = st;
    const n = Math.max(1, Math.ceil(road.length / cfg.sidewalkSegment));
    const seg = road.length / n;
    for (let i = 0; i < n; i++) {
      const [x, z] = st.at(hw + sw / 2, -half + seg * (i + 0.5));
      if (onOtherRoad(x, z, st.ri, 0.5)) continue;
      out.sidewalks.push({ x, z, w: sw, l: seg, heading: road.heading });
    }

    const face = st.side > 0 ? road.heading : road.heading + Math.PI;
    const rows = [
      { set: catalog?.front, floors: cfg.floorsRow1, offset: 0, front: true },
      { set: catalog?.back, floors: cfg.floorsRow2, offset: maxFrontDepth + cfg.rowGap, front: false },
    ];
    for (const row of rows) {
      let s = -half - cfg.streetOverrun;
      let prev: string | undefined;
      while (s < half + cfg.streetOverrun) {
        const size = lotSize(row.set, row.floors, prev);
        prev = size.model;
        const across = hw + sw + cfg.buildingSetback + row.offset + size.depth / 2;
        const [x, z] = st.at(across, s + size.front / 2);
        const ok = tryBuilding({
          x,
          z,
          w: size.depth,
          l: size.front,
          heading: road.heading,
          h: size.h,
          color: Math.floor(rnd() * cfg.paletteSize),
          face,
          model: size.model,
        });
        if (ok && row.front) st.frontLots.push({ s0: s, s1: s + size.front });
        s += size.front + cfg.buildingGap;
      }
    }
  }

  // --- 2. stage cones first (fixed positions) ---
  for (const [x, z] of stage.decor.cones ?? []) {
    claim(out.cones, { x, z, rot: rnd() * Math.PI, scale: 1 }, cfg.coneRadius);
  }

  // --- 3. traffic lights + crossing-ahead signs (one per approach direction) ---
  // side -1 serves traffic moving +forward (signal beyond the crossing, sign before it), side +1 the
  // opposite direction; both face the approaching traffic.
  for (const st of sides) {
    const dir = -st.side; // +1: serves +forward traffic
    const faceRot = yawToward(-st.fwd[0] * dir, -st.fwd[1] * dir);
    for (const c of st.crossings) {
      const items: [PropPlacement[], number, number][] = [
        [out.trafficLights, cfg.trafficLightInset, c.s + dir * (c.half + cfg.trafficLightGap)],
        [out.signs, cfg.signInset, c.s - dir * (c.half + cfg.signLead)],
      ];
      for (const [list, inset, s] of items) {
        if (Math.abs(s) > st.half) continue;
        const [x, z] = st.at(st.hw + inset, s);
        if (onOtherRoad(x, z, st.ri, 1) || !fits(x, z, cfg.poleRadius)) continue;
        claim(list, { x, z, rot: faceRot, scale: 1 }, cfg.poleRadius);
      }
    }
  }

  // --- 4. street lamps at the curb (arm over the road), trees mid-sidewalk ---
  for (const st of sides) {
    const toRoad = st.side > 0 ? st.road.heading : st.road.heading + Math.PI;
    for (let s = -st.half + cfg.lampStart; s < st.half - 2; s += cfg.lampSpacing) {
      const [x, z] = st.at(st.hw + cfg.lampInset, s);
      if (onOtherRoad(x, z, st.ri, 1) || nearCrosswalk(x, z, 1.5) || !fits(x, z, cfg.lampRadius)) continue;
      claim(out.lamps, { x, z, rot: toRoad, scale: 1 }, cfg.lampRadius);
    }
    for (let s = -st.half + cfg.treeStart; s < st.half - 2; s += cfg.treeSpacing) {
      const [x, z] = st.at(st.hw + cfg.treeInset, s);
      const rot = rnd() * Math.PI * 2;
      const scale = range(rnd, cfg.treeScale);
      const kind = rnd() < 0.5 ? 0 : 1;
      if (onOtherRoad(x, z, st.ri, 1) || nearCrosswalk(x, z, 2.5) || !fits(x, z, cfg.treeRadius)) continue;
      taken.push({ x, z, r: cfg.treeRadius });
      out.trees.push({ x, z, rot, scale, kind });
    }
  }

  // --- 5. café parasols / dumpsters in front of some storefronts ---
  for (const st of sides) {
    const toRoad = st.side > 0 ? st.road.heading : st.road.heading + Math.PI;
    for (const lot of st.frontLots) {
      const roll = rnd();
      const mid = (lot.s0 + lot.s1) / 2;
      if (roll < cfg.parasolChance) {
        const count = lot.s1 - lot.s0 > 2 * cfg.parasolSpacing + 1 ? 2 : 1;
        for (let i = 0; i < count; i++) {
          const s = mid + (i - (count - 1) / 2) * cfg.parasolSpacing;
          if (Math.abs(s) > st.half - 1) continue;
          const [x, z] = st.at(st.hw + sw - cfg.parasolInset, s);
          if (onOtherRoad(x, z, st.ri, 1) || nearCrosswalk(x, z, 1) || !fits(x, z, cfg.parasolRadius)) continue;
          claim(out.parasols, { x, z, rot: rnd() * Math.PI * 2, scale: 1 }, cfg.parasolRadius);
        }
      } else if (roll < cfg.parasolChance + cfg.dumpsterChance) {
        const s = lot.s1 - 1.5;
        if (Math.abs(s) > st.half - 1) continue;
        const [x, z] = st.at(st.hw + sw - cfg.dumpsterInset, s);
        if (onOtherRoad(x, z, st.ri, 1) || nearCrosswalk(x, z, 1) || !fits(x, z, cfg.dumpsterRadius)) continue;
        claim(out.dumpsters, { x, z, rot: toRoad, scale: 1 }, cfg.dumpsterRadius);
      }
    }
  }

  // --- 6. skyline: scatter buildings around the play area ---
  const b = stage.bounds;
  const m = cfg.scatterMargin;
  const baseHeading = roads[0]?.heading ?? 0;
  for (let i = 0, placed = 0; i < cfg.scatterCount * 6 && placed < cfg.scatterCount; i++) {
    const x = b.minX - m + rnd() * (b.maxX - b.minX + 2 * m);
    const z = b.minZ - m + rnd() * (b.maxZ - b.minZ + 2 * m);
    const size = lotSize(catalog?.skyline, cfg.floorsRow2);
    const ok = tryBuilding({
      x,
      z,
      w: size.depth,
      l: size.front,
      heading: baseHeading,
      h: size.h,
      color: Math.floor(rnd() * cfg.paletteSize),
      face: baseHeading + (rnd() < 0.5 ? 0 : Math.PI),
      model: size.model,
    });
    if (ok) placed++;
  }

  return out;
}
