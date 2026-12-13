// Skyline Junction (advanced sprint, SPEC 8.4 v3): four lanes, dense traffic, two merges and big
// elevation changes. Climb past the left merge → long right sweeper (Lv3) → downhill braking into the
// JCT 180° hairpin (R65, left) → right merge at its exit → the 360° JCT LOOP: an opening right spiral
// (R65 → 70 → 80 → 85) that climbs 16.5 m and passes back over its own approach straight
// (grade-separated crossing, SPEC 2.8-5b) → chicane → final right → the jump straight to the goal.
import type { CourseDef } from './CourseTypes';

export const skyline: CourseDef = {
  id: 'skyline',
  version: 3, // v2 (SPEC 13.8): step-down jump → 50 m road gap; v3 (13.10): gap 50 → 65 m; old PBs / ghosts are dropped
  name: 'SKYLINE JUNCTION',
  subtitle: 'スカイライン・ジャンクション',
  difficulty: 3,
  type: 'sprint',
  origin: { x: 0, y: 14, z: 0, heading: 0 },
  path: [
    { kind: 'straight', length: 160 }, // start
    { kind: 'arc', radius: 200, angle: 30 },
    { kind: 'arc', radius: 100, angle: -75 }, // tight left → G1
    { kind: 'straight', length: 140, rise: 7 }, // climb, CP1
    { kind: 'straight', length: 200, rise: 6 }, // G2, left merge
    { kind: 'arc', radius: 140, angle: 100 }, // long right sweeper (Lv3) → G3
    { kind: 'straight', length: 180, rise: -8 }, // downhill braking zone, CP2
    { kind: 'arc', radius: 65, angle: -180, rise: -4 }, // JCT HAIRPIN (left)
    { kind: 'straight', length: 100, rise: -4 }, // exit → G4, right merge
    { kind: 'straight', length: 120 }, // loop approach: the loop's last quarter passes overhead
    { kind: 'arc', radius: 65, angle: 90, rise: 3.5 }, // 360° JCT LOOP (right, climbing) …
    { kind: 'arc', radius: 70, angle: 90, rise: 4.5 },
    { kind: 'arc', radius: 80, angle: 90, rise: 4.5 },
    { kind: 'arc', radius: 85, angle: 90, rise: 3.5 }, // … over the approach (≈ 12 m clearance) → G5
    { kind: 'straight', length: 120, rise: -4 }, // CP3
    { kind: 'arc', radius: 100, angle: 40 }, // chicane (right) …
    { kind: 'arc', radius: 100, angle: -40 }, // … (left)
    { kind: 'straight', length: 120, rise: -6 },
    { kind: 'arc', radius: 110, angle: 80, rise: -2 }, // final right → G6
    { kind: 'straight', length: 410 }, // G6 → 65 m road gap → goal, run-off
  ],
  lanes: 4,
  extraLanes: [
    { side: 'left', sStart: 560, sTaper: 640, sEnd: 720 },
    { side: 'right', sStart: 1369, sTaper: 1414, sEnd: 1462 }, // JCT merge at the hairpin exit
  ],
  startS: 30,
  startLane: 1,
  goalS: 2790, // v3: 25 m past the far edge (2.8-10d)
  checkpoints: [530, 1100, 2110],
  gates: [
    { s: 400, lane: 0 }, // G1: tight left exit, inside
    { s: 600, lane: 1, lanes: 2 }, // G2: straight, centre lanes
    { s: 985, lane: 3 }, // G3: sweeper exit, inside
    { s: 1370, lane: 0, lanes: 2 }, // G4: hairpin exit, inside
    { s: 2062, lane: 3 }, // G5: loop exit, inside
    { s: 2595, lane: 2, lanes: 2 }, // G6: final right exit, inside → jump
  ],
  jumps: [{ s: 2700, kind: 'gap', gap: 65 }], // G6 → ramp 2660–2700 → gap 2700–2765 → goal 2790
  hazards: [{ sStart: 2250, sEnd: 2330, side: 'right' }], // chicane 2nd half (left curve), outside
  bosozoku: { sRange: [600, 2400] },
  traffic: {
    seed: 303,
    laneChangeProb: 0.25,
    streams: [
      { lane: 0, speed: 18, meet: [70, 120], truckRatio: 0.35 },
      { lane: 1, speed: 22, meet: [80, 130], truckRatio: 0.15 },
      { lane: 2, speed: 26, meet: [100, 150], truckRatio: 0.05 },
      { lane: 3, speed: 30, meet: [120, 180], truckRatio: 0 },
    ],
  },
  timeLimit: 120,
  medals: { gold: 62.0, silver: 68.0, bronze: 78.0 }, // provisional (bot 75.5 s, TASKS 4-12; v2 bot 75.5 s, TASKS 6-8)
  scenery: { seed: 33, frontDensity: 0.85 },
};
