// Touge roadside props placement (SPEC_TOUGE_COURSE 3.3): cedars, pines and rocks on the slopes beside the
// road. Pure TS, deterministic (mulberry32(seed)). Placement only — the shapes (procedural or GLB) are
// TougeProps' business, so swapping the models never moves a tree.
// Rules: within MAX_DIST of the centre line; never in the road corridor (wall line + CORRIDOR, any road
// part); not on cut faces steeper than MAX_SLOPE; not in the sight-line areas the terrain keeps clear;
// MIN_SPACING (and the kinds' footprints) between props. Pines favour the valley side.
import { TOUGE_PROPS } from '../../config/touge';
import { TOUGE_PROPS_CATALOG, type TougePropDef, type TougePropKind } from '../../config/tougeAssets';
import { mulberry32 } from '../../physics/math2d';
import type { Track } from '../../physics/track/Track';
import type { TougeTerrainLayout } from './TougeTerrainLayout';

export type TougePropsConfig = typeof TOUGE_PROPS;

export interface TougeProp {
  kind: TougePropKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Height in m (the shapes are unit height). */
  scale: number;
  /** Instancing group (GROUP_SIZE cells over the terrain grid). */
  group: number;
}

export interface TougePropsLayout {
  props: TougeProp[];
  groupsX: number;
  groupsZ: number;
}

const SALT = 0x70e6;

/** Spatial hash of points (x, z) with a value. */
class PointHash {
  private readonly cells = new Map<number, number[]>();
  constructor(private readonly size: number) {}
  private key(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }
  add(x: number, z: number, v: number): void {
    const k = this.key(Math.floor(x / this.size), Math.floor(z / this.size));
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = []));
    c.push(x, z, v);
  }
  /** Calls fn(x, z, v) for every point in the cells overlapping the square of half size r. */
  near(x: number, z: number, r: number, fn: (px: number, pz: number, v: number) => boolean | void): void {
    const i0 = Math.floor((x - r) / this.size);
    const i1 = Math.floor((x + r) / this.size);
    const j0 = Math.floor((z - r) / this.size);
    const j1 = Math.floor((z + r) / this.size);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const c = this.cells.get(this.key(i, j));
        if (!c) continue;
        for (let q = 0; q < c.length; q += 3) if (fn(c[q], c[q + 1], c[q + 2]) === true) return;
      }
    }
  }
}

/** Distance from (x, z) to the nearest wall line of any road part (negative inside the road), within r. */
function roadClearance(track: Track, roads: PointHash, x: number, z: number, r: number): number {
  let best = Infinity;
  roads.near(x, z, r, (px, pz, s) => {
    const half = Math.max(-track.wallLeft(s), track.wallRight(s));
    const d = Math.hypot(x - px, z - pz) - half;
    if (d < best) best = d;
  });
  return best;
}

export function generateTougeProps(
  track: Track,
  terrain: TougeTerrainLayout,
  seed: number,
  cfg: TougePropsConfig = TOUGE_PROPS,
  catalog: Record<TougePropKind, TougePropDef> = TOUGE_PROPS_CATALOG,
): TougePropsLayout {
  const rng = mulberry32((seed ^ SALT) >>> 0);
  const g = terrain.near;
  const gx0 = g.x0;
  const gz0 = g.z0;
  const groupsX = Math.max(1, Math.ceil(((g.nx - 1) * g.cell) / cfg.GROUP_SIZE));
  const groupsZ = Math.max(1, Math.ceil(((g.nz - 1) * g.cell) / cfg.GROUP_SIZE));
  const roads = new PointHash(8);
  for (let s = 0; s <= track.length; s += 2) {
    const k = Math.min(track.x.length - 1, Math.round(s / track.ds));
    roads.add(track.x[k], track.z[k], s);
  }
  const placed = new PointHash(4);
  const maxSlope = Math.tan((cfg.MAX_SLOPE * Math.PI) / 180);
  const props: TougeProp[] = [];
  const want = { tree: cfg.TREE_COUNT, rock: cfg.ROCK_COUNT };
  const total = want.tree + want.rock;
  let trees = 0;
  let rocks = 0;
  const n = track.x.length;
  for (let attempt = 0; attempt < total * cfg.TRIES && trees + rocks < total; attempt++) {
    const k = Math.floor(rng() * n);
    const side = rng() < 0.5 ? -1 : 1;
    const rLat = rng();
    const rAlong = rng();
    const rKind = rng();
    const rYaw = rng();
    const rSize = rng();
    const s = k * track.ds;
    const wall = side < 0 ? -track.wallLeft(s) : track.wallRight(s);
    const lo = wall + cfg.CORRIDOR;
    const lat = side * (lo + (cfg.MAX_DIST - lo) * Math.pow(rLat, 1.4)); // denser near the road
    const along = (rAlong - 0.5) * 6;
    const sp = Math.sin(track.psi[k]);
    const cp = Math.cos(track.psi[k]);
    const x = track.x[k] - cp * lat + sp * along;
    const z = track.z[k] + sp * lat + cp * along;
    if (terrain.tileOf(x, z) < 0) continue;
    // kind: rocks share the attempts in proportion, trees by side (pines lean to the valley)
    let kind: TougePropKind;
    if (rocks < want.rock && (trees >= want.tree || rKind < want.rock / total)) kind = 'rock';
    else if (trees < want.tree) {
      const valley = terrain.valleySide(s) === side;
      const pineShare = valley ? cfg.PINE_VALLEY_SHARE : 1 - cfg.PINE_VALLEY_SHARE * 1.5;
      kind = (rKind * 7.31) % 1 < pineShare ? 'pine' : 'cedar';
    } else continue;
    const def = catalog[kind];
    if (roadClearance(track, roads, x, z, cfg.CORRIDOR + 8) < cfg.CORRIDOR) continue;
    if (terrain.slopeAt(x, z) > maxSlope) continue;
    if (terrain.isClear(x, z)) continue;
    const minD = Math.max(cfg.MIN_SPACING, def.footprintR * 2);
    let tooClose = false;
    placed.near(x, z, minD, (px, pz) => {
      if (Math.hypot(x - px, z - pz) < minD) return (tooClose = true);
    });
    if (tooClose) continue;
    placed.add(x, z, 0);
    const h = (def.height[0] + (def.height[1] - def.height[0]) * rSize) * def.scale;
    const grp =
      Math.min(groupsX - 1, Math.max(0, Math.floor((x - gx0) / cfg.GROUP_SIZE))) +
      Math.min(groupsZ - 1, Math.max(0, Math.floor((z - gz0) / cfg.GROUP_SIZE))) * groupsX;
    props.push({ kind, x, y: terrain.heightAt(x, z) - (kind === 'rock' ? h * 0.25 : 0.2), z, yaw: rYaw * Math.PI * 2, scale: h, group: grp });
    if (kind === 'rock') rocks++;
    else trees++;
  }
  return { props, groupsX, groupsZ };
}
