// City around the elevated highway (SPEC 8.5). Pure TS (no Three.js) → unit-tested.
// Front row: buildings facing the ground-level street under the deck, outside the corridor
// (CORRIDOR_HALF from every centre-line sample). Back row: towers behind them. Mid rows: two more
// rows of Kenney buildings further out. Skyline: low-detail scatter far from the course.
// Silhouettes: procedural towers (InstancedMesh) out to the far plane. Sea: a waterfront beyond the
// course side the track hugs most; nothing is placed on it. Everything is deterministic from
// scenery.seed; Kenney buildings are tagged with the render chunk (floor(s / CHUNK_LENGTH)).
import { HIGHWAY_CITY, SILHOUETTE } from '../../config/highwayCity';
import { TRACK } from '../../config/track';
import type { Polygon } from '../../physics/math2d';
import { createTrackPoint, type Track } from '../../physics/track/Track';
import {
  mulberry32,
  pick,
  pointRectDistance,
  polygonsOverlap,
  range,
  rectPolygon,
  yawToward,
  type BuildingLot,
  type CityCatalog,
  type ModelFootprint,
  type Rect,
} from './layoutUtils';

export type BuildingRow = 'front' | 'back' | 'mid' | 'skyline';

export interface HighwayBuilding extends BuildingLot {
  row: BuildingRow;
  /** Track arc length this building belongs to. */
  s: number;
  chunk: number;
}

/** Far skyline tower (rendered instanced per prototype). Rect: w along local X, l along local Z. */
export interface SilhouetteTower extends Rect {
  h: number;
  /** Index into SILHOUETTE.PROTOTYPES. */
  proto: number;
  /** Index into PALETTE.towerTints. */
  tint: number;
}

export type SeaSide = 'minX' | 'maxX' | 'minZ' | 'maxZ';

