// Bayside Highway (beginner sprint, SPEC 8.2). Gates / traffic are filled in at TASKS 2-10.
import type { CourseDef } from './CourseTypes';

export const bayside: CourseDef = {
  id: 'bayside',
  version: 1,
  name: 'BAYSIDE HIGHWAY',
  subtitle: 'ベイサイド・ハイウェイ',
  difficulty: 1,
  type: 'sprint',
  origin: { x: 0, y: 14, z: 0, heading: 0 },
  path: [
    { kind: 'straight', length: 200 }, // start straight
    { kind: 'arc', radius: 250, angle: 45 }, // grip-able right
    { kind: 'straight', length: 120 }, // gate G1
    { kind: 'arc', radius: 160, angle: -60 }, // first drift point
    { kind: 'straight', length: 90 }, // CP1
    { kind: 'arc', radius: 140, angle: 35 }, // S-bend
    { kind: 'arc', radius: 140, angle: -35 },
    { kind: 'straight', length: 150, rise: 4 }, // left merge
    { kind: 'arc', radius: 120, angle: 90 }, // the 90° right (Lv3)
    { kind: 'straight', length: 140, rise: -4 }, // G2 / CP2
    { kind: 'arc', radius: 200, angle: -40 },
    { kind: 'straight', length: 400, rise: -2 }, // G3, goal 1720, run-off
  ],
  lanes: 3,
  extraLanes: [{ side: 'left', sStart: 960, sTaper: 1020, sEnd: 1090 }],
  startS: 30,
  startLane: 1,
  goalS: 1720,
  checkpoints: [700, 1300],
  gates: [],
  traffic: { seed: 101, laneChangeProb: 0.1, streams: [] },
  timeLimit: 90,
  medals: { gold: 35.5, silver: 38.0, bronze: 42.0 },
  scenery: { seed: 11, frontDensity: 0.9 },
};
