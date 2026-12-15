// CourseDef → THREE.Group (cached per course): ground (city blocks), sea, elevated deck, pillars,
// lamps and the city around it (Kenney rows + far instanced silhouettes). Build once per course;
// switching back is free (SPEC 10.4).
// SPEC_TOUGE_COURSE 3.1: scenery.theme 'touge' builds a mountain road instead — terrain (cut and fill),
// the road on it with rails / walls / reflectors, InstancedMesh forest, night sky — and exposes the
// ground height (groundAt) for the camera and the course-out fall.
import * as THREE from 'three';
import { GROUND_BLOCKS, HAIRPIN_VIEW, HIGHWAY_CITY } from '../config/highwayCity';
import { DECK } from '../config/highwayCity';
import { PALETTE } from '../config/palette';
import type { WeatherLook } from '../config/weather';
import type { CourseDef } from '../courses/CourseTypes';
import type { Track } from '../physics/track/Track';
import { buildBuildings } from './builders/Buildings';
import { buildHighwayCityModels, cityCatalog } from './builders/CityModels';
import { buildGateView, type GateView } from './builders/GateView';
import { buildHighwayDeck, setDeckJumps } from './builders/HighwayDeck';
import { generateHighwayCity, type SeaArea } from './builders/HighwayCityLayout';
import { buildJumpRampView } from './builders/JumpRampView';
import { buildHazardView } from './builders/HazardView';
import { buildHairpinSigns } from './builders/HairpinSigns';
import { buildHighwayProps, lampPlacements } from './builders/HighwayProps';
import { FogCuller } from './builders/FogCull';
import { buildProps } from './builders/Props';
import { buildSkylineTowers } from './builders/SkylineTowers';
import { buildNightSky } from './builders/NightSky';
import { buildTougeProps } from './builders/TougeProps';
import { generateTougeProps } from './builders/TougePropsLayout';
import { buildTougeRoad } from './builders/TougeRoad';
import { buildTougeTerrain } from './builders/TougeTerrain';
import { TougeTerrainLayout } from './builders/TougeTerrainLayout';
import { findHairpins } from '../gameplay/CourseRules';
import { scaleUV } from './geometry';
import { cityBlockTexture } from './textures';

export interface CourseView {
  group: THREE.Group;
  /** Acceleration gates (flash on fire, reset on retry). */
  gates: GateView;
  /** Checkpoint i passed: its gantry panel glows (SPEC 8.5). */
  checkpointGlow(i: number): void;
  /** Clear the glows (retry). */
  reset(): void;
  /** camera: sky parts that follow it (touge night sky). */
  update(time: number, camera?: THREE.Camera): void;
  /** Hide the city chunks wholly beyond the fog (SPEC 10.4); returns how many are hidden. */
  cull(camera: THREE.PerspectiveCamera, fogFar: number): number;
  /** Touge: terrain height at (x, z) (camera clearance, course-out fall). Absent on city courses. */
  groundAt?: (x: number, z: number) => number;
  /** v1.7 weather: night sky parts / far city silhouettes shown or not (visibility and opacity only). */
  setWeather(look: WeatherLook): void;
  /** v1.7 rear mirror: heavy scenery hidden during its pass (city chunks, props, far silhouettes, sky). */
  readonly mirrorHide: readonly THREE.Object3D[];
}

export interface CourseViewOptions {
  /** Skip the city (deck-only view, for draw-call checks). Touge: no trees / rocks / town lights. */
  noCity?: boolean;
}

const cache = new Map<string, CourseView>();
const camPos = new THREE.Vector3();
const camDir = new THREE.Vector3();

interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Ground plane with city-block texture, clipped at the quay so the sea needs no depth offset. */
function buildGround(b: Bounds, sea: SeaArea | null): THREE.Mesh {
  const r = { ...b };
  if (sea) {
    if (sea.side === 'maxX') r.maxX = Math.min(r.maxX, sea.quay);
    else if (sea.side === 'minX') r.minX = Math.max(r.minX, sea.quay);
    else if (sea.side === 'maxZ') r.maxZ = Math.min(r.maxZ, sea.quay);
    else r.minZ = Math.max(r.minZ, sea.quay);
  }
  const w = r.maxX - r.minX;
  const l = r.maxZ - r.minZ;
  const tile = GROUND_BLOCKS.BLOCK * 3;
  const geo = scaleUV(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2), w / tile, l / tile);
  const tex = cityBlockTexture(GROUND_BLOCKS.BLOCK, GROUND_BLOCKS.STREET, GROUND_BLOCKS.SIDEWALK);
  const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
  ground.position.set((r.minX + r.maxX) / 2, -0.02, (r.minZ + r.maxZ) / 2);
  ground.receiveShadow = true;
  return ground;
}

