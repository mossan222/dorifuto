// Stage 1: T字路・横滑り縦列 (SPEC 6.3)
// Straight approach (+Z) into a T junction. On the far kerb of the cross street, cars are parallel
// parked with one gap straight ahead. A grip turn cannot get parallel inside the gap (it clips the
// parked cars); the intended line is: arrive fast in the left lane → Space + → at the yellow dashed
// line → swing 90° → slide sideways into the gap and stop.
import type { SpotDef } from '../gameplay/ParkingJudge';
import type { ObstacleDef, StageDef } from './StageTypes';

const HALF_PI = Math.PI / 2;
const KERB_LANE_Z = 58.2; // centre of the parking lane along the far kerb (kerb at z = 60)
const SLOT_PITCH = 6.65; // neighbouring frames start right at the target frame line

/** Parallel slot on the far kerb; heading points along the street (±X). */
const slot = (x: number, heading = HALF_PI): SpotDef => ({
  x,
  z: KERB_LANE_Z,
  heading,
  width: 3.0,
  length: 6.5,
  allowReverse: true,
});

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
  name: 'T字路・横滑り縦列',
  timeLimit: 15,
  parTime: 6,
  start: { x: 1.4, z: 0, heading: 0, speed: 18 },
  spot: slot(0),
  // open end of each neighbouring frame faces the target gap
  dummySpots: [slot(-SLOT_PITCH, -HALF_PI), slot(SLOT_PITCH), slot(-2 * SLOT_PITCH, -HALF_PI), slot(2 * SLOT_PITCH)],
  floor: { kind: 'ground' },
  bounds: { minX: -40, maxX: 40, minZ: -15, maxZ: 63 },
  roads: [
    { kind: 'road', x: 0, z: 18.5, width: 10, length: 57, heading: 0 }, // approach, z = -10 … 47
    { kind: 'intersection', x: 0, z: 48.5, width: 10, length: 3, heading: 0 },
    { kind: 'road', x: 0, z: 55, width: 10, length: 90, heading: HALF_PI }, // cross street, z = 50 … 60
    { kind: 'crosswalk', x: 0, z: 14, width: 10, length: 4, heading: 0 },
  ],
  obstacles: [
    // front / rear cars sit right at the gap (bumpers at |x| = 3.45): a grip turn clips them
    parked(-5.55, -HALF_PI),
    parked(5.55, HALF_PI),
    parked(-2 * SLOT_PITCH, -HALF_PI),
    parked(2 * SLOT_PITCH, HALF_PI),
  ],
  guides: [
    // approach line in the left lane …
    { kind: 'chevrons', x: 1.4, z: 36, heading: 0, width: 2.2, length: 14, count: 4 },
    // … "Space + → here" (tuned for coasting from the 18 m/s rolling start)
    { kind: 'dashLine', x: 0, z: 45, heading: 0, width: 9.4, length: 0.35 },
    { kind: 'chevrons', x: -0.6, z: 46.4, heading: -HALF_PI, width: 1.4, length: 5.6, count: 3 },
  ],
  decor: {
    seed: 1,
    trees: 14,
    buildings: 'auto',
  },
};
