// Bayside Highway (beginner sprint, SPEC 8.2): 3 gates (straight centre / 135° right exit inside /
// 90° left exit inside on the slow lane) and three lane streams of traffic.
// Main corners (R90–125) sit below the full-speed grip radius (≈ 50² / GRIP_LAT_ACCEL ≈ 156 m):
// flat-out grip runs wide, a tight drift (+ mini-turbo) holds the inside line.
import type { CourseDef } from './CourseTypes';

export const bayside: CourseDef = {
  id: 'bayside',
  version: 2,
  name: 'BAYSIDE HIGHWAY',
  subtitle: 'ベイサイド・ハイウェイ',
  difficulty: 1,
  type: 'sprint',
  origin: { x: 0, y: 14, z: 0, heading: 0 },
  path: [
    { kind: 'straight', length: 200 }, // start straight
    { kind: 'arc', radius: 170, angle: 50 }, // warm-up right (grip-able)
    { kind: 'straight', length: 140 }, // gate G1
    { kind: 'arc', radius: 100, angle: -95 }, // first drift point (Lv2–3)
    { kind: 'straight', length: 120 }, // CP1
    { kind: 'arc', radius: 115, angle: 60 }, // S-bend 1 (right) …
    { kind: 'arc', radius: 115, angle: -60 }, // … flick back left
    { kind: 'straight', length: 160, rise: 4 }, // left merge
    { kind: 'arc', radius: 90, angle: 135 }, // the 135° right (Lv3 showpiece)
    { kind: 'straight', length: 150, rise: -4 }, // G2 / CP2
    { kind: 'arc', radius: 125, angle: -50 }, // S-bend 2 (left) …
    { kind: 'arc', radius: 125, angle: 50 }, // … flick back right
    { kind: 'straight', length: 140 },
    { kind: 'arc', radius: 105, angle: -90 }, // the 90° left
    { kind: 'straight', length: 130 }, // G3 / CP3
    { kind: 'arc', radius: 170, angle: 35 }, // final kink
    { kind: 'straight', length: 440, rise: -2 }, // goal 2510, run-off
  ],
  lanes: 3,
  extraLanes: [{ side: 'left', sStart: 1030, sTaper: 1100, sEnd: 1170 }],
  startS: 30,
  startLane: 1,
  goalS: 2510,
  checkpoints: [700, 1450, 2120],
  gates: [
    { s: 420, lane: 1 }, // G1: straight, centre lane (beginner)
    { s: 1395, lane: 2 }, // G2: exit of the 135° right, inside lane
    { s: 2068, lane: 0 }, // G3: exit of the 90° left, inside = slow lane
  ],
  traffic: {
    seed: 101,
    laneChangeProb: 0.35,
    streams: [
      { lane: 0, speed: 20, meet: [130, 200], truckRatio: 0.3 },
      { lane: 1, speed: 24, meet: [150, 230], truckRatio: 0.1 },
      { lane: 2, speed: 28, meet: [200, 300], truckRatio: 0 },
    ],
  },
  timeLimit: 120,
  medals: { gold: 52.0, silver: 57.0, bronze: 66.0 },
  scenery: { seed: 11, frontDensity: 0.9 },
};
