// City around the elevated highway (SPEC 8.5). Pure TS (no Three.js) → unit-tested.
// Front row: buildings facing the ground-level street under the deck, outside the corridor
// (CORRIDOR_HALF from every centre-line sample). Back row: towers behind them. Skyline: low-detail
// scatter far from the course. Everything is deterministic from scenery.seed and tagged with the
// render chunk (floor(s / CHUNK_LENGTH)) it belongs to.
import { HIGHWAY_CITY } from '../../config/highwayCity';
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

export type BuildingRow = 'front' | 'back' | 'skyline';

export interface HighwayBuilding extends BuildingLot {
  row: BuildingRow;
  /** Track arc length this building belongs to. */
  s: number;
  chunk: number;
}

export interface HighwayCityLayout {
  buildings: HighwayBuilding[];
  chunkCount: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export type HighwayCityConfig = typeof HIGHWAY_CITY;

export interface HighwayScenery {
  seed: number;
  frontDensity: number; // 0..1 (1 − plaza share)
}

/** Procedural sizes when no GLB catalogue is available. */
const FALLBACK = {
  front: { w: [10, 22], d: [12, 20], h: [9, 31] },
  back: { w: [12, 16], d: [12, 16], h: [30, 60] },
  skyline: { w: [20, 40], d: [20, 40], h: [30, 110] },
} as const;
const PALETTE_SIZE = 7;
const CORRIDOR_EPS = 0.5; // m: extra clearance kept by the generator
const FRONT_RETRIES = 2;
const SKIP_STEP = 4; // m along the street after a rejected lot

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

export function generateHighwayCity(
  track: Track,
  scenery: HighwayScenery,
  catalog: CityCatalog | null,
  cfg: HighwayCityConfig = HIGHWAY_CITY,
  chunkLength = TRACK.CHUNK_LENGTH,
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

  const buildings: HighwayBuilding[] = [];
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
  const tryPlace = (b: HighwayBuilding, clearance: number): boolean => {
    if (nearLine(b, clearance)) return false;
    const poly = rectPolygon(b);
    if (overlapsPlaced(b, poly)) return false;
    const e = rectRadius(b);
    placedGrid.add(b.x - e, b.z - e, b.x + e, b.z + e, polys.length);
    polys.push(poly);
    buildings.push(b);
    return true;
  };
  const footprint = (row: BuildingRow): ModelFootprint => {
    const list = catalog ? catalog[row] : [];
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
      let best = Infinity;
      let bk = 0;
      for (let k = 0; k < count; k += 4) {
        const d2 = (track.x[k] - x) ** 2 + (track.z[k] - z) ** 2;
        if (d2 < best) {
          best = d2;
          bk = k;
        }
      }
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

  return { buildings, chunkCount, bounds: { minX, maxX, minZ, maxZ } };
}
