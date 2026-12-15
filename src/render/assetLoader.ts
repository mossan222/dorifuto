// GLB asset loader with a per-file cache. Each file is fetched once; placements clone the cached
// scene (geometry / materials shared). Bounding boxes are measured so clones can be grounded at
// y = 0 and centred. A file that fails to load resolves to null and callers fall back to
// procedural meshes, so a missing asset never stops the game.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY_ASSET_ROOT } from '../config/cityAssets';

interface Entry {
  scene: THREE.Object3D;
  box: THREE.Box3;
}

export type Anchor = 'center' | 'origin';

const loader = new GLTFLoader();
const entries = new Map<string, Entry | null>();
const pending = new Map<string, Promise<Entry | null>>();
/** One Lambert material per kit texture: all Kenney models of a kit share one colormap. */
const sharedMaterials = new Map<string, THREE.Material>();

/** ids are relative to the city kit, or from the site root when they start with `models/` (touge props, SPEC_TOUGE_COURSE 3.4). */
const urlOf = (id: string) => `${import.meta.env.BASE_URL}${id.startsWith('models/') ? '' : CITY_ASSET_ROOT}${id}.glb`;

function shareMaterial(id: string, mat: THREE.Material): THREE.Material {
  const kit = id.split('/')[0];
  const src = mat as THREE.MeshStandardMaterial;
  const key = `${kit}|${mat.name}|${src.map ? 'map' : src.color?.getHexString()}`;
  let m = sharedMaterials.get(key);
  if (!m) {
    // Lambert: matches the rest of the scene (and is cheaper); Kenney materials are non-metallic.
    m = new THREE.MeshLambertMaterial({
      name: mat.name,
      map: src.map ?? null,
      color: src.color ?? 0xffffff,
      side: mat.side,
      transparent: mat.transparent,
      alphaTest: mat.alphaTest,
    });
    if (src.map) src.map.anisotropy = 4;
    sharedMaterials.set(key, m);
  }
  return m;
}

function prepare(id: string, scene: THREE.Object3D): Entry {
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.geometry.deleteAttribute('tangent'); // unused without normal maps
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((m) => shareMaterial(id, m))
      : shareMaterial(id, mesh.material);
  });
  scene.updateMatrixWorld(true);
  return { scene, box: new THREE.Box3().setFromObject(scene) };
}

/** Load (once) and cache a model. Resolves to null on failure. */
export function loadModel(id: string): Promise<Entry | null> {
  const done = entries.get(id);
  if (done !== undefined) return Promise.resolve(done);
  let p = pending.get(id);
  if (!p) {
    p = loader
      .loadAsync(urlOf(id))
      .then((gltf) => prepare(id, gltf.scene))
      .catch((err: unknown) => {
        console.warn(`[assets] ${id}.glb failed to load, using fallback`, err);
        return null;
      })
      .then((e) => {
        entries.set(id, e);
        pending.delete(id);
        return e;
      });
    pending.set(id, p);
  }
  return p;
}

/** Load every model in parallel. Never rejects; failures are cached as missing. */
export async function preloadModels(
  ids: readonly string[],
  onProgress?: (loaded: number, total: number) => void,
): Promise<void> {
  let loaded = 0;
  onProgress?.(0, ids.length);
  await Promise.all(
    ids.map((id) =>
      loadModel(id).then(() => {
        loaded++;
        onProgress?.(loaded, ids.length);
      }),
    ),
  );
}

/** Bounding-box size in model units, or null if the model is not loaded. */
export function modelSize(id: string): THREE.Vector3 | null {
  const e = entries.get(id);
  return e ? e.box.getSize(new THREE.Vector3()) : null;
}

/**
 * Clone a cached model wrapped in a pivot group, grounded so its lowest point is at y = 0.
 * 'center' also centres the bounding box on XZ; 'origin' keeps the model's own XZ pivot.
 */
export function cloneModel(id: string, anchor: Anchor = 'center'): THREE.Group | null {
  const e = entries.get(id);
  if (!e) return null;
  const pivot = new THREE.Group();
  const inner = e.scene.clone();
  const c = e.box.getCenter(new THREE.Vector3());
  inner.position.set(anchor === 'center' ? -c.x : 0, -e.box.min.y, anchor === 'center' ? -c.z : 0);
  pivot.add(inner);
  return pivot;
}

/**
 * Bake a static hierarchy of clones into one merged mesh per material (world transforms applied):
 * the whole city then costs a couple of draw calls. Meshes that cannot be merged are kept as is.
 */
export function bakeStatic(root: THREE.Object3D): THREE.Group {
  root.updateMatrixWorld(true);
  const out = new THREE.Group();
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    if (Array.isArray(mesh.material)) {
      const m = new THREE.Mesh(g, mesh.material);
      m.castShadow = m.receiveShadow = true;
      out.add(m);
      return;
    }
    const list = buckets.get(mesh.material) ?? [];
    list.push(g);
    buckets.set(mesh.material, list);
  });
  for (const [mat, geos] of buckets) {
    const allIndexed = geos.every((g) => g.index);
    const merged = mergeGeometries(allIndexed ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g)), false);
    const parts = merged ? [merged] : geos;
    for (const g of parts) {
      const m = new THREE.Mesh(g, mat);
      m.castShadow = m.receiveShadow = true;
      out.add(m);
    }
    if (merged) geos.forEach((g) => g.dispose());
  }
  return out;
}
