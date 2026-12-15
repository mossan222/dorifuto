// Touge props (SPEC_TOUGE_COURSE 3.3 / 3.4 / 6.1-5), the night environment presets (3.5), the pseudo
// headlights and the course-out fall on the terrain (3.6).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENTS, envFor } from '../src/config/environment';
import { LIGHTING } from '../src/config/lighting';
import { PALETTE } from '../src/config/palette';
import { HEADLIGHT, TOUGE_PROPS } from '../src/config/touge';
import { TOUGE_MODEL_FILES, TOUGE_PROPS_CATALOG } from '../src/config/tougeAssets';
import { getCourseById } from '../src/courses';
import { findHairpins } from '../src/gameplay/CourseRules';
import { courseTrack } from '../src/gameplay/RaceSim';
import { createTrackFrame } from '../src/physics/track/Track';
import { buildTougeProps, tougePropShapes } from '../src/render/builders/TougeProps';
import { generateTougeProps } from '../src/render/builders/TougePropsLayout';
import { TougeTerrainLayout } from '../src/render/builders/TougeTerrainLayout';
import { HeadlightPool } from '../src/render/fx/HeadlightPool';
import { CourseOutFall } from '../src/render/fx/WreckFx';

const c = getCourseById('moonridge')!;
const track = courseTrack(c);
const terrain = new TougeTerrainLayout({ track, hairpins: findHairpins(c), seed: c.scenery.seed });
const layout = generateTougeProps(track, terrain, c.scenery.seed);

describe('TougePropsLayout (moonridge)', () => {
  it('is deterministic; the count is close to the targets', () => {
    expect(generateTougeProps(track, terrain, c.scenery.seed)).toEqual(layout);
    expect(generateTougeProps(track, terrain, c.scenery.seed + 1)).not.toEqual(layout);
    const n = (k: string) => layout.props.filter((p) => p.kind === k).length;
    expect(n('rock')).toBe(TOUGE_PROPS.ROCK_COUNT);
    expect(n('cedar') + n('pine')).toBeGreaterThan(TOUGE_PROPS.TREE_COUNT * 0.9);
    expect(n('cedar') + n('pine')).toBeLessThanOrEqual(TOUGE_PROPS.TREE_COUNT);
    expect(n('pine')).toBeGreaterThan(0);
  });

  it('keeps the road corridor (every road part) and the sight-line areas clear', () => {
    const f = createTrackFrame();
    for (const p of layout.props) {
      // nearest centre-line sample (brute force over a 2 m stride)
      let best = Infinity;
      let bs = 0;
      for (let k = 0; k < track.x.length; k += 2) {
        const d = Math.hypot(p.x - track.x[k], p.z - track.z[k]);
        if (d < best) {
          best = d;
          bs = k * track.ds;
        }
      }
      track.project(p.x, p.z, bs, f);
      const wall = Math.max(-track.wallLeft(f.s), track.wallRight(f.s));
      expect(best).toBeGreaterThanOrEqual(wall + TOUGE_PROPS.CORRIDOR - 0.5);
      expect(best).toBeLessThanOrEqual(TOUGE_PROPS.MAX_DIST + 4);
      expect(terrain.isClear(p.x, p.z)).toBe(false);
      expect(terrain.slopeAt(p.x, p.z)).toBeLessThanOrEqual(Math.tan((TOUGE_PROPS.MAX_SLOPE * Math.PI) / 180) + 1e-9);
    }
  });

  it('minimum spacing, heights from the catalogue, standing on the terrain, valid groups', () => {
    const ps = layout.props;
    const cell = new Map<string, number[]>();
    ps.forEach((p, i) => {
      const k = `${Math.floor(p.x / 4)},${Math.floor(p.z / 4)}`;
      (cell.get(k) ?? cell.set(k, []).get(k)!).push(i);
    });
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const j of cell.get(`${Math.floor(p.x / 4) + dx},${Math.floor(p.z / 4) + dz}`) ?? []) {
            if (j <= i) continue;
            expect(Math.hypot(p.x - ps[j].x, p.z - ps[j].z)).toBeGreaterThanOrEqual(TOUGE_PROPS.MIN_SPACING - 1e-9);
          }
        }
      }
      const def = TOUGE_PROPS_CATALOG[p.kind];
      expect(p.scale).toBeGreaterThanOrEqual(def.height[0] * def.scale - 1e-9);
      expect(p.scale).toBeLessThanOrEqual(def.height[1] * def.scale + 1e-9);
      const ground = terrain.heightAt(p.x, p.z);
      expect(p.y).toBeLessThanOrEqual(ground);
      expect(p.y).toBeGreaterThan(ground - p.scale * 0.3 - 0.3);
      expect(p.group).toBeGreaterThanOrEqual(0);
      expect(p.group).toBeLessThan(layout.groupsX * layout.groupsZ);
    }
  });
});

