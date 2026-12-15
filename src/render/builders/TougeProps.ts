// Touge props (SPEC_TOUGE_COURSE 3.3 / 3.4): the TougePropsLayout placements drawn as one InstancedMesh per
// (group cell × kind), one shared vertex-coloured Lambert material. Shapes are unit height, standing on
// y = 0: a procedural shape per kind, or — when the catalogue names a GLB that loaded — that model merged
// into one geometry with its material colours baked into vertex colours (no extra material / program).
import * as THREE from 'three';
import { TOUGE_PROPS_CATALOG, type TougePropKind } from '../../config/tougeAssets';
import { mulberry32 } from '../../physics/math2d';
import { cloneModel } from '../assetLoader';
import { merge, painted, place } from '../geometry';
import type { TougePropsLayout } from './TougePropsLayout';

const KINDS: readonly TougePropKind[] = ['cedar', 'pine', 'rock'];

/** Cedar: trunk + three narrow 7-sided cones (≈ 40 triangles), unit height. */
function cedar(): THREE.BufferGeometry {
  const parts = [place(painted(new THREE.CylinderGeometry(0.035, 0.05, 0.3, 5, 1, true), '#4a3426'), 0, 0.15, 0)];
  const tiers: [number, number, number, string][] = [
    [0.2, 0.42, 0.42, '#1d3a2a'],
    [0.16, 0.34, 0.62, '#22442f'],
    [0.11, 0.3, 0.82, '#285036'],
  ];
  for (const [r, h, y, c] of tiers) parts.push(place(painted(new THREE.ConeGeometry(r, h, 7, 1, true), c), 0, y, 0));
  return merge(parts);
}

/** Pine: trunk + flattened crowns (≈ 50 triangles), unit height. */
function pine(): THREE.BufferGeometry {
  const parts = [place(painted(new THREE.CylinderGeometry(0.03, 0.045, 0.7, 5, 1, true), '#5a3f2c'), 0, 0.35, 0)];
  const crowns: [number, number, number, string][] = [
    [0.26, 0.7, 0.07, '#2a4a2c'],
    [0.2, 0.86, -0.05, '#2f5531'],
    [0.14, 0.97, 0.03, '#356036'],
  ];
  for (const [r, y, dx, c] of crowns) {
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.scale(1, 0.45, 1);
    parts.push(place(painted(g, c), dx, y, 0));
  }
  return merge(parts);
}

/** Rock: a jittered icosahedron, unit height, its base slightly below 0. */
function rock(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.5, 0); // polyhedra are non-indexed
  const rng = mulberry32(0x50c4);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const seen = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let f = seen.get(key);
    if (f === undefined) seen.set(key, (f = 0.75 + rng() * 0.5));
    pos.setXYZ(i, pos.getX(i) * f * 1.3, pos.getY(i) * f + 0.4, pos.getZ(i) * f * 1.1);
  }
  g.computeVertexNormals();
  return painted(g, '#625a52');
}

const PROCEDURAL: Record<TougePropKind, () => THREE.BufferGeometry> = { cedar, pine, rock };

/** A loaded GLB as one unit-height geometry (position / normal / color / uv), or null. */
function fromGlb(id: string): THREE.BufferGeometry | null {
  const root = cloneModel(id, 'center');
  if (!root) return null;
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshLambertMaterial;
    c.copy(mat.color ?? c.set('#ffffff'));
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    parts.push(painted(g, c.getHex()));
  });
  if (!parts.length) return null;
  const geo = merge(parts);
  geo.computeBoundingBox();
  const h = geo.boundingBox!.max.y - geo.boundingBox!.min.y;
  if (!(h > 0)) return null;
  geo.scale(1 / h, 1 / h, 1 / h);
  return geo;
}

let shapes: Record<TougePropKind, THREE.BufferGeometry> | null = null;
let material: THREE.MeshLambertMaterial | null = null;

/** Unit-height shape of every kind: the catalogue's GLB if it loaded, else procedural. */
export function tougePropShapes(): Record<TougePropKind, THREE.BufferGeometry> {
  if (!shapes) {
    const out = {} as Record<TougePropKind, THREE.BufferGeometry>;
    for (const k of KINDS) {
      const def = TOUGE_PROPS_CATALOG[k];
      out[k] = (def.glb ? fromGlb(def.glb) : null) ?? PROCEDURAL[def.procedural]();
    }
    shapes = out;
  }
  return shapes;
}

export function buildTougeProps(layout: TougePropsLayout): THREE.Group {
  const group = new THREE.Group();
  group.name = 'touge-props';
  const geo = tougePropShapes();
  material ??= new THREE.MeshLambertMaterial({ vertexColors: true });
  const buckets = new Map<string, number[]>();
  layout.props.forEach((p, i) => {
    const key = `${p.group}:${p.kind}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(i);
  });
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  for (const [key, list] of buckets) {
    const kind = key.split(':')[1] as TougePropKind;
    const im = new THREE.InstancedMesh(geo[kind], material, list.length);
    im.name = `props-${key}`;
    list.forEach((pi, n) => {
      const p = layout.props[pi];
      q.setFromAxisAngle(up, p.yaw);
      pos.set(p.x, p.y, p.z);
      scl.setScalar(p.scale);
      im.setMatrixAt(n, m.compose(pos, q, scl));
    });
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  }
  return group;
}
