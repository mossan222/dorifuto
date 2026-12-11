// Far skyline silhouettes (SPEC 8.5): one InstancedMesh per size prototype (6 draw calls for
// hundreds of towers). They stand beyond the scene fog's end (650 m), so the material swaps the fog
// for its own longer aerial-perspective haze that reaches the horizon colour before the far plane.
import * as THREE from 'three';
import { SILHOUETTE } from '../../config/highwayCity';
import { PALETTE } from '../../config/palette';
import { towerTexture } from '../textures';
import type { SilhouetteTower } from './HighwayCityLayout';

const ROOF_UV = 0.02; // plain band corner of the tower texture

/** Unit box (base at y = 0) whose facade UVs tile per bay / floor for the prototype's nominal size. */
function prototypeGeometry(p: { w: number; d: number; h: number }): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const floors = Math.max(1, Math.round(p.h / SILHOUETTE.FLOOR));
  for (let i = 0; i < uv.count; i++) {
    const face = Math.floor(i / 4); // px, nx, py, ny, pz, nz
    if (face === 2 || face === 3) {
      uv.setXY(i, ROOF_UV, ROOF_UV);
      continue;
    }
    const width = face < 2 ? p.d : p.w;
    uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(width / SILHOUETTE.BAY)), uv.getY(i) * floors);
  }
  return g;
}

function hazeMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map: towerTexture() });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHazeNear = { value: SILHOUETTE.HAZE_NEAR };
    shader.uniforms.uHazeFar = { value: SILHOUETTE.HAZE_FAR };
    shader.uniforms.uHazeMax = { value: SILHOUETTE.HAZE_MAX };
    shader.fragmentShader =
      'uniform float uHazeNear;\nuniform float uHazeFar;\nuniform float uHazeMax;\n' +
      shader.fragmentShader.replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(uHazeNear, uHazeFar, vFogDepth) * uHazeMax);
#endif`,
      );
  };
  return mat;
}

export function buildSkylineTowers(towers: readonly SilhouetteTower[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'skyline-towers';
  if (!towers.length) return group;
  const mat = hazeMaterial();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  SILHOUETTE.PROTOTYPES.forEach((p, pi) => {
    const list = towers.filter((t) => t.proto === pi);
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(prototypeGeometry(p), mat, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.heading);
      m.compose(pos.set(t.x, 0, t.z), q, scl.set(t.w, t.h, t.l));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, col.set(PALETTE.towerTints[t.tint % PALETTE.towerTints.length]));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
  });
  return group;
}
