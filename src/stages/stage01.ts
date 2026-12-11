// Test ground: T junction with parallel-parked cars on the far kerb of the cross street.
// Free-run only (no target spot); kept until Phase 1-16.
import type { ObstacleDef, StageDef } from './StageTypes';

const HALF_PI = Math.PI / 2;
const KERB_LANE_Z = 58.2; // centre of the parking lane along the far kerb (kerb at z = 60)
const SLOT_PITCH = 6.65; // spacing of the outer parked cars

const parked = (x: number, heading: number): ObstacleDef => ({
  kind: 'parkedCar',
  x,
  z: KERB_LANE_Z,
  width: 1.8,
  length: 4.2,
  heading,
});

export const stage01: StageDef = {
  id: 's01',
  name: 'テストグラウンド',
  timeLimit: 15,
  parTime: 6,
  start: { x: 1.4, z: 0, heading: 0, speed: 18 },
  floor: { kind: 'ground' },
  bounds: { minX: -40, maxX: 40, minZ: -15, maxZ: 63 },
  roads: [
    { kind: 'road', x: 0, z: 18.5, width: 10, length: 57, heading: 0 }, // approach, z = -10 … 47
    { kind: 'intersection', x: 0, z: 48.5, width: 10, length: 3, heading: 0 },
    { kind: 'road', x: 0, z: 55, width: 10, length: 90, heading: HALF_PI }, // cross street, z = 50 … 60
    { kind: 'crosswalk', x: 0, z: 14, width: 10, length: 4, heading: 0 },
  ],
  obstacles: [
    parked(-5.55, -HALF_PI),
    parked(5.55, HALF_PI),
    parked(-2 * SLOT_PITCH, -HALF_PI),
    parked(2 * SLOT_PITCH, HALF_PI),
  ],
  decor: {
    seed: 1,
    trees: 14,
    buildings: 'auto',
  },
};
