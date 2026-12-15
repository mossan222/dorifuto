// Touge terrain meshes (SPEC_TOUGE_COURSE 3.2): one mesh per built near tile (TILE_CELLS² cells) plus one
// coarse outer mesh, vertex coloured (grass / cut faces / rock, low-frequency variation), one shared Lambert
// material, no shadows. Tiles are returned with their bounding spheres for the fog culler.
import * as THREE from 'three';
import { TOUGE_TERRAIN } from '../../config/touge';
import type { Sphere } from './FogCull';
import { valueNoise, type HeightGrid, type TougeTerrainLayout } from './TougeTerrainLayout';

export interface TougeTerrainView {
  group: THREE.Group;
  /** Near tiles with their world bounding spheres (fog culling). */
  tiles: { mesh: THREE.Mesh; sphere: Sphere }[];
}

let material: THREE.MeshLambertMaterial | null = null;

const grass = new THREE.Color();
const grassDark = new THREE.Color();
const cut = new THREE.Color();
const frame = new THREE.Color();
const rock = new THREE.Color();
const tmp = new THREE.Color();

function colourAt(out: THREE.Color, x: number, y: number, z: number, slope: number, seed: number): void {
  const c = TOUGE_TERRAIN;
  const n = valueNoise(x / 40, z / 40, seed + 31) * 0.5 + 0.5;
  out.copy(grass).lerp(grassDark, n);
  if (slope > c.STEEP) {
    // concrete-framed cut slope: alternating bands by height, rock on the steepest parts
    const band = Math.floor(y / 4) % 2 === 0 ? cut : frame;
    tmp.copy(slope > c.STEEP * 1.8 ? rock : band);
    out.lerp(tmp, Math.min(1, (slope - c.STEEP) * 2));
  }
}

/** Indexed grid mesh over [i0, i0 + ni] × [j0, j0 + nj] of a height grid. */
function gridGeometry(g: HeightGrid, i0: number, j0: number, ni: number, nj: number, seed: number, sink = 0): THREE.BufferGeometry {
  const vx = ni + 1;
  const vz = nj + 1;
  const pos = new Float32Array(vx * vz * 3);
  const col = new Float32Array(vx * vz * 3);
  const c = new THREE.Color();
  const H = (i: number, j: number) => g.h[Math.min(g.nx - 1, Math.max(0, i)) + Math.min(g.nz - 1, Math.max(0, j)) * g.nx];
  for (let j = 0; j <= nj; j++) {
    for (let i = 0; i <= ni; i++) {
      const gi = i0 + i;
      const gj = j0 + j;
      const x = g.x0 + gi * g.cell;
      const z = g.z0 + gj * g.cell;
      const y = H(gi, gj) - sink;
      const sx = (H(gi + 1, gj) - H(gi - 1, gj)) / (2 * g.cell);
      const sz = (H(gi, gj + 1) - H(gi, gj - 1)) / (2 * g.cell);
      const v = i + j * vx;
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = z;
      colourAt(c, x, y, z, Math.hypot(sx, sz), seed);
      col[v * 3] = c.r;
      col[v * 3 + 1] = c.g;
      col[v * 3 + 2] = c.b;
    }
  }
  const idx = new (vx * vz > 65535 ? Uint32Array : Uint16Array)(ni * nj * 6);
  let q = 0;
  for (let j = 0; j < nj; j++) {
    for (let i = 0; i < ni; i++) {
      const a = i + j * vx;
      const b = a + 1;
      const d = a + vx;
      const e = d + 1;
      idx[q++] = a;
      idx[q++] = d;
      idx[q++] = b;
      idx[q++] = b;
      idx[q++] = d;
      idx[q++] = e;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function buildTougeTerrain(layout: TougeTerrainLayout, seed: number): TougeTerrainView {
  const c = TOUGE_TERRAIN;
  if (!material) {
    grass.set(c.GRASS);
    grassDark.set(c.GRASS_DARK);
    cut.set(c.CUT_FACE);
    frame.set(c.CUT_FRAME);
    rock.set(c.ROCK);
    material = new THREE.MeshLambertMaterial({ vertexColors: true });
  }
  const group = new THREE.Group();
  group.name = 'touge-terrain';
  const tiles: TougeTerrainView['tiles'] = [];
  const n = c.TILE_CELLS;
  for (const id of layout.tiles) {
    const tx = id % layout.tilesX;
    const tz = Math.floor(id / layout.tilesX);
    const geo = gridGeometry(layout.near, tx * n, tz * n, n, n, seed);
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `terrain-${tx}-${tz}`;
    group.add(mesh);
    const bs = geo.boundingSphere!;
    tiles.push({ mesh, sphere: { x: bs.center.x, y: bs.center.y, z: bs.center.z, r: bs.radius } });
  }
  const f = layout.far;
  const far = new THREE.Mesh(gridGeometry(f, 0, 0, f.nx - 1, f.nz - 1, seed), material);
  far.name = 'terrain-far';
  group.add(far);
  return { group, tiles };
}
