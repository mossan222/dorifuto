// StageDef → THREE.Group. Phase 1: minimal visuals (ground grid, road planes, obstacle boxes, spot).
// Obstacles are visual only until collision is added in Phase 2 (TASKS 2-1/2-2).
import * as THREE from 'three';
import type { StageDef } from '../stages/StageTypes';
import { buildSpot } from './builders/ParkingSpot';

export interface StageView {
  group: THREE.Group;
  update(time: number): void;
}

const cache = new Map<string, StageView>();

const OBSTACLE_COLOR: Record<string, string> = {
  wall: '#c9c2b4',
  building: '#7fc8f8',
  parkedCar: '#5c7cfa',
  pylon: '#ff8a1f',
  planter: '#5cbf6a',
  guardrail: '#d0d4da',
};

function build(stage: StageDef): StageView {
  const group = new THREE.Group();
  const b = stage.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const sizeX = b.maxX - b.minX + 80;
  const sizeZ = b.maxZ - b.minZ + 80;

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(sizeX, sizeZ),
    new THREE.MeshLambertMaterial({ color: '#9ccf7f' }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, -0.01, cz);
  group.add(ground);

  const grid = new THREE.GridHelper(Math.max(sizeX, sizeZ), Math.max(sizeX, sizeZ) / 2, '#6f9c5c', '#86b86f');
  grid.position.set(cx, 0.0, cz);
  group.add(grid);

  const asphalt = new THREE.MeshLambertMaterial({ color: '#4a4e5a' });
  const stripe = new THREE.MeshBasicMaterial({ color: '#f5f5f0' });
  for (const r of stage.roads) {
    if (r.kind === 'crosswalk') {
      const n = Math.floor(r.width / 1.0);
      for (let i = 0; i < n; i++) {
        const s = new THREE.Mesh(new THREE.PlaneGeometry(0.5, r.length), stripe);
        s.rotation.x = -Math.PI / 2;
        const lx = -r.width / 2 + 0.5 + i * 1.0;
        s.position.set(r.x + lx * Math.cos(r.heading), 0.008, r.z - lx * Math.sin(r.heading));
        group.add(s);
      }
      continue;
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(r.width, r.length), asphalt);
    m.rotation.set(-Math.PI / 2, r.heading, 0, 'YXZ');
    m.position.set(r.x, 0.004, r.z);
    group.add(m);
  }

  for (const o of stage.obstacles) {
    const h = o.height ?? (o.kind === 'parkedCar' ? 1.4 : o.kind === 'pylon' ? 0.7 : 1.0);
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(o.width, h, o.length),
      new THREE.MeshLambertMaterial({ color: OBSTACLE_COLOR[o.kind] ?? '#cccccc', flatShading: true }),
    );
    m.position.set(o.x, h / 2, o.z);
    m.rotation.y = o.heading;
    group.add(m);
  }

  const spot = buildSpot(stage.spot, stage.dummySpots);
  group.add(spot.group);

  return { group, update: (t) => spot.update(t) };
}

export function getStageView(stage: StageDef): StageView {
  let v = cache.get(stage.id);
  if (!v) {
    v = build(stage);
    cache.set(stage.id, v);
  }
  return v;
}
