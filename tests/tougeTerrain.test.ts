// Touge terrain (SPEC_TOUGE_COURSE 3.2 / 6.1-4): the cut-and-fill height field around the moonridge road.
import { describe, expect, it } from 'vitest';
import { clearCamera } from '../src/camera/cameraClearance';
import { CAMERA } from '../src/config/camera';
import { TOUGE_TERRAIN } from '../src/config/touge';
import { getCourseById } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { courseTrack } from '../src/gameplay/RaceSim';
import { createTrackFrame, createTrackPoint } from '../src/physics/track/Track';
import { buildTougeTerrain } from '../src/render/builders/TougeTerrain';
import { sampleGrid, sampleMesh, TougeTerrainLayout } from '../src/render/builders/TougeTerrainLayout';

const c = getCourseById('moonridge')!;
const track = courseTrack(c);
const hps = findHairpins(c);
const layout = new TougeTerrainLayout({ track, hairpins: hps, seed: c.scenery.seed });
const cfg = TOUGE_TERRAIN;
const p = createTrackPoint();

/** World point at (s, d) on the road centre plane. */
function world(s: number, d: number) {
  track.sampleAt(s, p);
  return { x: p.x - Math.cos(p.psi) * d, z: p.z + Math.sin(p.psi) * d, y: p.y - d * Math.sin(p.bank), psi: p.psi };
}

