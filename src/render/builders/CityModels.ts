// GLB city dressing: street-front / back-row / skyline buildings, stage building obstacles and street
// furniture, cloned from the asset cache and baked into a few static meshes. Anything whose model
// is missing is handed back so the caller can draw the procedural fallback instead.
import * as THREE from 'three';
import { CITY_MODELS, CITY_MODEL_FILES, type CityModelSet, type ModelSetDef } from '../../config/cityAssets';
import { forwardOf, rightOf } from '../../physics/math2d';
import type { ObstacleDef, StageDef } from '../../stages/StageTypes';
import { bakeStatic, cloneModel, modelSize, preloadModels } from '../assetLoader';
import {
  CITY,
  mulberry32,
  yawToward,
  type BuildingLot,
  type CityCatalog,
  type CityLayout,
  type ModelFootprint,
  type PropPlacement,
} from './CityLayout';

/** Fetch every city model (call before the first stage is built). Never rejects. */
export function preloadCityAssets(onProgress?: (loaded: number, total: number) => void): Promise<void> {
  return preloadModels(CITY_MODEL_FILES, onProgress);
}

interface Loaded {
  id: string;
  set: ModelSetDef;
  size: THREE.Vector3; // model units
  scale: number; // model units → m
}

function loadedModels(key: CityModelSet): Loaded[] {
  const set: ModelSetDef = CITY_MODELS[key];
  return set.files.flatMap((id) => {
    const size = modelSize(id);
    if (!size || size.y <= 0) return [];
    return [{ id, set, size, scale: set.scale ?? (set.height ?? size.y) / size.y }];
  });
}

/** Footprints (m) of the loaded building models, for sizing the layout's lots. */
export function cityCatalog(): CityCatalog {
  const fp = (key: CityModelSet): ModelFootprint[] =>
    loadedModels(key).map((m) => ({ id: m.id, w: m.size.x * m.scale, d: m.size.z * m.scale, h: m.size.y * m.scale }));
  return { front: fp('front'), back: fp('back'), skyline: fp('skyline') };
}

export interface CityModelsResult {
  group: THREE.Group;
  /** Lots / props that still need procedural meshes. */
  fallbackLots: BuildingLot[];
  fallbackLamps: PropPlacement[];
  fallbackCones: PropPlacement[];
}

export function buildCityModels(city: CityLayout, stage: StageDef): CityModelsResult {
  const root = new THREE.Group();
  const rnd = mulberry32(stage.decor.seed * 613 + 11);
  const byId = new Map<string, Loaded>();
  const sets = {} as Record<CityModelSet, Loaded[]>;
  for (const key of Object.keys(CITY_MODELS) as CityModelSet[]) {
    sets[key] = loadedModels(key);
    for (const m of sets[key]) byId.set(m.id, m);
  }
  const res: CityModelsResult = { group: new THREE.Group(), fallbackLots: [], fallbackLamps: [], fallbackCones: [] };

  const place = (m: Loaded, x: number, y: number, z: number, rot: number, scale = 1): boolean => {
    const obj = cloneModel(m.id, m.set.anchor);
    if (!obj) return false;
    obj.position.set(x, y, z);
    obj.rotation.y = rot + m.set.faceYaw;
    obj.scale.setScalar(m.scale * scale);
    root.add(obj);
    return true;
  };

  // buildings sized for a model fill their lot exactly (centred, grounded, front to the street)
  for (const lot of city.buildings) {
    const m = lot.model ? byId.get(lot.model) : undefined;
    if (!m || !place(m, lot.x, 0, lot.z, lot.face)) res.fallbackLots.push(lot);
  }

  // stage building obstacles: GLB blocks stretched to the exact footprint
  stage.obstacles.forEach((o, i) => {
    if (o.kind !== 'building') return;
    if (!fillObstacle(o, stage, sets.block, root, rnd)) {
      res.fallbackLots.push({
        x: o.x,
        z: o.z,
        w: o.width,
        l: o.length,
        heading: o.heading,
        h: o.height ?? 8,
        color: i,
        face: o.heading,
      });
    }
  });

  // street furniture on the sidewalk
  const swY = CITY.sidewalkHeight;
  const lampModel = sets.lamp[Math.floor(rnd() * sets.lamp.length)]; // one lamp style per stage
  for (const p of city.lamps) if (!lampModel || !place(lampModel, p.x, swY, p.z, p.rot)) res.fallbackLamps.push(p);
  for (const p of city.cones) {
    const m = sets.cone[0];
    if (!m || !place(m, p.x, swY, p.z, p.rot)) res.fallbackCones.push(p);
  }
  const optional: [PropPlacement[], Loaded[]][] = [
    [city.trafficLights, sets.trafficLight],
    [city.signs, sets.sign],
    [city.parasols, sets.parasol],
    [city.dumpsters, sets.dumpster],
  ];
  for (const [items, models] of optional) {
    for (const p of items) {
      const m = models[Math.floor(rnd() * models.length)];
      if (m) place(m, p.x, swY, p.z, p.rot, p.scale); // no procedural fallback: simply omitted
    }
  }

  res.group = bakeStatic(root);
  return res;
}

/**
 * Fill a stage-defined building obstacle with block models, fronts facing the stage start.
 * The row is stretched to the obstacle's exact footprint (future collision shape).
 */
function fillObstacle(o: ObstacleDef, stage: StageDef, models: Loaded[], root: THREE.Group, rnd: () => number): boolean {
  if (!models.length) return false;
  const [fx, fz] = forwardOf(o.heading);
  const [rx, rz] = rightOf(o.heading);
  const dx = stage.start.x - o.x;
  const dz = stage.start.z - o.z;
  const along = dx * fx + dz * fz;
  const across = dx * rx + dz * rz;
  // front faces along local Z (length) or local X (width), whichever points more at the start
  const faceZ = Math.abs(along) / o.length >= Math.abs(across) / o.width;
  const sign = (faceZ ? along : across) >= 0 ? 1 : -1;
  const face: [number, number] = faceZ ? [fx * sign, fz * sign] : [rx * sign, rz * sign];
  const run: [number, number] = faceZ ? [rx, rz] : [fx, fz]; // frontage direction
  const frontage = faceZ ? o.width : o.length;
  const depth = faceZ ? o.length : o.width;
  const height = o.height ?? 8;

  const first = models[Math.floor(rnd() * models.length)];
  const n = Math.max(1, Math.round(frontage / ((first.size.x * depth) / first.size.z)));
  const segW = frontage / n;
  const yaw = yawToward(face[0], face[1]) + first.set.faceYaw;
  const objs: THREE.Group[] = [];
  for (let i = 0; i < n; i++) {
    const m = models[Math.floor(rnd() * models.length)];
    const obj = cloneModel(m.id, 'center');
    if (!obj) return false;
    const off = -frontage / 2 + segW * (i + 0.5);
    obj.position.set(o.x + run[0] * off, 0, o.z + run[1] * off);
    obj.rotation.y = yaw;
    obj.scale.set(segW / m.size.x, height / m.size.y, depth / m.size.z);
    objs.push(obj);
  }
  root.add(...objs);
  return true;
}
