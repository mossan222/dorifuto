// Buildings: boxes with tiled window facades (canvas texture), merged per wall colour.
import * as THREE from 'three';
import { PALETTE } from '../../config/palette';
import { merge, place } from '../geometry';
import { facadeTexture } from '../textures';
import { HIGHWAY_CITY } from '../../config/highwayCity';
import { mulberry32, type BuildingLot } from './layoutUtils';

const BAY_W = 3; // m per window bay
const ROOF_UV = 0.05; // texture corner that is plain wall

/** Box with world-scaled facade UVs (windows tile per bay / floor, roof is plain wall). */
function buildingGeo(b: BuildingLot): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(b.w, b.h, b.l);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const face = Math.floor(i / 4); // px, nx, py, ny, pz, nz
    if (face === 2 || face === 3) {
      uv.setXY(i, ROOF_UV, ROOF_UV);
      continue;
    }
    const width = face < 2 ? b.l : b.w;
    uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(width / BAY_W)), uv.getY(i) * (b.h / HIGHWAY_CITY.FLOOR_HEIGHT));
  }
  return place(g, b.x, b.h / 2, b.z, b.heading);
}

export function buildBuildings(lots: BuildingLot[], seed: number): THREE.Group {
  const group = new THREE.Group();
  const byColor = new Map<number, THREE.BufferGeometry[]>();
  const roofGeos: THREE.BufferGeometry[] = [];
  const rnd = mulberry32(seed * 31 + 5);

  for (const b of lots) {
    const list = byColor.get(b.color) ?? [];
    list.push(buildingGeo(b));
    byColor.set(b.color, list);
    // rooftop units (AC boxes / stair house)
    const units = 1 + Math.floor(rnd() * 2);
    for (let i = 0; i < units; i++) {
      const w = 1.2 + rnd() * 1.8;
      const l = 1.2 + rnd() * 1.8;
      const h = 0.6 + rnd() * 1.0;
      const ox = (rnd() - 0.5) * Math.max(0, b.w - w - 1);
      const oz = (rnd() - 0.5) * Math.max(0, b.l - l - 1);
      const c = Math.cos(b.heading);
      const s = Math.sin(b.heading);
      roofGeos.push(
        place(new THREE.BoxGeometry(w, h, l), b.x + ox * c + oz * s, b.h + h / 2, b.z - ox * s + oz * c, b.heading),
      );
    }
  }

  for (const [color, geos] of byColor) {
    const wall = PALETTE.buildings[color % PALETTE.buildings.length];
    const mesh = new THREE.Mesh(merge(geos), new THREE.MeshLambertMaterial({ map: facadeTexture(wall) }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (roofGeos.length) {
    const roof = new THREE.Mesh(
      merge(roofGeos),
      new THREE.MeshLambertMaterial({ color: PALETTE.roofUnit, flatShading: true }),
    );
    roof.castShadow = true;
    group.add(roof);
  }
  return group;
}
