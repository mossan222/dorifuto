// Night sky and far landscape of the touge (SPEC_TOUGE_COURSE 3.3): stars (Points), the moon (disc + soft
// halo, billboards), a ring of dark mountain ridges around the horizon — these follow the camera like the
// sky dome — and the warm lights of a town down in the valley (Points on the terrain, static). All unfogged,
// ≈ 5 draw calls. The moon sits in the night environment's glow direction (config/environment.ts).
import * as THREE from 'three';
import { ENVIRONMENTS } from '../../config/environment';
import { NIGHT_SKY } from '../../config/touge';
import type { WeatherLook } from '../../config/weather';
import { mulberry32 } from '../../physics/math2d';
import type { Track } from '../../physics/track/Track';
import { glowTexture } from '../textures';
import { valueNoise, type TougeTerrainLayout } from './TougeTerrainLayout';

export interface NightSkyView {
  group: THREE.Group;
  /** Keep the sky parts around the camera, billboards facing it. */
  update(camera: THREE.Camera): void;
  /** v1.7 weather: stars / moon / ridges shown or not, the town lights faded or hidden. */
  setWeather(look: WeatherLook): void;
  /** Heavy far parts the rear mirror skips (stars, ridges, town). */
  readonly mirrorHide: THREE.Object3D[];
}

const camPos = new THREE.Vector3();
const TOWN_OPACITY = 0.9;

export function buildNightSky(track: Track, terrain: TougeTerrainLayout, seed: number, withTown = true): NightSkyView {
  const c = NIGHT_SKY;
  const rng = mulberry32((seed ^ 0x5ca1) >>> 0);
  const group = new THREE.Group();
  group.name = 'night-sky';
  const follow = new THREE.Group();
  group.add(follow);
  let starsObj: THREE.Object3D | null = null;
  let ridgeObj: THREE.Object3D | null = null;
  let townObj: THREE.Points | null = null;

  // stars: upper hemisphere, varied brightness
  {
    const pos = new Float32Array(c.STAR_COUNT * 3);
    const col = new Float32Array(c.STAR_COUNT * 3);
    const base = new THREE.Color(c.STAR_COLOR);
    for (let i = 0; i < c.STAR_COUNT; i++) {
      const u = rng() * 2 * Math.PI;
      const y = 0.06 + Math.pow(rng(), 0.7) * 0.94;
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(u) * r * c.STAR_RADIUS, y * c.STAR_RADIUS, Math.sin(u) * r * c.STAR_RADIUS], i * 3);
      const b = 0.35 + rng() * 0.65;
      col.set([base.r * b, base.g * b, base.b * b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const stars = new THREE.Points(g, new THREE.PointsMaterial({ size: c.STAR_SIZE, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false }));
    stars.frustumCulled = false; // drawn after the sky dome (renderOrder −1), behind everything that writes depth
    follow.add(stars);
    starsObj = stars;
  }

  // moon + halo (billboards)
  const moonDir = new THREE.Vector3(...ENVIRONMENTS.night.glowDirection).normalize();
  const moon = new THREE.Mesh(new THREE.CircleGeometry(c.MOON_RADIUS, 24), new THREE.MeshBasicMaterial({ color: c.MOON_COLOR, fog: false, toneMapped: false }));
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(c.MOON_HALO * 2, c.MOON_HALO * 2),
    new THREE.MeshBasicMaterial({ map: glowTexture(), color: c.MOON_HALO_COLOR, fog: false, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  moon.position.copy(moonDir).multiplyScalar(c.MOON_DISTANCE);
  halo.position.copy(moonDir).multiplyScalar(c.MOON_DISTANCE + 5);
  for (const m of [moon, halo]) {
    m.frustumCulled = false;
    follow.add(m);
  }

  // mountain ridges: a ring of silhouettes on the horizon
  {
    const n = c.RIDGE_SEGMENTS;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * Math.PI * 2;
      const k = (i % n) / n;
      const hN = valueNoise(k * 9, 0.5, seed + 3) * 0.5 + 0.5;
      const hN2 = valueNoise(k * 27, 2.5, seed + 4) * 0.5 + 0.5;
      const h = c.RIDGE_HEIGHT[0] + (c.RIDGE_HEIGHT[1] - c.RIDGE_HEIGHT[0]) * (0.75 * hN + 0.25 * hN2);
      const x = Math.cos(u) * c.RIDGE_RADIUS;
      const z = Math.sin(u) * c.RIDGE_RADIUS;
      pos.push(x, -400, z, x, h, z);
      if (i < n) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const ridge = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c.RIDGE_COLOR, fog: false, side: THREE.DoubleSide }));
    ridge.frustumCulled = false;
    follow.add(ridge);
    ridgeObj = ridge;
  }

  // the town in the valley: warm points on the terrain, downhill of the course centre
  if (withTown) {
    const last = track.x.length - 1;
    let dx = track.x[last] - track.x[0];
    let dz = track.z[last] - track.z[0];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    let cx = 0;
    let cz = 0;
    for (let k = 0; k <= last; k++) {
      cx += track.x[k];
      cz += track.z[k];
    }
    cx /= last + 1;
    cz /= last + 1;
    const head = Math.atan2(dz, dx);
    const spread = (c.CITY_SPREAD * Math.PI) / 180;
    const pos = new Float32Array(c.CITY_COUNT * 3);
    const col = new Float32Array(c.CITY_COUNT * 3);
    const colors = c.CITY_COLORS.map((h) => new THREE.Color(h));
    for (let i = 0; i < c.CITY_COUNT; i++) {
      // clustered: a few streets / blocks rather than an even spray
      const a = head + (rng() - 0.5) * spread;
      const d = c.CITY_DIST[0] + (c.CITY_DIST[1] - c.CITY_DIST[0]) * Math.sqrt(rng());
      const x = cx + Math.cos(a) * d + (rng() - 0.5) * 12;
      const z = cz + Math.sin(a) * d + (rng() - 0.5) * 12;
      pos.set([x, terrain.heightAt(x, z) + 2 + rng() * 6, z], i * 3);
      const col0 = colors[Math.floor(rng() * colors.length)];
      const b = 0.5 + rng() * 0.5;
      col.set([col0.r * b, col0.g * b, col0.b * b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeBoundingSphere();
    townObj = new THREE.Points(g, new THREE.PointsMaterial({ size: c.CITY_SIZE, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, opacity: TOWN_OPACITY, depthWrite: false }));
    group.add(townObj);
  }

  const mirrorHide = [starsObj, ridgeObj, townObj].filter((o): o is THREE.Object3D => o !== null);
  return {
    group,
    mirrorHide,
    setWeather(look) {
      if (starsObj) starsObj.visible = look.stars;
      moon.visible = halo.visible = look.moon;
      if (ridgeObj) ridgeObj.visible = look.ridges;
      if (townObj) {
        townObj.visible = look.townOpacity > 0;
        (townObj.material as THREE.PointsMaterial).opacity = TOWN_OPACITY * look.townOpacity;
      }
    },
    update(camera) {
      camera.getWorldPosition(camPos);
      follow.position.copy(camPos);
      moon.quaternion.copy(camera.quaternion);
      halo.quaternion.copy(camera.quaternion);
    },
  };
}
