// Low-poly box truck for the traffic (SPEC 4.1): cab + cargo box on a dark chassis, 6 wheels.
// Static parts only (traffic is drawn instanced, see render/TrafficView.ts). Car local frame:
// origin at the footprint centre on the ground, +Z forward, +X left.
import * as THREE from 'three';
import { merge, place } from '../geometry';
import { pn } from './proceduralCar';

export interface TruckDims {
  length: number;
  width: number;
  height: number;
}

/** Part geometries (wheels already placed at their hubs). */
export interface TruckGeometries {
  paint: THREE.BufferGeometry; // cab (tinted per car)
  cargo: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  tail: THREE.BufferGeometry;
  tire: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
}

const WHEEL_R = 0.5;
const WHEEL_W = 0.36;
const CAB_LEN = 2.1;
const CHASSIS_Y = 0.75;
const CARGO_Y = 0.95; // cargo floor

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return pn(place(new THREE.BoxGeometry(w, h, d), x, y, z));
}

const cache = new Map<string, TruckGeometries>();

export function getTruckGeometries(dims: TruckDims): TruckGeometries {
  const key = `${dims.length}:${dims.width}:${dims.height}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const L = dims.length;
  const W = dims.width;
  const H = dims.height;
  const hl = L / 2;
  const cabZ = hl - CAB_LEN / 2;
  const cabTop = H - 0.5;

  const paint = merge([
    box(W, cabTop - 0.9, CAB_LEN - 0.1, 0, (0.9 + cabTop) / 2, cabZ - 0.05), // cab
    box(W - 0.25, H - 0.1 - cabTop, CAB_LEN - 0.8, 0, (cabTop + H - 0.1) / 2, cabZ - 0.35), // roof fairing
  ]);
  const cargoLen = L - CAB_LEN - 0.2;
  const cargo = box(W, H - CARGO_Y, cargoLen, 0, (CARGO_Y + H) / 2, -hl + cargoLen / 2);
  const trim = merge([
    box(W - 0.5, 0.35, L - 0.6, 0, CHASSIS_Y, 0), // chassis
    box(W, 0.35, 0.2, 0, 0.6, hl - 0.1), // front bumper
    box(W * 0.55, 0.5, 0.04, 0, 1.3, hl - 0.03), // grille
    box(W - 0.2, 0.25, 0.15, 0, 0.55, -hl + 0.1), // rear bumper
    box(0.08, 0.5, 1.0, W / 2 - 0.1, 0.75, -hl + 2.0), // side guards
    box(0.08, 0.5, 1.0, -W / 2 + 0.1, 0.75, -hl + 2.0),
  ]);
  const glass = merge([
    box(W - 0.3, 0.75, 0.04, 0, cabTop - 0.5, hl - 0.07), // windshield
    box(0.04, 0.6, 0.8, W / 2 + 0.005, cabTop - 0.45, hl - 0.6),
    box(0.04, 0.6, 0.8, -W / 2 - 0.005, cabTop - 0.45, hl - 0.6),
  ]);
  const head = merge([1, -1].map((sx) => box(0.36, 0.18, 0.05, sx * (W / 2 - 0.3), 0.95, hl - 0.07)));
  const tail = merge([1, -1].map((sx) => box(0.3, 0.14, 0.04, sx * (W / 2 - 0.3), 0.55, -hl)));

  const tireG = pn(new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, 12).rotateZ(Math.PI / 2));
  const rimG = pn(new THREE.CylinderGeometry(WHEEL_R * 0.55, WHEEL_R * 0.55, WHEEL_W + 0.02, 6).rotateZ(Math.PI / 2));
  const wx = W / 2 - WHEEL_W / 2 - 0.05;
  const tires: THREE.BufferGeometry[] = [];
  const rims: THREE.BufferGeometry[] = [];
  for (const z of [hl - 1.2, -hl + 2.4, -hl + 1.3]) {
    for (const sx of [1, -1]) {
      tires.push(tireG.clone().translate(sx * wx, WHEEL_R, z));
      rims.push(rimG.clone().translate(sx * wx, WHEEL_R, z));
    }
  }

  const g: TruckGeometries = { paint, cargo, trim, glass, head, tail, tire: merge(tires), rim: merge(rims) };
  cache.set(key, g);
  return g;
}

/** Left-side blinker lamp positions (front, rear) in car local coordinates. */
export function truckBlinkerPositions(dims: TruckDims): [number, number, number][] {
  const hl = dims.length / 2;
  const x = dims.width / 2 - 0.1;
  return [
    [x, 0.95, hl - 0.06],
    [x, 0.55, -hl - 0.01],
  ];
}
