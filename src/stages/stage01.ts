// Stage 1: ストレート一発停め (SPEC 6.3)
import type { SpotDef } from '../gameplay/ParkingJudge';
import type { StageDef } from './StageTypes';

const spot = (x: number): SpotDef => ({ x, z: 72, heading: 0, width: 2.5, length: 5.0, allowReverse: false });

export const stage01: StageDef = {
  id: 's01',
  name: 'ストレート一発停め',
  timeLimit: 12,
  parTime: 5,
  start: { x: 0, z: 0, heading: 0, speed: 12 },
  spot: spot(0),
  dummySpots: [spot(-2.6), spot(2.6)],
  floor: { kind: 'ground' },
  bounds: { minX: -30, maxX: 30, minZ: -20, maxZ: 90 },
  roads: [
    { kind: 'road', x: 0, z: 32.5, width: 10, length: 85, heading: 0 },
    { kind: 'crosswalk', x: 0, z: 30, width: 10, length: 4, heading: 0 },
  ],
  obstacles: [
    { kind: 'building', x: 0, z: 78, width: 24, length: 4, heading: 0, height: 8 },
    { kind: 'parkedCar', x: -2.6, z: 72, width: 1.8, length: 4.2, heading: 0 },
    { kind: 'parkedCar', x: 2.6, z: 72, width: 1.8, length: 4.2, heading: 0 },
  ],
  decor: {
    seed: 1,
    trees: 14,
    buildings: 'auto',
    cones: [
      [5.6, 64],
      [5.6, 66],
      [-5.6, 65],
      [5.6, 3],
    ],
  },
};