/** Water below the ground level plus the quay wall along its course-facing edge. */
function buildSea(sea: SeaArea): THREE.Group {
  const g = new THREE.Group();
  g.name = 'sea';
  const depth = HIGHWAY_CITY.QUAY_HEIGHT;
  const w = sea.maxX - sea.minX;
  const l = sea.maxZ - sea.minZ;
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2),
    new THREE.MeshPhongMaterial({ color: PALETTE.sea, shininess: 80, specular: 0x6688aa }),
  );
  water.position.set((sea.minX + sea.maxX) / 2, -depth, (sea.minZ + sea.maxZ) / 2);
  g.add(water);
  const alongX = sea.side === 'maxZ' || sea.side === 'minZ';
  const thick = 1.5;
  const out = sea.side === 'maxX' || sea.side === 'maxZ' ? 1 : -1; // quay sits on the water side
  const quay = new THREE.Mesh(
    new THREE.BoxGeometry(alongX ? w : thick, depth + 0.1, alongX ? thick : l),
    new THREE.MeshLambertMaterial({ color: PALETTE.quay }),
  );
  const c = sea.quay + (out * thick) / 2;
  quay.position.set(alongX ? (sea.minX + sea.maxX) / 2 : c, (0.1 - depth) / 2, alongX ? c : (sea.minZ + sea.maxZ) / 2);
  g.add(quay);
  return g;
}

/** SPEC_TOUGE_COURSE 3.1: terrain + road + props + night sky, and the shared gate / hazard / hairpin views. */
function buildTouge(course: CourseDef, track: Track, opts: CourseViewOptions): CourseView {
  const group = new THREE.Group();
  group.name = `course-${course.id}`;
  const seed = course.scenery.seed;
  const terrain = new TougeTerrainLayout({ track, hairpins: findHairpins(course), seed });
  const ground = buildTougeTerrain(terrain, seed);
  group.add(ground.group);
  const culler = new FogCuller<THREE.Object3D>();
  for (const t of ground.tiles) culler.add(t.mesh, t.sphere);
  const road = buildTougeRoad(course, track, terrain);
  group.add(road.group);
  const mirrorHide: THREE.Object3D[] = [];
  if (!opts.noCity) {
    const props = buildTougeProps(generateTougeProps(track, terrain, seed));
    group.add(props);
    mirrorHide.push(props);
    const sphere = new THREE.Sphere();
    for (const im of props.children as THREE.InstancedMesh[]) {
      if (!im.boundingSphere) continue;
      sphere.copy(im.boundingSphere);
      culler.add(im, { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, r: sphere.radius });
    }
  }
  const sky = buildNightSky(track, terrain, seed, !opts.noCity);
  group.add(sky.group);
  mirrorHide.push(...sky.mirrorHide);
  const gates = buildGateView(course, track);
  group.add(gates.group);
  const hazards = buildHazardView(track);
  group.add(hazards.group);
  group.add(buildHairpinSigns(course, track, 0, HAIRPIN_VIEW.SIGN_HEIGHT_TOUGE));

  const glowAt = road.checkpointPanels.map(() => -Infinity);
  let now = 0;
  return {
    group,
    gates,
    groundAt: (x, z) => terrain.heightAt(x, z),
    mirrorHide,
    setWeather(look) {
      sky.setWeather(look);
    },
    checkpointGlow(i) {
      if (i >= 0 && i < glowAt.length) glowAt[i] = now;
    },
    reset() {
      gates.reset();
      for (let i = 0; i < glowAt.length; i++) {
        glowAt[i] = -Infinity;
        road.checkpointPanels[i].color.setScalar(1);
      }
    },
    cull(camera, fogFar) {
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camDir);
      return culler.update(camPos.x, camPos.y, camPos.z, camDir.x, camDir.y, camDir.z, fogFar);
    },
    update(time, camera) {
      now = time;
      gates.update(time);
      hazards.update(time);
      if (camera) sky.update(camera);
      for (let i = 0; i < glowAt.length; i++) {
        const u = (time - glowAt[i]) / DECK.CP_GLOW_TIME;
        if (u < 0 || u > 1.5) continue;
        road.checkpointPanels[i].color.setScalar(1 + (DECK.CP_GLOW_BRIGHTNESS - 1) * Math.max(0, 1 - u));
      }
    },
  };
}

