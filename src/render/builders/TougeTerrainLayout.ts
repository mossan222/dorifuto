// Touge terrain height field (SPEC_TOUGE_COURSE 3.2). Pure TS (no three.js), deterministic per seed:
//  1. base mountain: least-squares plane through the centre line, its slope exaggerated, + value noise;
//  2. cut and fill: every road sample bounds the ground around it to [y_edge − FILL·Δ, y_edge + CUT·Δ']
//     (Δ = distance beyond the wall line; the cut slope starts one cell further out so that no grid
//     triangle can rise through the shoulder), the road corridor itself sits ROAD_SINK below the surface;
//     conflicting bounds of two road parts (switchbacks) go to the nearest one;
//  3. sight lines: the inside of each hairpin stays low, the band outside its outer wall barely rises;
//     the open side of a hazard section falls away (the course-out drops into the valley);
//  4. mountain / valley side of every road sample (higher base surface = mountain: retaining wall;
//     valley: guard rail);
//  5. near tiles (TILE_CELLS × CELL) within NEAR of the road + a coarse outer grid (FAR_CELL) that sinks
//     under the near tiles. heightAt(x, z) answers for the camera and the course-out fall.
import { TOUGE_TERRAIN } from '../../config/touge';
import type { HairpinInfo } from '../../gameplay/CourseRules';
import { clamp } from '../../physics/math2d';
import type { Track } from '../../physics/track/Track';

export type TougeTerrainConfig = typeof TOUGE_TERRAIN;

/** Regular grid of heights (row-major: index = i + j·nx, x = x0 + i·cell, z = z0 + j·cell). */
export interface HeightGrid {
  x0: number;
  z0: number;
  cell: number;
  nx: number;
  nz: number;
  h: Float32Array;
}

function hash2(ix: number, iz: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}

/** Smooth value noise in [−1, 1] with unit lattice spacing. */
export function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** Bilinear sample of a grid (clamped to its edges). */
export function sampleGrid(g: HeightGrid, x: number, z: number): number {
  const fx = clamp((x - g.x0) / g.cell, 0, g.nx - 1 - 1e-9);
  const fz = clamp((z - g.z0) / g.cell, 0, g.nz - 1 - 1e-9);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const k = i + j * g.nx;
  const h = g.h;
  return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + g.nx] * (1 - u) + h[k + g.nx + 1] * u) * v;
}

/**
 * Height of the drawn mesh over a grid (clamped to its edges): each cell is split along its (i+1, j)–(i, j+1)
 * diagonal into two triangles, exactly as TougeTerrain triangulates it.
 */
export function sampleMesh(g: HeightGrid, x: number, z: number): number {
  const fx = clamp((x - g.x0) / g.cell, 0, g.nx - 1 - 1e-9);
  const fz = clamp((z - g.z0) / g.cell, 0, g.nz - 1 - 1e-9);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const k = i + j * g.nx;
  const h = g.h;
  if (u + v <= 1) return h[k] + (h[k + 1] - h[k]) * u + (h[k + g.nx] - h[k]) * v;
  const e = h[k + g.nx + 1];
  return e + (h[k + g.nx] - e) * (1 - u) + (h[k + 1] - e) * (1 - v);
}

export interface TougeTerrainInput {
  track: Track;
  hairpins: readonly HairpinInfo[];
  seed: number;
}

export class TougeTerrainLayout {
  readonly cfg: TougeTerrainConfig;
  /** Near grid (CELL): covers every built tile. */
  readonly near: HeightGrid;
  /** Coarse outer grid (FAR_CELL), sunk under the built tiles. */
  readonly far: HeightGrid;
  readonly tilesX: number;
  readonly tilesZ: number;
  /** Indices (tx + tz·tilesX) of the near tiles that are built (within NEAR of the road). */
  readonly tiles: number[];
  private readonly built: Uint8Array;
  /** Near grid vertices kept low for sight lines (hairpin inside / outer band): no props there. */
  readonly clear: Uint8Array;
  /** Per track sample k (s = k·ds): −1 = valley on the left, +1 = valley on the right. */
  readonly valley: Int8Array;
  private readonly track: Track;
  private readonly seed: number;
  private readonly cx: number;
  private readonly cz: number;
  private readonly cy: number;
  private readonly gx: number;
  private readonly gz: number;

