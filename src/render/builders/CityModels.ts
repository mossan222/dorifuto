// GLB city dressing for the highway courses (SPEC 8.5): front / back-row buildings and parapet lamps
// baked per render chunk, skyline baked once. Anything whose model is missing is handed back so the
// caller can draw the procedural fallback instead.
import * as THREE from 'three';
import { CITY_MODELS, CITY_MODEL_FILES, type CityModelSet, type ModelSetDef } from '../../config/cityAssets';
import { TOUGE_MODEL_FILES } from '../../config/tougeAssets';
import { bakeStatic, cloneModel, modelSize, preloadModels } from '../assetLoader';
import type { BuildingLot, CityCatalog, ModelFootprint, PropPlacement } from './layoutUtils';
import type { HighwayCityLayout } from './HighwayCityLayout';

/** Fetch every city model (call before the first course is built). Never rejects. */
export function preloadCityAssets(onProgress?: (loaded: number, total: number) => void): Promise<void> {
  return preloadModels([...CITY_MODEL_FILES, ...TOUGE_MODEL_FILES], onProgress); // + optional touge GLBs (SPEC_TOUGE_COURSE 3.4)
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

export interface HighwayCityModels {
  /** One baked group per render chunk (front / back rows + lamps), then the skyline. */
  group: THREE.Group;
  fallbackLots: BuildingLot[];
  fallbackLamps: PropPlacement[];
}

/**
 * Highway city (SPEC 8.5): GLB buildings baked per chunk (so frustum culling drops whole chunks),
 * skyline baked once. Missing models are returned for the procedural fallbacks.
 */
export function buildHighwayCityModels(
  layout: HighwayCityLayout,
  lamps: readonly (PropPlacement & { chunk: number })[],
): HighwayCityModels {
  const byId = new Map<string, Loaded>();
  for (const key of ['front', 'back', 'skyline'] as const) for (const m of loadedModels(key)) byId.set(m.id, m);
  const lampModels = loadedModels('highwayLamp');
  const chunkRoots = Array.from({ length: layout.chunkCount }, () => new THREE.Group());
  const skyline = new THREE.Group();
  const res: HighwayCityModels = { group: new THREE.Group(), fallbackLots: [], fallbackLamps: [] };

  const place = (root: THREE.Group, m: Loaded, x: number, y: number, z: number, rot: number): boolean => {
    const obj = cloneModel(m.id, m.set.anchor);
    if (!obj) return false;
    obj.position.set(x, y, z);
    obj.rotation.y = rot + m.set.faceYaw;
    obj.scale.setScalar(m.scale);
    root.add(obj);
    return true;
  };

  for (const b of layout.buildings) {
    const m = b.model ? byId.get(b.model) : undefined;
    const root = b.row === 'skyline' ? skyline : chunkRoots[b.chunk];
    if (!m || !place(root, m, b.x, 0, b.z, b.face)) res.fallbackLots.push(b);
  }
  lamps.forEach((p, i) => {
    const m = lampModels.length ? lampModels[i % lampModels.length] : undefined;
    if (!m || !place(chunkRoots[p.chunk], m, p.x, p.y ?? 0, p.z, p.rot)) res.fallbackLamps.push(p);
  });

  chunkRoots.forEach((root, i) => {
    if (!root.children.length) return;
    const baked = bakeStatic(root);
    baked.name = `city-chunk-${i}`;
    res.group.add(baked);
  });
  if (skyline.children.length) res.group.add(bakeStatic(skyline));
  return res;
}