function build(course: CourseDef, track: Track, opts: CourseViewOptions): CourseView {
  if (course.scenery.theme === 'touge') return buildTouge(course, track, opts);
  const group = new THREE.Group();
  group.name = `course-${course.id}`;

  // ground plane covering the course and the skyline scatter
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let k = 0; k < track.x.length; k++) {
    minX = Math.min(minX, track.x[k]);
    maxX = Math.max(maxX, track.x[k]);
    minZ = Math.min(minZ, track.z[k]);
    maxZ = Math.max(maxZ, track.z[k]);
  }
  const m = HIGHWAY_CITY.GROUND_MARGIN;
  const groundBounds = { minX: minX - m, maxX: maxX + m, minZ: minZ - m, maxZ: maxZ + m };

  setDeckJumps(track, course.jumps); // v1.1: step-down jumps lower the deck (SPEC 11.2), before any deck geometry
  const deck = buildHighwayDeck(course, track);
  group.add(deck.group);
  group.add(buildHighwayProps(track));
  const gates = buildGateView(course, track);
  group.add(gates.group);
  const jumps = buildJumpRampView(course, track); // v1.1 jumps (SPEC 11.2), v1.3 gaps (SPEC 13.7)
  group.add(jumps.group);
  const hazards = buildHazardView(track); // v1.1 hazard sections (SPEC 11.3)
  group.add(hazards.group);
  group.add(buildHairpinSigns(course, track)); // v1.1 hairpin signs / boards / curb (SPEC 11.5)

  const lamps = lampPlacements(track);
  const culler = new FogCuller<THREE.Object3D>();
  const mirrorHide: THREE.Object3D[] = [];
  let towers: THREE.Object3D | null = null;
  if (opts.noCity) {
    group.add(buildGround(groundBounds, null));
    group.add(buildProps({ trees: [], lamps, cones: [] }, course.scenery.seed));
  } else {
    const layout = generateHighwayCity(track, course.scenery, cityCatalog());
    group.add(buildGround(groundBounds, layout.sea));
    if (layout.sea) group.add(buildSea(layout.sea));
    towers = buildSkylineTowers(layout.towers);
    group.add(towers);
    const models = buildHighwayCityModels(layout, lamps);
    group.add(models.group);
    mirrorHide.push(towers, models.group);
    const box = new THREE.Box3();
    const sphere = new THREE.Sphere();
    for (const chunk of models.group.children) {
      box.setFromObject(chunk).getBoundingSphere(sphere);
      culler.add(chunk, { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, r: sphere.radius });
    }
    if (models.fallbackLots.length) {
      const b = buildBuildings(models.fallbackLots, course.scenery.seed);
      group.add(b);
      mirrorHide.push(b);
    }
    if (models.fallbackLamps.length) {
      group.add(buildProps({ trees: [], lamps: models.fallbackLamps, cones: [] }, course.scenery.seed));
    }
  }

  // checkpoint panel glow: visual time of the pass (−Infinity = idle)
  const glowAt = deck.checkpointPanels.map(() => -Infinity);
  let now = 0;
  return {
    group,
    gates,
    mirrorHide,
    setWeather(look) {
      if (towers) towers.visible = look.towers;
    },
    checkpointGlow(i) {
      if (i >= 0 && i < glowAt.length) glowAt[i] = now;
    },
    reset() {
      gates.reset();
      for (let i = 0; i < glowAt.length; i++) {
        glowAt[i] = -Infinity;
        deck.checkpointPanels[i].color.setScalar(1);
      }
    },
    cull(camera, fogFar) {
      camera.getWorldPosition(camPos);
      camera.getWorldDirection(camDir);
      return culler.update(camPos.x, camPos.y, camPos.z, camDir.x, camDir.y, camDir.z, fogFar);
    },
    update(time) {
      now = time;
      gates.update(time);
      hazards.update(time);
      jumps.update(time);
      for (let i = 0; i < glowAt.length; i++) {
        const u = (time - glowAt[i]) / DECK.CP_GLOW_TIME;
        if (u < 0 || u > 1.5) continue;
        deck.checkpointPanels[i].color.setScalar(1 + (DECK.CP_GLOW_BRIGHTNESS - 1) * Math.max(0, 1 - u));
      }
    },
  };
}

export function getCourseView(course: CourseDef, track: Track, opts: CourseViewOptions = {}): CourseView {
  const key = `${course.id}${opts.noCity ? ':nocity' : ''}`;
  let v = cache.get(key);
  if (!v) {
    v = build(course, track, opts);
    cache.set(key, v);
  }
  return v;
}