  constructor(input: TougeTerrainInput, cfg: TougeTerrainConfig = TOUGE_TERRAIN) {
    this.cfg = cfg;
    const t = input.track;
    this.track = t;
    this.seed = input.seed;
    const n = t.x.length;

    // 1. base plane (least squares through the centre line), slope × EXAGGERATION
    let mx = 0;
    let mz = 0;
    let my = 0;
    for (let k = 0; k < n; k++) {
      mx += t.x[k];
      mz += t.z[k];
      my += t.y[k];
    }
    mx /= n;
    mz /= n;
    my /= n;
    let sxx = 0;
    let sxz = 0;
    let szz = 0;
    let sxy = 0;
    let szy = 0;
    for (let k = 0; k < n; k++) {
      const dx = t.x[k] - mx;
      const dz = t.z[k] - mz;
      const dy = t.y[k] - my;
      sxx += dx * dx;
      sxz += dx * dz;
      szz += dz * dz;
      sxy += dx * dy;
      szy += dz * dy;
    }
    const det = sxx * szz - sxz * sxz || 1;
    this.gx = ((sxy * szz - szy * sxz) / det) * cfg.EXAGGERATION;
    this.gz = ((szy * sxx - sxy * sxz) / det) * cfg.EXAGGERATION;
    this.cx = mx;
    this.cz = mz;
    this.cy = my;

    // grid over the road bounds + NEAR, snapped to whole tiles
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < n; k++) {
      minX = Math.min(minX, t.x[k]);
      maxX = Math.max(maxX, t.x[k]);
      minZ = Math.min(minZ, t.z[k]);
      maxZ = Math.max(maxZ, t.z[k]);
    }
    const cell = cfg.CELL;
    const tile = cfg.TILE_CELLS * cell;
    const x0 = Math.floor((minX - cfg.NEAR) / tile) * tile;
    const z0 = Math.floor((minZ - cfg.NEAR) / tile) * tile;
    this.tilesX = Math.ceil((maxX + cfg.NEAR - x0) / tile);
    this.tilesZ = Math.ceil((maxZ + cfg.NEAR - z0) / tile);
    const nx = this.tilesX * cfg.TILE_CELLS + 1;
    const nz = this.tilesZ * cfg.TILE_CELLS + 1;
    const h = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[i + j * nx] = this.baseAt(x0 + i * cell, z0 + j * cell);
    this.near = { x0, z0, cell, nx, nz, h };