describe('TougeProps instancing (SPEC_TOUGE_COURSE 3.3 / 3.4)', () => {
  const group = buildTougeProps(layout);

  it('one InstancedMesh per (group × kind), every prop drawn once, one shared material', () => {
    const meshes = group.children as THREE.InstancedMesh[];
    expect(meshes.every((m) => m instanceof THREE.InstancedMesh)).toBe(true);
    expect(meshes.reduce((a, m) => a + m.count, 0)).toBe(layout.props.length);
    expect(new Set(meshes.map((m) => m.material)).size).toBe(1);
    const keys = new Set(layout.props.map((p) => `${p.group}:${p.kind}`));
    expect(meshes.length).toBe(keys.size);
    // the whole forest is ≤ 40 draw calls even if every group were in view (budget: SPEC 3.7)
    expect(meshes.length).toBeLessThanOrEqual(40);
    for (const m of meshes) expect(m.boundingSphere).not.toBeNull();
  });

  it('procedural shapes are unit height on y = 0 with vertex colours; no GLB is configured by default', () => {
    expect(TOUGE_MODEL_FILES).toEqual([]);
    const shapes = tougePropShapes();
    for (const [kind, g] of Object.entries(shapes)) {
      g.computeBoundingBox();
      const b = g.boundingBox!;
      expect(b.max.y - Math.max(0, b.min.y), kind).toBeGreaterThan(0.8);
      expect(b.max.y, kind).toBeLessThanOrEqual(1.05);
      expect(g.attributes.color, kind).toBeDefined();
      const tris = g.attributes.position.count / 3;
      expect(tris, kind).toBeLessThanOrEqual(80);
    }
  });
});

describe('night environment (SPEC_TOUGE_COURSE 3.5)', () => {
  it('day keeps the existing look exactly', () => {
    const d = ENVIRONMENTS.day;
    expect(d.skyTop).toBe(PALETTE.skyTop);
    expect(d.skyHorizon).toBe(PALETTE.skyHorizon);
    expect(d.fogNear).toBe(LIGHTING.fogNear);
    expect(d.fogFar).toBe(LIGHTING.fogFar);
    expect(d.sunIntensity).toBe(LIGHTING.sunIntensity);
    expect(d.hemiIntensity).toBe(LIGHTING.hemiIntensity);
    expect(d.exposure).toBe(LIGHTING.toneMappingExposure);
    expect(d.shadowIntensity).toBe(1);
    expect(d.headlights).toBe(false);
    expect(envFor(undefined)).toBe(d);
  });

  it('night only changes values (same keys), with a shorter fog, no shadows and headlights', () => {
    const n = envFor('night');
    expect(Object.keys(n).sort()).toEqual(Object.keys(ENVIRONMENTS.day).sort());
    expect(n.fogFar).toBeLessThan(ENVIRONMENTS.day.fogFar);
    expect(n.shadowIntensity).toBe(0);
    expect(n.headlights).toBe(true);
    expect(c.scenery.env).toBe('night');
  });
});