/** Axis-aligned water area; `quay` is the coordinate of its edge facing the course. */
export interface SeaArea {
  side: SeaSide;
  quay: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface HighwayCityLayout {
  buildings: HighwayBuilding[];
  towers: SilhouetteTower[];
  sea: SeaArea | null;
  chunkCount: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export type HighwayCityConfig = typeof HIGHWAY_CITY;
export type SilhouetteConfig = typeof SILHOUETTE;

export interface HighwayScenery {
  seed: number;
  frontDensity: number; // 0..1 (1 − plaza share)
}

/** Procedural sizes when no GLB catalogue is available. */
const FALLBACK = {
  front: { w: [10, 22], d: [12, 20], h: [9, 31] },
  back: { w: [12, 16], d: [12, 16], h: [30, 60] },
  mid: { w: [12, 24], d: [12, 22], h: [14, 55] },
  skyline: { w: [20, 40], d: [20, 40], h: [30, 110] },
} as const;
const PALETTE_SIZE = 7;
const CORRIDOR_EPS = 0.5; // m: extra clearance kept by the generator
const FRONT_RETRIES = 2;
const SKIP_STEP = 4; // m along the street after a rejected lot
const TOWER_TINTS = 6; // PALETTE.towerTints length
const LINE_STRIDE = 4; // centre-line samples per nearest-distance probe (far scenery)
const MID_ROW_SLACK = 4; // m: a mid-row lot may come this much closer to another part of the line

/** Uniform grid over centre-line samples / placed rectangles. */
class Grid<T> {
  private cells = new Map<number, T[]>();
  constructor(private size: number) {}
  private key(ix: number, iz: number): number {
    return (ix + 4096) * 8192 + (iz + 4096);
  }
  add(minX: number, minZ: number, maxX: number, maxZ: number, v: T): void {
    const s = this.size;
    for (let ix = Math.floor(minX / s); ix <= Math.floor(maxX / s); ix++) {
      for (let iz = Math.floor(minZ / s); iz <= Math.floor(maxZ / s); iz++) {
        const k = this.key(ix, iz);
        const list = this.cells.get(k);
        if (list) list.push(v);
        else this.cells.set(k, [v]);
      }
    }
  }
  query(minX: number, minZ: number, maxX: number, maxZ: number, fn: (v: T) => boolean): boolean {
    const s = this.size;
    for (let ix = Math.floor(minX / s); ix <= Math.floor(maxX / s); ix++) {
      for (let iz = Math.floor(minZ / s); iz <= Math.floor(maxZ / s); iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (list) for (const v of list) if (fn(v)) return true;
      }
    }
    return false;
  }
}

function rectRadius(r: Rect): number {
  return Math.hypot(r.w, r.l) / 2;
}

/** Distance from a point to an axis-aligned sea rectangle (0 inside). */
export function seaDistance(sea: SeaArea | null, x: number, z: number): number {
  if (!sea) return Infinity;
  const dx = Math.max(sea.minX - x, 0, x - sea.maxX);
  const dz = Math.max(sea.minZ - z, 0, z - sea.maxZ);
  return Math.hypot(dx, dz);
}

/** Sea beyond the bounds edge with the most centre-line samples within SEA_PROBE (a bayside drive). */
export function planSea(
  track: Track,
  bounds: HighwayCityLayout['bounds'],
  cfg: HighwayCityConfig = HIGHWAY_CITY,
): SeaArea {
  const sides: SeaSide[] = ['maxX', 'minX', 'maxZ', 'minZ'];
  const counts = [0, 0, 0, 0];
  for (let k = 0; k < track.x.length; k++) {
    const x = track.x[k];
    const z = track.z[k];
    if (bounds.maxX - x < cfg.SEA_PROBE) counts[0]++;
    if (x - bounds.minX < cfg.SEA_PROBE) counts[1]++;
    if (bounds.maxZ - z < cfg.SEA_PROBE) counts[2]++;
    if (z - bounds.minZ < cfg.SEA_PROBE) counts[3]++;
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (counts[i] > counts[best]) best = i;
  const side = sides[best];
  const o = cfg.SEA_OFFSET;
  const span = cfg.SEA_SPAN;
  const xs = { minX: bounds.minX - span, maxX: bounds.maxX + span };
  const zs = { minZ: bounds.minZ - span, maxZ: bounds.maxZ + span };
  switch (side) {
    case 'maxX': {
      const q = bounds.maxX + o;
      return { side, quay: q, minX: q, maxX: q + cfg.SEA_WIDTH, ...zs };
    }
    case 'minX': {
      const q = bounds.minX - o;
      return { side, quay: q, minX: q - cfg.SEA_WIDTH, maxX: q, ...zs };
    }
    case 'maxZ': {
      const q = bounds.maxZ + o;
      return { side, quay: q, minZ: q, maxZ: q + cfg.SEA_WIDTH, ...xs };
    }
    default: {
      const q = bounds.minZ - o;
      return { side, quay: q, minZ: q - cfg.SEA_WIDTH, maxZ: q, ...xs };
    }
  }
}

function weighted(rnd: () => number, w: readonly number[]): number {
  let sum = 0;
  for (const v of w) sum += v;
  let r = rnd() * sum;
  for (let i = 0; i < w.length; i++) {
    r -= w[i];
    if (r < 0) return i;
  }
  return w.length - 1;
}

export function generateHighwayCity(
  track: Track,
  scenery: HighwayScenery,
  catalog: CityCatalog | null,
  cfg: HighwayCityConfig = HIGHWAY_CITY,
  chunkLength = TRACK.CHUNK_LENGTH,
  sil: SilhouetteConfig = SILHOUETTE,
): HighwayCityLayout {
  const rnd = mulberry32(scenery.seed * 7919 + 17);
  const L = track.length;
  const chunkCount = Math.max(1, Math.ceil(L / chunkLength - 1e-9));
  const chunkOf = (s: number) => Math.min(chunkCount - 1, Math.max(0, Math.floor(track.wrapS(s) / chunkLength)));
  const count = track.x.length;

  // centre-line samples → grid
  const lineGrid = new Grid<number>(32);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let k = 0; k < count; k++) {
    const x = track.x[k];
    const z = track.z[k];
    lineGrid.add(x, z, x, z, k);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }

  const bounds = { minX, maxX, minZ, maxZ };
  const sea = planSea(track, bounds, cfg);
  const offSea = (r: Rect) => seaDistance(sea, r.x, r.z) >= rectRadius(r) + cfg.QUAY_MARGIN;
  const lineDistance = (x: number, z: number) => {
    let best = Infinity;
    let bk = 0;
    for (let k = 0; k < count; k += LINE_STRIDE) {
      const d2 = (track.x[k] - x) ** 2 + (track.z[k] - z) ** 2;
      if (d2 < best) {
        best = d2;
        bk = k;
      }
    }
    return { dist: Math.sqrt(best), k: bk };
  };

  const buildings: HighwayBuilding[] = [];
  const towers: SilhouetteTower[] = [];
  const polys: Polygon[] = [];
  const placedGrid = new Grid<number>(64);

  const nearLine = (r: Rect, dist: number): boolean => {
    const e = rectRadius(r) + dist;
    return lineGrid.query(r.x - e, r.z - e, r.x + e, r.z + e, (k) => pointRectDistance(track.x[k], track.z[k], r) < dist);
  };
  const overlapsPlaced = (r: Rect, poly: Polygon): boolean => {
    const e = rectRadius(r);
    return placedGrid.query(r.x - e, r.z - e, r.x + e, r.z + e, (i) => polygonsOverlap(poly, polys[i]));
  };
  /** Register r unless it is near the line / on the sea / overlapping (grown by `grow` m). */
  const claim = (r: Rect, clearance: number, grow = 0): boolean => {
    if (!offSea(r)) return false;
    if (clearance > 0 && nearLine(r, clearance)) return false;
    const poly = rectPolygon(r, grow);
    if (overlapsPlaced(r, poly)) return false;
    const e = rectRadius(r) + grow;
    placedGrid.add(r.x - e, r.z - e, r.x + e, r.z + e, polys.length);
    polys.push(grow ? rectPolygon(r) : poly);
    return true;
  };
  const tryPlace = (b: HighwayBuilding, clearance: number): boolean => {
    if (!claim(b, clearance)) return false;
    buildings.push(b);
    return true;
  };
  const footprint = (row: BuildingRow): ModelFootprint => {
    const list = catalog ? (row === 'mid' ? [...catalog.front, ...catalog.back] : catalog[row]) : [];
    const m = pick(rnd, list);
    if (m) return m;
    const f = FALLBACK[row];
    return { id: '', w: range(rnd, f.w[0], f.w[1]), d: range(rnd, f.d[0], f.d[1]), h: range(rnd, f.h[0], f.h[1]) };
  };

  const p = createTrackPoint();
  const front = cfg.CORRIDOR_HALF + CORRIDOR_EPS;
  const plazaChance = Math.min(1, Math.max(0, 1 - scenery.frontDensity));

  /** Lot centred at arc length s, lateral centre d, facing the street (side = sign of d). */
  const lot = (s: number, side: -1 | 1, dCentre: number, fp: ModelFootprint, row: BuildingRow): HighwayBuilding => {
    track.sampleAt(s, p);
    const x = p.x - Math.cos(p.psi) * dCentre;
    const z = p.z + Math.sin(p.psi) * dCentre;
    return {
      x,
      z,
      w: fp.d, // across the street
      l: fp.w, // frontage along the street
      heading: p.psi,
      h: fp.h,
      color: Math.floor(rnd() * PALETTE_SIZE),
      face: yawToward(-side * -Math.cos(p.psi), -side * Math.sin(p.psi)),
      model: fp.id || undefined,
      row,
      s: track.wrapS(s),
      chunk: chunkOf(s),
    };
  };

  for (const side of [-1, 1] as const) {
    const dLine = side * front;
    let s = 0;
    while (s < L) {
      track.sampleAt(s, p);
      const stretch = Math.max(0.3, 1 + p.kappa * dLine); // offset-curve length per unit s
      if (rnd() < plazaChance) {
        s += range(rnd, 12, 24) / stretch;
        continue;
      }
      let placed: HighwayBuilding | null = null;
      for (let t = 0; t < FRONT_RETRIES && !placed; t++) {
        const fp = footprint('front');
        const sc = s + fp.w / 2 / stretch;
        if (track.closed ? false : sc > L) break;
        const b = lot(sc, side, side * (front + fp.d / 2), fp, 'front');
        if (tryPlace(b, cfg.CORRIDOR_HALF)) placed = b;
      }
      if (!placed) {
        s += SKIP_STEP / stretch;
        continue;
      }
      s += (placed.l + cfg.BUILDING_GAP) / stretch;
      // tower behind it
      if (rnd() < cfg.BACK_ROW_CHANCE) {
        const fp = footprint('back');
        const d = front + placed.w + cfg.ROW_GAP + fp.d / 2;
        tryPlace(lot(placed.s, side, side * d, fp, 'back'), cfg.CORRIDOR_HALF);
      }
    }
  }

  // middle-distance rows (2nd / 3rd row of the city block behind the street front)
  for (const side of [-1, 1] as const) {
    for (const d0 of cfg.MID_ROW_D) {
      const dLine = side * d0;
      let s = 0;
      while (s < L) {
        track.sampleAt(s, p);
        const stretch = Math.max(0.3, 1 + p.kappa * dLine);
        if (rnd() > cfg.MID_ROW_CHANCE) {
          s += range(rnd, cfg.MID_ROW_SKIP[0], cfg.MID_ROW_SKIP[1]) / stretch;
          continue;
        }
        const fp = footprint('mid');
        const sc = s + fp.w / 2 / stretch;
        if (!track.closed && sc > L) break;
        const b = lot(sc, side, side * (d0 + fp.d / 2), fp, 'mid');
        if (tryPlace(b, d0 - MID_ROW_SLACK)) {
          s += (b.l + range(rnd, cfg.MID_ROW_GAP[0], cfg.MID_ROW_GAP[1])) / stretch;
        } else {
          s += SKIP_STEP / stretch;
        }
      }
    }
  }

  // skyline scatter
  const sx0 = minX - cfg.SKYLINE_MARGIN;
  const sx1 = maxX + cfg.SKYLINE_MARGIN;
  const sz0 = minZ - cfg.SKYLINE_MARGIN;
  const sz1 = maxZ + cfg.SKYLINE_MARGIN;
  for (let i = 0; i < cfg.SKYLINE_COUNT; i++) {
    const fp = footprint('skyline');
    for (let t = 0; t < cfg.SKYLINE_TRIES; t++) {
      const x = range(rnd, sx0, sx1);
      const z = range(rnd, sz0, sz1);
      // nearest centre-line sample (chunk + facing)
      const bk = lineDistance(x, z).k;
      const face = yawToward(track.x[bk] - x, track.z[bk] - z); // model frontage axis = heading
      const b: HighwayBuilding = {
        x,
        z,
        w: fp.d,
        l: fp.w,
        heading: face,
        h: fp.h,
        color: Math.floor(rnd() * PALETTE_SIZE),
        face,
        model: fp.id || undefined,
        row: 'skyline',
        s: bk * track.ds,
        chunk: chunkOf(bk * track.ds),
      };
      if (tryPlace(b, cfg.SKYLINE_MIN_DIST)) break;
    }
  }

  // far silhouettes: uniform scatter + a few taller downtown clusters (own PRNG stream)
  const srnd = mulberry32(scenery.seed * 104729 + 3);
  const fx0 = minX - sil.MAX_DIST;
  const fx1 = maxX + sil.MAX_DIST;
  const fz0 = minZ - sil.MAX_DIST;
  const fz1 = maxZ + sil.MAX_DIST;
  const clusters: { x: number; z: number }[] = [];
  for (let t = 0; t < sil.CLUSTERS * 40 && clusters.length < sil.CLUSTERS; t++) {
    const x = range(srnd, fx0, fx1);
    const z = range(srnd, fz0, fz1);
    const { dist } = lineDistance(x, z);
    if (dist < sil.MIN_DIST + sil.CLUSTER_RADIUS * 0.3 || dist > sil.MAX_DIST - sil.CLUSTER_RADIUS * 0.3) continue;
    if (seaDistance(sea, x, z) < sil.CLUSTER_RADIUS) continue;
    if (clusters.some((c) => Math.hypot(c.x - x, c.z - z) < sil.CLUSTER_RADIUS * 2.5)) continue;
    clusters.push({ x, z });
  }
  for (let i = 0; i < sil.COUNT; i++) {
    for (let t = 0; t < sil.TRIES; t++) {
      const inCluster = clusters.length > 0 && srnd() < sil.CLUSTER_SHARE;
      let x: number;
      let z: number;
      if (inCluster) {
        const c = clusters[Math.floor(srnd() * clusters.length)];
        const a = srnd() * Math.PI * 2;
        const r = sil.CLUSTER_RADIUS * Math.sqrt(srnd());
        x = c.x + Math.cos(a) * r;
        z = c.z + Math.sin(a) * r;
      } else {
        x = range(srnd, fx0, fx1);
        z = range(srnd, fz0, fz1);
      }
      const proto = weighted(srnd, inCluster ? sil.CLUSTER_WEIGHTS : sil.WEIGHTS);
      const pr = sil.PROTOTYPES[proto];
      const j = () => 1 + sil.SCALE_JITTER * (2 * srnd() - 1);
      const tower: SilhouetteTower = {
        x,
        z,
        w: pr.w * j(),
        l: pr.d * j(),
        h: pr.h * j(),
        heading: srnd() * Math.PI,
        proto,
        tint: Math.floor(srnd() * TOWER_TINTS),
      };
      const { dist } = lineDistance(x, z);
      const reach = rectRadius(tower);
      if (dist - reach < sil.MIN_DIST || dist > sil.MAX_DIST) continue;
      if (claim(tower, 0, sil.GAP / 2)) {
        towers.push(tower);
        break;
      }
    }
  }

  return { buildings, towers, sea, chunkCount, bounds };
}