    // 2. + 3. road constraints
    const N = nx * nz;
    const lo = new Float32Array(N).fill(-Infinity);
    const hi = new Float32Array(N).fill(Infinity);
    const nLo = new Float32Array(N);
    const nHi = new Float32Array(N);
    const dLo = new Float32Array(N); // distance of the sample that set lo / hi (conflict blending)
    const dHi = new Float32Array(N);
    const nD = new Float32Array(N).fill(Infinity);
    const cap = new Float32Array(N).fill(Infinity);
    const hard = new Float32Array(N).fill(Infinity); // clear band: never above any nearby road − ROAD_SINK
    this.clear = new Uint8Array(N);
    const hpAt = (s: number) => input.hairpins.find((hp) => s >= hp.sStart && s <= hp.sEnd) ?? null;
    const reach = cfg.INFLUENCE;
    const r = Math.ceil(reach / cell);
    const step = Math.max(1, Math.round(cfg.SAMPLE_STEP / t.ds));
    for (let k = 0; k < n; k += step) {
      const s = k * t.ds;
      const px = t.x[k];
      const pz = t.z[k];
      const py = t.y[k];
      const sp = Math.sin(t.psi[k]);
      const cp = Math.cos(t.psi[k]);
      const sb = Math.sin(t.bank[k]);
      const wl = t.wallLeft(s);
      const wr = t.wallRight(s);
      const hp = hpAt(s);
      const hzL = this.hazardWeight(s, -1);
      const hzR = this.hazardWeight(s, 1);
      const outer = hp ? (hp.angle > 0 ? -1 : 1) : 0; // a right hairpin's outside is the left
      const ci = Math.round((px - x0) / cell);
      const cj = Math.round((pz - z0) / cell);
      for (let j = Math.max(0, cj - r); j <= Math.min(nz - 1, cj + r); j++) {
        const dz = z0 + j * cell - pz;
        for (let i = Math.max(0, ci - r); i <= Math.min(nx - 1, ci + r); i++) {
          const dx = x0 + i * cell - px;
          const d2 = dx * dx + dz * dz;
          if (d2 > reach * reach) continue;
          const dist = Math.sqrt(d2);
          const lat = -dx * cp + dz * sp; // + = right of the travel direction
          const side: -1 | 1 = lat < 0 ? -1 : 1;
          const wall = side < 0 ? -wl : wr;
          const yE = py - clamp(lat, wl, wr) * sb;
          const delta = dist - wall - cfg.EDGE_MARGIN;
          let l: number;
          let u: number;
          if (delta <= 0) {
            l = u = yE - cfg.ROAD_SINK;
          } else {
            // clear band (CLEAR_MARGIN beyond the corridor) stays ROAD_SINK under the road; the cut slope
            // starts one cell further out, so no grid triangle reaching over the road can rise through it
            l = yE - cfg.ROAD_SINK - cfg.FILL_SLOPE * delta;
            u = yE - cfg.ROAD_SINK + cfg.CUT_SLOPE * Math.max(0, delta - cfg.CLEAR_MARGIN - cell);
            if (delta <= cfg.CLEAR_MARGIN && u < hard[i + j * nx]) hard[i + j * nx] = u;
            const w = side < 0 ? hzL : hzR;
            if (w > 0 && Math.abs(lat) > wall) {
              // hazard: no rail on this side, a ravine falls away (the course-out drops into it); it climbs back
              // to the hillside beyond HAZARD_RAVINE and fades out over HAZARD_TAPER past the section ends
              const r0 = cfg.HAZARD_RAVINE;
              const depth = delta <= r0 ? cfg.HAZARD_DROP + cfg.FILL_SLOPE * delta : Math.max(0, cfg.HAZARD_DROP + cfg.FILL_SLOPE * r0 - cfg.CUT_SLOPE * (delta - r0));
              u = Math.min(u, yE - w * depth);
              l = Math.min(l, u);
            }
          }
          const g = i + j * nx;
          if (l > lo[g]) {
            lo[g] = l;
            dLo[g] = dist;
          }
          if (u < hi[g]) {
            hi[g] = u;
            dHi[g] = dist;
          }
          if (dist < nD[g]) {
            nD[g] = dist;
            nLo[g] = l;
            nHi[g] = u;
          }
          // sight line: the band outside a hairpin's outer wall stays near the road height (then the cut
          // slope resumes, so the band edge has no step)
          if (outer !== 0 && side === outer && delta > 0) {
            const c = yE + cfg.HAIRPIN_OUTER_CLEAR + cfg.CUT_SLOPE * Math.max(0, dist - wall - cfg.HAIRPIN_OUTER_BAND);
            if (c < cap[g]) cap[g] = c;
            if (dist - wall <= cfg.HAIRPIN_OUTER_BAND) this.clear[g] = 1;
          }
        }
      }
    }
    // sight line: the inside of every hairpin (disc around the arc centre) stays below its lowest point + clear
    for (const hp of input.hairpins) {
      const sMid = (hp.sStart + hp.sEnd) / 2;
      const km = Math.round(sMid / t.ds);
      const inner = hp.angle > 0 ? 1 : -1;
      const R = hp.minRadius;
      const ccx = t.x[km] - Math.cos(t.psi[km]) * inner * R;
      const ccz = t.z[km] + Math.sin(t.psi[km]) * inner * R;
      let yMin = Infinity;
      for (let s = hp.sStart; s <= hp.sEnd; s += t.ds) yMin = Math.min(yMin, t.y[Math.round(s / t.ds)]);
      const rad = R - t.halfWidth - 1;
      if (rad <= 0) continue;
      const c = yMin + cfg.HAIRPIN_INNER_CLEAR;
      const ci = Math.round((ccx - x0) / cell);
      const cj = Math.round((ccz - z0) / cell);
      // beyond the disc (where the hairpin opens between its legs) the cap climbs at the cut slope: no step
      const outer = rad + cfg.INFLUENCE;
      const rr = Math.ceil(outer / cell);
      for (let j = Math.max(0, cj - rr); j <= Math.min(nz - 1, cj + rr); j++) {
        for (let i = Math.max(0, ci - rr); i <= Math.min(nx - 1, ci + rr); i++) {
          const dc = Math.hypot(x0 + i * cell - ccx, z0 + j * cell - ccz);
          if (dc > outer) continue;
          const g = i + j * nx;
          const cc = c + cfg.CUT_SLOPE * Math.max(0, dc - rad);
          if (cc < cap[g]) cap[g] = cc;
          if (dc > rad) continue;
          this.clear[g] = 1;
        }
      }
    }
    for (let g = 0; g < N; g++) {
      const free = nD[g] === Infinity; // beyond every road's influence
      let y = h[g];
      if (!free && lo[g] <= hi[g]) y = clamp(y, lo[g], hi[g]);
      else if (!free && nLo[g] === nHi[g]) y = nLo[g]; // in a road corridor: exactly under that road
      else if (!free) y = (lo[g] * dHi[g] + hi[g] * dLo[g]) / (dLo[g] + dHi[g] || 1); // two road parts disagree: the nearer one weighs more (continuous)
      if (cap[g] < y) y = free ? cap[g] : Math.max(cap[g], nLo[g]); // never leave the nearest road floating
      if (nLo[g] !== nHi[g] && hard[g] < y) y = hard[g]; // beside a road (not in a corridor): always below it
      h[g] = y;
    }

