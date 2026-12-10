// Painted driving guides (SPEC 6.4): chevron arrows and a dashed "start the drift here" line.
// All guides of a stage are merged into one mesh.
import * as THREE from 'three';
import { PALETTE } from '../../config/palette';
import { forwardOf, rightOf } from '../../physics/math2d';
import type { GuideDef } from '../../stages/StageTypes';
import { groundRect, merge, place } from '../geometry';

const Y = 0.011;
const ARM = 0.32; // chevron arm thickness
const DASH = 0.9;
const GAP = 0.55;

function chevrons(g: GuideDef, out: THREE.BufferGeometry[]): void {
  const [fx, fz] = forwardOf(g.heading);
  const [rx, rz] = rightOf(g.heading);
  const at = (across: number, along: number): [number, number] => [
    g.x + rx * across + fx * along,
    g.z + rz * across + fz * along,
  ];
  const n = g.count ?? 3;
  const cell = g.length / n;
  const depth = cell * 0.6;
  const half = g.width / 2;
  for (let i = 0; i < n; i++) {
    const tip = -g.length / 2 + cell * (i + 0.5) + depth / 2; // along, the point of the "^"
    for (const side of [-1, 1]) {
      // arm from the tip back to the outer corner
      const [ax, az] = at(0, tip);
      const [bx, bz] = at(side * half, tip - depth);
      const len = Math.hypot(bx - ax, bz - az);
      out.push(place(groundRect(ARM, len + ARM * 0.5), (ax + bx) / 2, Y, (az + bz) / 2, Math.atan2(bx - ax, bz - az)));
    }
  }
}

function dashLine(g: GuideDef, out: THREE.BufferGeometry[]): void {
  const [rx, rz] = rightOf(g.heading);
  const n = Math.max(1, Math.floor((g.width + GAP) / (DASH + GAP)));
  const span = n * DASH + (n - 1) * GAP;
  for (let i = 0; i < n; i++) {
    const a = -span / 2 + DASH / 2 + i * (DASH + GAP);
    out.push(place(groundRect(DASH, g.length), g.x + rx * a, Y, g.z + rz * a, g.heading));
  }
}

export function buildGuides(guides: readonly GuideDef[]): THREE.Object3D | null {
  if (!guides.length) return null;
  const geos: THREE.BufferGeometry[] = [];
  for (const g of guides) {
    if (g.kind === 'chevrons') chevrons(g, geos);
    else dashLine(g, geos);
  }
  const mesh = new THREE.Mesh(
    merge(geos),
    new THREE.MeshLambertMaterial({ color: PALETTE.guidePaint, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  mesh.receiveShadow = true;
  return mesh;
}
