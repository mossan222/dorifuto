// Street props as InstancedMeshes (one draw call per prop type):
// cone-type trees, round trees, street lamps, guardrail segments, traffic cones.
import * as THREE from 'three';
import { PALETTE } from '../../config/palette';
import { merge, painted, place } from '../geometry';
import { CITY, mulberry32, type CityLayout, type PropPlacement } from './CityLayout';

let geoCache: Record<string, THREE.BufferGeometry> | null = null;

function propGeometries(): Record<string, THREE.BufferGeometry> {
  if (geoCache) return geoCache;
  const trunk = () => painted(place(new THREE.CylinderGeometry(0.13, 0.17, 1.4, 6), 0, 0.7, 0), PALETTE.trunk);
  geoCache = {
    // two stacked cones
    treeCone: merge([
      trunk(),
      painted(place(new THREE.ConeGeometry(1.35, 2.2, 7), 0, 2.2, 0), PALETTE.leafDark),
      painted(place(new THREE.ConeGeometry(1.0, 1.8, 7), 0, 3.3, 0), PALETTE.leaf),
    ]),
    // faceted ball canopy
    treeRound: merge([
      trunk(),
      painted(place(new THREE.IcosahedronGeometry(1.35, 0), 0, 2.6, 0), PALETTE.leaf),
      painted(place(new THREE.IcosahedronGeometry(0.85, 0), 0.6, 3.3, 0.3), PALETTE.leafDark),
    ]),
    // pole + arm (+X) + head
    lamp: merge([
      painted(place(new THREE.CylinderGeometry(0.07, 0.1, 5.2, 6), 0, 2.6, 0), PALETTE.lampPole),
      painted(place(new THREE.BoxGeometry(1.5, 0.08, 0.08), 0.7, 5.1, 0), PALETTE.lampPole),
      painted(place(new THREE.BoxGeometry(0.55, 0.14, 0.3), 1.35, 5.0, 0), PALETTE.lampHead),
    ]),
    // one 4 m guardrail segment along local Z (post at each end + beam)
    guardrail: merge([
      painted(place(new THREE.BoxGeometry(0.1, 0.75, 0.1), 0, 0.375, -CITY.guardrailLength / 2 + 0.1), PALETTE.guardPost),
      painted(place(new THREE.BoxGeometry(0.1, 0.75, 0.1), 0, 0.375, CITY.guardrailLength / 2 - 0.1), PALETTE.guardPost),
      painted(place(new THREE.BoxGeometry(0.06, 0.3, CITY.guardrailLength), -0.06, 0.58, 0), PALETTE.guardrail),
    ]),
    cone: merge([
      painted(place(new THREE.BoxGeometry(0.42, 0.05, 0.42), 0, 0.025, 0), PALETTE.coneBase),
      painted(place(new THREE.ConeGeometry(0.17, 0.62, 8), 0, 0.36, 0), PALETTE.cone),
      painted(place(new THREE.CylinderGeometry(0.105, 0.125, 0.1, 8), 0, 0.4, 0), PALETTE.coneStripe),
    ]),
  };
  return geoCache;
}

const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const v = new THREE.Vector3();
const sc = new THREE.Vector3();
const col = new THREE.Color();

function instanced(
  geo: THREE.BufferGeometry,
  items: PropPlacement[],
  y: number,
  tint?: (i: number, c: THREE.Color) => void,
): THREE.InstancedMesh | null {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  items.forEach((p, i) => {
    q.setFromAxisAngle(up, p.rot);
    m4.compose(v.set(p.x, y, p.z), q, sc.setScalar(p.scale));
    mesh.setMatrixAt(i, m4);
    if (tint) {
      tint(i, col);
      mesh.setColorAt(i, col);
    }
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export function buildProps(city: CityLayout, seed: number): THREE.Group {
  const group = new THREE.Group();
  const g = propGeometries();
  const rnd = mulberry32(seed * 131 + 3);
  const tint = (_: number, c: THREE.Color) => c.setRGB(0.85 + rnd() * 0.25, 0.9 + rnd() * 0.15, 0.85 + rnd() * 0.2);
  const swY = CITY.sidewalkHeight;

  const parts = [
    instanced(g.treeCone, city.trees.filter((t) => t.kind === 0), swY, tint),
    instanced(g.treeRound, city.trees.filter((t) => t.kind === 1), swY, tint),
    instanced(g.lamp, city.lamps, swY),
    instanced(g.guardrail, city.guardrails, swY),
    instanced(g.cone, city.cones, swY),
  ];
  for (const p of parts) if (p) group.add(p);
  return group;
}