    // which tiles are built: any centre-line sample within NEAR of the tile rectangle
    this.tiles = [];
    this.built = new Uint8Array(this.tilesX * this.tilesZ);
    for (let tz = 0; tz < this.tilesZ; tz++) {
      for (let tx = 0; tx < this.tilesX; tx++) {
        const ax = x0 + tx * tile;
        const az = z0 + tz * tile;
        let ok = false;
        for (let k = 0; k < n && !ok; k += 5) {
          const ddx = Math.max(ax - t.x[k], 0, t.x[k] - (ax + tile));
          const ddz = Math.max(az - t.z[k], 0, t.z[k] - (az + tile));
          if (ddx * ddx + ddz * ddz < cfg.NEAR * cfg.NEAR) ok = true;
        }
        if (ok) {
          this.built[tx + tz * this.tilesX] = 1;
          this.tiles.push(tx + tz * this.tilesX);
        }
      }
    }

    // 5. coarse outer grid: the base surface, sunk under the built tiles. A coarse vertex there takes the
    //    lowest near height within one coarse cell of it, so no coarse triangle (all inside that reach) can
    //    rise through the near surface or the road (a 30 m triangle would otherwise bridge over a hairpin)
    const fc = cfg.FAR_CELL;
    const nearMin = (x: number, z: number): number => {
      const ia = Math.max(0, Math.floor((x - fc - x0) / cell));
      const ib = Math.min(nx - 1, Math.ceil((x + fc - x0) / cell));
      const ja = Math.max(0, Math.floor((z - fc - z0) / cell));
      const jb = Math.min(nz - 1, Math.ceil((z + fc - z0) / cell));
      let m = Infinity;
      for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) m = Math.min(m, h[i + j * nx]);
      return m;
    };
    const fx0 = Math.floor((x0 - cfg.FAR_MARGIN) / fc) * fc;
    const fz0 = Math.floor((z0 - cfg.FAR_MARGIN) / fc) * fc;
    const fnx = Math.ceil((x0 + (nx - 1) * cell + cfg.FAR_MARGIN - fx0) / fc) + 1;
    const fnz = Math.ceil((z0 + (nz - 1) * cell + cfg.FAR_MARGIN - fz0) / fc) + 1;
    const fh = new Float32Array(fnx * fnz);
    for (let j = 0; j < fnz; j++) {
      for (let i = 0; i < fnx; i++) {
        const x = fx0 + i * fc;
        const z = fz0 + j * fc;
        fh[i + j * fnx] = this.tileOf(x, z) >= 0 ? nearMin(x, z) - cfg.FAR_SINK : this.baseAt(x, z);
      }
    }
    this.far = { x0: fx0, z0: fz0, cell: fc, nx: fnx, nz: fnz, h: fh };

    // 4. mountain / valley side per sample (base surface beside the walls), short flips smoothed out
    const valley = new Int8Array(n);
    for (let k = 0; k < n; k++) {
      const s = k * t.ds;
      const sp = Math.sin(t.psi[k]);
      const cp = Math.cos(t.psi[k]);
      const dl = t.wallLeft(s) - cfg.SIDE_PROBE;
      const dr = t.wallRight(s) + cfg.SIDE_PROBE;
      const yl = this.baseAt(t.x[k] - cp * dl, t.z[k] + sp * dl);
      const yr = this.baseAt(t.x[k] - cp * dr, t.z[k] + sp * dr);
      valley[k] = yr < yl ? 1 : -1;
    }
    const minRun = Math.round(cfg.SIDE_MIN_RUN / t.ds);
    for (let pass = 0; pass < 2; pass++) {
      let a = 0;
      while (a < n) {
        let b = a;
        while (b + 1 < n && valley[b + 1] === valley[a]) b++;
        if (b - a + 1 < minRun && (a > 0 || b < n - 1)) {
          const v = a > 0 ? valley[a - 1] : valley[b + 1];
          for (let k = a; k <= b; k++) valley[k] = v;
        }
        a = b + 1;
      }
    }
    // a hazard's open side is where the ground falls away (step 2): the valley
    for (const hz of t.hazards) {
      const v = hz.side === 'left' ? -1 : 1;
      for (let k = Math.max(0, Math.floor(hz.sStart / t.ds)); k <= Math.min(n - 1, Math.ceil(hz.sEnd / t.ds)); k++) valley[k] = v;
    }
    this.valley = valley;
  }

  /** 0..1: how much of the hazard ravine applies on `side` at s (1 inside a section, smoothstep to 0 over HAZARD_TAPER). */
  private hazardWeight(s: number, side: -1 | 1): number {
    let w = 0;
    for (const hz of this.track.hazards) {
      if ((hz.side === 'left' ? -1 : 1) !== side) continue;
      const out = s < hz.sStart ? hz.sStart - s : s > hz.sEnd ? s - hz.sEnd : 0;
      if (out >= this.cfg.HAZARD_TAPER) continue;
      const u = 1 - out / this.cfg.HAZARD_TAPER;
      w = Math.max(w, u * u * (3 - 2 * u));
    }
    return w;
  }

  /** Base mountain surface (no road): exaggerated plane + two octaves of value noise. */
  baseAt(x: number, z: number): number {
    const c = this.cfg;
    const w = c.NOISE_WAVELENGTH;
    const noise = valueNoise(x / w, z / w, this.seed) * c.NOISE_AMP + valueNoise(x / (w / 2), z / (w / 2), this.seed + 7) * c.NOISE_AMP * 0.4;
    return this.cy + this.gx * (x - this.cx) + this.gz * (z - this.cz) + noise;
  }

  /** Index of the built tile containing (x, z), −1 outside them. */
  tileOf(x: number, z: number): number {
    const tile = this.cfg.TILE_CELLS * this.cfg.CELL;
    const tx = Math.floor((x - this.near.x0) / tile);
    const tz = Math.floor((z - this.near.z0) / tile);
    if (tx < 0 || tz < 0 || tx >= this.tilesX || tz >= this.tilesZ) return -1;
    const id = tx + tz * this.tilesX;
    return this.built[id] ? id : -1;
  }

  /** Ground height at (x, z): the near tiles where built, else the coarse grid (the drawn triangles). */
  heightAt(x: number, z: number): number {
    return this.tileOf(x, z) >= 0 ? sampleMesh(this.near, x, z) : sampleMesh(this.far, x, z);
  }
  /** Ground slope (rise / run) at (x, z) on the near grid (finite differences over one cell). */
  slopeAt(x: number, z: number): number {
    const c = this.near.cell;
    const gx = (sampleGrid(this.near, x + c, z) - sampleGrid(this.near, x - c, z)) / (2 * c);
    const gz = (sampleGrid(this.near, x, z + c) - sampleGrid(this.near, x, z - c)) / (2 * c);
    return Math.hypot(gx, gz);
  }

  /** True when the nearest near-grid vertex is kept clear for a sight line. */
  isClear(x: number, z: number): boolean {
    const g = this.near;
    const i = Math.round((x - g.x0) / g.cell);
    const j = Math.round((z - g.z0) / g.cell);
    if (i < 0 || j < 0 || i >= g.nx || j >= g.nz) return false;
    return this.clear[i + j * g.nx] === 1;
  }

  /** Valley side at s: −1 left, +1 right. */
  valleySide(s: number): -1 | 1 {
    const k = clamp(Math.round(s / this.track.ds), 0, this.valley.length - 1);
    return this.valley[k] < 0 ? -1 : 1;
  }
}
