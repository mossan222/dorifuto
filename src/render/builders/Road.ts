// Roads: asphalt, edge lines, dashed centre line, crosswalks, raised tiled sidewalks.
// Everything of one material is merged into a single mesh.
import * as THREE from 'three';
import { PALETTE } from '../../config/palette';
import { forwardOf, rightOf } from '../../physics/math2d';
import type { StageDef } from '../../stages/StageTypes';
import { groundRect, merge, place, scaleUV } from '../geometry';
import { asphaltTexture, sidewalkTexture } from '../textures';
import { CITY, rectPolygon, polygonsOverlap, type CityLayout, type Rect } from './CityLayout';

const LINE_W = 0.15;
const LINE_Y = 0.01;
const EDGE_INSET = 0.35;
const DASH = 3;
const GAP = 3;

function rectGeo(r: Rect, y: number, uvScale?: number): THREE.BufferGeometry {
  const g = groundRect(r.w, r.l);
  if (uvScale) scaleUV(g, r.w / uvScale, r.l / uvScale);
  return place(g, r.x, y, r.z, r.heading);
}

export function buildRoads(stage: StageDef, city: CityLayout): THREE.Group {
  const group = new THREE.Group();
  const asphaltGeos: THREE.BufferGeometry[] = [];
  const lineGeos: THREE.BufferGeometry[] = [];

  // painted lines must not run through parking spots, crosswalks or across a junction mouth
  const noPaint = [
    ...stage.roads
      .filter((r) => r.kind === 'intersection')
      .map((r) => rectPolygon({ x: r.x, z: r.z, w: r.width, l: r.length, heading: r.heading })),
    ...[stage.spot, ...stage.dummySpots].map((s) =>
      rectPolygon({ x: s.x, z: s.z, w: s.width, l: s.length, heading: s.heading }, 0.8),
    ),
    ...stage.roads.filter((r) => r.kind === 'crosswalk').map((c) => rectPolygon({ x: c.x, z: c.z, w: c.width, l: c.length, heading: c.heading }, 0.6)),
  ];
  const paintable = (r: Rect) => !noPaint.some((p) => polygonsOverlap(rectPolygon(r), p));

  for (const road of stage.roads) {
    const r: Rect = { x: road.x, z: road.z, w: road.width, l: road.length, heading: road.heading };
    const [fx, fz] = forwardOf(road.heading);
    const [rx, rz] = rightOf(road.heading);
    const at = (across: number, along: number) => [road.x + rx * across + fx * along, road.z + rz * across + fz * along];

    if (road.kind === 'crosswalk') {
      // stripes run along the road direction, repeated across it
      const n = Math.floor(road.width / 0.9);
      const start = -((n - 1) * 0.9) / 2;
      for (let i = 0; i < n; i++) {
        const [x, z] = at(start + i * 0.9, 0);
        lineGeos.push(place(groundRect(0.45, road.length), x, LINE_Y, z, road.heading));
      }
      continue;
    }

    asphaltGeos.push(rectGeo(r, 0, 8));
    if (road.kind !== 'road') continue;

    // solid edge lines, split into dashes-sized pieces so spots/crosswalks can cut them
    const half = road.length / 2;
    for (const side of [-1, 1]) {
      for (let s = -half; s < half; s += 1) {
        const len = Math.min(1, half - s);
        const [x, z] = at(side * (road.width / 2 - EDGE_INSET), s + len / 2);
        const seg: Rect = { x, z, w: LINE_W, l: len, heading: road.heading };
        if (paintable(seg)) lineGeos.push(rectGeo(seg, LINE_Y));
      }
    }
    // dashed centre line
    for (let s = -half + 1; s + DASH < half; s += DASH + GAP) {
      const [x, z] = at(0, s + DASH / 2);
      const seg: Rect = { x, z, w: LINE_W, l: DASH, heading: road.heading };
      if (paintable(seg)) lineGeos.push(rectGeo(seg, LINE_Y));
    }
  }

  const asphaltMat = new THREE.MeshLambertMaterial({ color: '#ffffff', map: asphaltTexture() });
  if (asphaltGeos.length) {
    const m = new THREE.Mesh(merge(asphaltGeos), asphaltMat);
    m.receiveShadow = true;
    group.add(m);
  }
  if (lineGeos.length) {
    const m = new THREE.Mesh(
      merge(lineGeos),
      new THREE.MeshLambertMaterial({
        color: PALETTE.lineWhite,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    m.receiveShadow = true;
    group.add(m);
  }

  // raised sidewalks: curb box (sides) + tiled top
  if (city.sidewalks.length) {
    const h = CITY.sidewalkHeight;
    const curbGeos = city.sidewalks.map((r) => place(new THREE.BoxGeometry(r.w, h, r.l), r.x, h / 2, r.z, r.heading));
    const topGeos = city.sidewalks.map((r) => rectGeo(r, h + 0.002, 2));
    const curb = new THREE.Mesh(merge(curbGeos), new THREE.MeshLambertMaterial({ color: PALETTE.curb }));
    curb.receiveShadow = true;
    const top = new THREE.Mesh(merge(topGeos), new THREE.MeshLambertMaterial({ map: sidewalkTexture() }));
    top.receiveShadow = true;
    group.add(curb, top);
  }

  return group;
}