describe('HeadlightPool (SPEC_TOUGE_COURSE 3.5)', () => {
  it('lies on the road ahead of the car and turns with the car body', () => {
    const h = new HeadlightPool();
    const s = 1200;
    const p = track.sampleAt(s, { x: 0, y: 0, z: 0, psi: 0, kappa: 0, grade: 0, bank: 0 });
    h.update({ x: p.x, y: p.y, z: p.z, heading: p.psi }, track, s, (x, z) => terrain.heightAt(x, z));
    const pos = h.mesh.geometry.attributes.position;
    const f = createTrackFrame();
    let ahead = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const fwd = (x - p.x) * Math.sin(p.psi) + (z - p.z) * Math.cos(p.psi);
      expect(fwd).toBeGreaterThan(HEADLIGHT.NEAR - 0.01);
      expect(fwd).toBeLessThan(HEADLIGHT.FAR + 0.01);
      track.project(x, z, s + fwd, f);
      if (f.d >= track.wallLeft(f.s) && f.d <= track.wallRight(f.s)) {
        expect(pos.getY(i) - (f.y - f.d * Math.sin(f.bank))).toBeCloseTo(HEADLIGHT.LIFT, 3);
        ahead++;
      }
    }
    expect(ahead).toBeGreaterThan(pos.count / 2);
    // drift: the body turns 30° → the pool swings with it
    const bx = pos.getX(pos.count - 1);
    const bz = pos.getZ(pos.count - 1);
    h.update({ x: p.x, y: p.y, z: p.z, heading: p.psi + 0.5 }, track, s, null);
    expect(Math.hypot(pos.getX(pos.count - 1) - bx, pos.getZ(pos.count - 1) - bz)).toBeGreaterThan(10);
  });

  it('over the whole course (slopes, curves, hairpins) it lies on the road; nothing lit floats off it', () => {
    const h = new HeadlightPool();
    const pos = h.mesh.geometry.attributes.position;
    const col = h.mesh.geometry.attributes.color;
    const f = createTrackFrame();
    const groundAt = (x: number, z: number) => terrain.heightAt(x, z);
    let worstOn = 0;
    let worstLit = -Infinity;
    for (let s = 0; s < track.length - HEADLIGHT.FAR; s += 7) {
      const p = track.sampleAt(s, { x: 0, y: 0, z: 0, psi: 0, kappa: 0, grade: 0, bank: 0 });
      for (const dh of [0, 0.4]) {
        h.update({ x: p.x, y: p.y, z: p.z, heading: p.psi + dh }, track, s, groundAt);
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const z = pos.getZ(i);
          const fwd = (x - p.x) * Math.sin(p.psi) + (z - p.z) * Math.cos(p.psi);
          track.project(x, z, s + Math.max(0, fwd), f);
          const wl = track.wallLeft(f.s);
          const wr = track.wallRight(f.s);
          const road = f.y - Math.max(wl, Math.min(wr, f.d)) * Math.sin(f.bank);
          if (f.d >= wl && f.d <= wr) worstOn = Math.max(worstOn, Math.abs(pos.getY(i) - road - HEADLIGHT.LIFT));
          // lit vertices are never above the road (edge) height: no glowing sheet over a shoulder / slope
          if (col.getX(i) > 1e-4) worstLit = Math.max(worstLit, pos.getY(i) - road - HEADLIGHT.LIFT);
          const out = Math.max(0, wl - f.d, f.d - wr);
          if (out > HEADLIGHT.EDGE_FADE + 0.05) expect(col.getX(i)).toBeLessThan(1e-4);
        }
      }
    }
    expect(worstOn).toBeLessThan(0.01);
    expect(worstLit).toBeLessThan(0.01);
  });
});

describe('CourseOutFall on the touge terrain (SPEC_TOUGE_COURSE 3.6)', () => {
  it('hides the car once it sinks into the slope, long before y = 0', () => {
    const f = new CourseOutFall();
    f.begin(20, 0, 0, -1);
    let steps = 0;
    while (!f.hidden && steps < 200) {
      f.update(1 / 60, 150, 149); // ground 1 m below the frozen pose
      steps++;
    }
    expect(f.hidden).toBe(true);
    expect(150 + f.dy).toBeGreaterThan(140);
    // the city default (no ground given) still waits for y < 0 or the timeout
    const g = new CourseOutFall();
    g.begin(20, 0, 0, -1);
    g.update(0.3, 150);
    expect(g.hidden).toBe(false);
  });
});