describe('TougeTerrainLayout (moonridge)', () => {
  it('is deterministic for the same seed, different for another', () => {
    const again = new TougeTerrainLayout({ track, hairpins: hps, seed: c.scenery.seed });
    expect(again.near.h).toEqual(layout.near.h);
    expect(again.far.h).toEqual(layout.far.h);
    expect(Array.from(again.valley)).toEqual(Array.from(layout.valley));
    const other = new TougeTerrainLayout({ track, hairpins: hps, seed: c.scenery.seed + 1 });
    expect(other.near.h).not.toEqual(layout.near.h);
  });

  it('the ground never rises through the road: under the road and up to the wall line it stays below the surface', () => {
    let worst = -Infinity;
    for (let s = 0; s <= track.length; s += 3) {
      const wl = track.wallLeft(s);
      const wr = track.wallRight(s);
      for (const d of [wl, wl / 2, 0, wr / 2, wr]) {
        const w = world(s, d);
        worst = Math.max(worst, layout.heightAt(w.x, w.z) - w.y);
      }
    }
    // bilinear sampling of a 6 m grid on an 8 % grade: well below the surface everywhere
    expect(worst).toBeLessThan(0.05);
  });

  it('the drawn triangles (near tiles and the coarse mesh) stay ≥ 0.5 m under the road over the whole course, out to wall + 4 m', () => {
    let near = -Infinity;
    let far = -Infinity;
    let at = 0;
    for (let s = 0; s <= track.length; s += 1) {
      const wl = track.wallLeft(s);
      const wr = track.wallRight(s);
      for (let d = wl - 4; d <= wr + 4 + 1e-9; d += 0.25) {
        const w = world(s, Math.max(wl, Math.min(wr, d))); // beyond the wall: the road edge height
        track.sampleAt(s, p);
        const x = p.x - Math.cos(p.psi) * d;
        const z = p.z + Math.sin(p.psi) * d;
        const n = layout.heightAt(x, z) - w.y;
        if (n > near) {
          near = n;
          at = s;
        }
        far = Math.max(far, sampleMesh(layout.far, x, z) - w.y);
      }
    }
    expect(near, `worst at s ${at}`).toBeLessThanOrEqual(-0.5);
    expect(far).toBeLessThanOrEqual(-0.5);
  });

  it('heightAt follows the drawn triangulation (diagonal (i+1, j)–(i, j+1))', () => {
    const g = layout.near;
    const id = layout.tiles[0];
    const i = (id % layout.tilesX) * cfg.TILE_CELLS + 4;
    const j = Math.floor(id / layout.tilesX) * cfg.TILE_CELLS + 4;
    const H = (a: number, b: number) => g.h[a + b * g.nx];
    const x = g.x0 + (i + 0.75) * g.cell;
    const z = g.z0 + (j + 0.75) * g.cell;
    // upper triangle (b, d, e): e + (d − e)(1 − u) + (b − e)(1 − v)
    const want = H(i + 1, j + 1) + (H(i, j + 1) - H(i + 1, j + 1)) * 0.25 + (H(i + 1, j) - H(i + 1, j + 1)) * 0.25;
    expect(layout.heightAt(x, z)).toBeCloseTo(want, 4);
  });

  it('sight line: from the standard chase camera to the car it never meets the ground; drifting, clearCamera keeps it clear', () => {
    const o = CAMERA.chase.offset;
    const lift = CAMERA.clearance.LOS_TARGET_HEIGHT;
    const ground = (x: number, z: number) => layout.heightAt(x, z);
    const f = createTrackFrame();
    const surface = (x: number, z: number, hint: number) => {
      track.project(x, z, hint, f);
      const on = f.d >= track.wallLeft(f.s) && f.d <= track.wallRight(f.s);
      return on ? Math.max(f.y - f.d * Math.sin(f.bank), ground(x, z)) : ground(x, z);
    };
    /** Highest ground over the line (camera → car + lift), relative to the line. */
    const blocked = (cam: { x: number; y: number; z: number }, car: { x: number; y: number; z: number }) => {
      let worst = -Infinity;
      for (let t = 0; t <= 1; t += 1 / 64) {
        const x = cam.x + (car.x - cam.x) * t;
        const z = cam.z + (car.z - cam.z) * t;
        const y = cam.y + (car.y + lift - cam.y) * t;
        worst = Math.max(worst, ground(x, z) - y);
      }
      return worst;
    };
    let plain = -Infinity;
    let drift = -Infinity;
    for (let s = 10; s <= track.length; s += 2) {
      for (const d of [-3, 0, 3]) {
        const w = world(s, d);
        const car = { x: w.x, y: w.y, z: w.z };
        for (const dy of [0, -0.45, 0.45]) {
          const yaw = w.psi + dy;
          const cam = { x: car.x + o.z * Math.sin(yaw), y: car.y + o.y, z: car.z + o.z * Math.cos(yaw) };
          if (dy === 0) {
            // the standard camera only keeps minClearance over what is under it (no sight-line lift)
            cam.y = Math.max(cam.y, surface(cam.x, cam.z, s) + CAMERA.chase.minClearance);
            plain = Math.max(plain, blocked(cam, car));
          } else {
            clearCamera(cam, car, (x, z) => surface(x, z, s), ground, CAMERA.chase.minClearance);
            drift = Math.max(drift, blocked(cam, car));
          }
        }
      }
    }
    expect(plain).toBeLessThan(0);
    expect(drift).toBeLessThan(0);
  });

  it('clearCamera: a slope between the camera and the car lifts the camera over it, a big lift pulls it in', () => {
    const car = { x: 0, y: 0, z: 0 };
    // a 3 m ridge across the line, 4 m behind the car
    const ridge = (_x: number, z: number) => (z < -3.5 && z > -4.5 ? 3 : -1);
    const cam = { x: 0, y: 2.9, z: -7 };
    clearCamera(cam, car, null, ridge, CAMERA.chase.minClearance);
    expect(cam.z).toBe(-7);
    expect(cam.y).toBeGreaterThan(2.9);
    // the line passes over the whole ridge
    const ty = CAMERA.clearance.LOS_TARGET_HEIGHT;
    for (let t = 0.5; t <= 0.65; t += 0.01) expect(ty + (cam.y - ty) * t).toBeGreaterThan(3);
    // a wall of a hill behind the car: lifting would exceed MAX_LIFT → the camera comes in toward the car
    const hill = (_x: number, z: number) => (z < -4 ? 12 : -1);
    const cam2 = { x: 0, y: 2.9, z: -7 };
    clearCamera(cam2, car, null, hill, CAMERA.chase.minClearance);
    expect(cam2.z).toBeGreaterThan(-7);
    // city courses (no ground): only the road clearance under the camera
    const cam3 = { x: 0, y: 2.9, z: -7 };
    clearCamera(cam3, car, () => 2, null, CAMERA.chase.minClearance);
    expect(cam3).toEqual({ x: 0, y: 3.2, z: -7 });
  });

  it('the cut slope beside the road is bounded: ≤ y_edge + CUT_SLOPE·(Δ − CELL) + one cell of interpolation', () => {
    for (let s = 20; s <= track.length - 20; s += 7) {
      for (const side of [-1, 1] as const) {
        const wall = side < 0 ? track.wallLeft(s) : track.wallRight(s);
        const edge = world(s, wall);
        for (const out of [4, 10, 20]) {
          const w = world(s, wall + side * out);
          const delta = out - cfg.EDGE_MARGIN;
          const limit = edge.y + cfg.CUT_SLOPE * Math.max(0, delta - cfg.CELL) + cfg.CUT_SLOPE * cfg.CELL;
          expect(layout.heightAt(w.x, w.z), `s ${s} side ${side} +${out}`).toBeLessThanOrEqual(limit + 0.01);
        }
      }
    }
  });

  it('sight lines: inside every hairpin the ground stays below its lowest point + clear; the outer band barely rises', () => {
    for (const hp of hps) {
      const mid = (hp.sStart + hp.sEnd) / 2;
      const inner = hp.angle > 0 ? 1 : -1;
      let yMin = Infinity;
      for (let s = hp.sStart; s <= hp.sEnd; s += 1) yMin = Math.min(yMin, track.sampleAt(s, p).y);
      // halfway between the inner wall and the arc centre
      const w = world(mid, inner * (hp.minRadius / 2 + track.halfWidth / 2));
      expect(layout.heightAt(w.x, w.z), `hairpin at ${hp.sStart}`).toBeLessThanOrEqual(yMin + cfg.HAIRPIN_INNER_CLEAR + 0.01);
      // outside the outer wall, 8 m out
      const o = world(mid, -inner * (track.halfWidth + 8));
      expect(layout.heightAt(o.x, o.z), `hairpin at ${hp.sStart} (outside)`).toBeLessThanOrEqual(world(mid, -inner * track.halfWidth).y + cfg.HAIRPIN_OUTER_CLEAR + 0.01);
      expect(layout.isClear(w.x, w.z)).toBe(true);
    }
  });

  it('switchback legs join smoothly: neighbouring grid heights never jump more than the steeper slope over a cell', () => {
    const g = layout.near;
    const maxStep = Math.max(cfg.CUT_SLOPE, cfg.FILL_SLOPE) * g.cell * 1.5 + 1;
    let worst = 0;
    for (const id of layout.tiles) {
      const tx = id % layout.tilesX;
      const tz = Math.floor(id / layout.tilesX);
      for (let j = tz * cfg.TILE_CELLS; j < (tz + 1) * cfg.TILE_CELLS; j++) {
        for (let i = tx * cfg.TILE_CELLS; i < (tx + 1) * cfg.TILE_CELLS; i++) {
          const k = i + j * g.nx;
          worst = Math.max(worst, Math.abs(g.h[k + 1] - g.h[k]), Math.abs(g.h[k + g.nx] - g.h[k]));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(maxStep);
  });

  it('the hazard lies on the valley side and its open edge falls away (the course-out drops into the valley)', () => {
    for (const hz of track.hazards) {
      const side = hz.side === 'left' ? -1 : 1;
      for (let s = hz.sStart + 5; s <= hz.sEnd - 5; s += 5) {
        expect(layout.valleySide(s), `s ${s}`).toBe(side);
        const wall = side < 0 ? track.wallLeft(s) : track.wallRight(s);
        const edge = world(s, wall);
        const out = world(s, wall + side * 8);
        expect(layout.heightAt(out.x, out.z), `s ${s}`).toBeLessThan(edge.y - cfg.HAZARD_DROP);
      }
    }
  });

  it('every sample has a side; no side flip lasts less than SIDE_MIN_RUN', () => {
    const v = layout.valley;
    let run = 1;
    const runs: number[] = [];
    for (let k = 1; k < v.length; k++) {
      expect(Math.abs(v[k])).toBe(1);
      if (v[k] === v[k - 1]) run++;
      else {
        runs.push(run);
        run = 1;
      }
    }
    // inner runs (not the first / last) are at least SIDE_MIN_RUN long
    for (const r of runs.slice(1)) expect(r * track.ds).toBeGreaterThanOrEqual(cfg.SIDE_MIN_RUN - 1);
  });

  it('heightAt interpolates the grid; outside the built tiles the coarse grid answers', () => {
    const g = layout.near;
    const id = layout.tiles[0];
    const tx = id % layout.tilesX;
    const tz = Math.floor(id / layout.tilesX);
    const i = tx * cfg.TILE_CELLS + 3;
    const j = tz * cfg.TILE_CELLS + 5;
    const x = g.x0 + i * g.cell;
    const z = g.z0 + j * g.cell;
    expect(layout.heightAt(x, z)).toBeCloseTo(g.h[i + j * g.nx], 4);
    const mid = (g.h[i + j * g.nx] + g.h[i + 1 + j * g.nx]) / 2;
    expect(layout.heightAt(x + g.cell / 2, z)).toBeCloseTo(mid, 4);
    const far = layout.far;
    const fx = far.x0 + 2 * far.cell;
    const fz = far.z0 + 2 * far.cell;
    expect(layout.tileOf(fx, fz)).toBe(-1);
    expect(layout.heightAt(fx, fz)).toBeCloseTo(sampleGrid(far, fx, fz), 6);
  });

  it('tiles: only those within NEAR of the road are built', () => {
    expect(layout.tiles.length).toBeGreaterThan(10);
    expect(layout.tiles.length).toBeLessThan(layout.tilesX * layout.tilesZ);
    // every centre-line sample lies on a built tile
    for (let k = 0; k < track.x.length; k += 10) expect(layout.tileOf(track.x[k], track.z[k])).toBeGreaterThanOrEqual(0);
  });
});

describe('TougeTerrain meshes (SPEC_TOUGE_COURSE 3.2 / 3.7)', () => {
  const view = buildTougeTerrain(layout, c.scenery.seed);

  it('one mesh per built tile + one coarse mesh, a single shared vertex-coloured material, no shadows', () => {
    expect(view.tiles.length).toBe(layout.tiles.length);
    expect(view.group.children.length).toBe(layout.tiles.length + 1);
    const mats = new Set(view.group.children.map((m) => (m as unknown as { material: unknown }).material));
    expect(mats.size).toBe(1);
    for (const m of view.group.children) {
      expect(m.castShadow).toBe(false);
      expect(m.receiveShadow).toBe(false);
    }
    const tri = (view.tiles[0].mesh.geometry.index!.count / 3) | 0;
    expect(tri).toBe(cfg.TILE_CELLS * cfg.TILE_CELLS * 2);
  });

  it('tile bounding spheres contain their vertices (fog culling)', () => {
    for (const t of view.tiles.slice(0, 5)) {
      const pos = t.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 37) {
        const d = Math.hypot(pos.getX(i) - t.sphere.x, pos.getY(i) - t.sphere.y, pos.getZ(i) - t.sphere.z);
        expect(d).toBeLessThanOrEqual(t.sphere.r + 1e-3);
      }
    }
  });
});
