// Midtown Loop (intermediate lap, SPEC 8.3 v2): a point-symmetric half lap driven twice — chicane,
// an uphill braking straight into a 180° R60 hairpin (the showpiece), a short exit straight to the
// inside gate, then a downhill S-bend. The hairpins sit far below the full-speed grip limit
// (R60 ≈ 31 m/s grip / 39.5 m/s tight drift), so brake + drift in, mini-turbo out.
import type { CourseDef, PathSeg } from './CourseTypes';

const HALF: PathSeg[] = [
  { kind: 'straight', length: 160 }, // start / finish straight
  { kind: 'arc', radius: 110, angle: -35 }, // chicane (left) …
  { kind: 'arc', radius: 110, angle: 35 }, // … flick back right
  { kind: 'straight', length: 100, rise: 5 }, // uphill braking zone (boards 150 / 100 / 50 m)
  { kind: 'arc', radius: 60, angle: 180 }, // HAIRPIN (right)
  { kind: 'straight', length: 70 }, // exit → gate on the inside lane
  { kind: 'arc', radius: 90, angle: -60 }, // S-bend (left) …
  { kind: 'arc', radius: 90, angle: 60, rise: -5 }, // … (right), downhill
  { kind: 'straight', length: 90 }, // + next half's 160 m = 250 m straight (2nd: ramp 900–940 → 62 m gap)
];

export const midtown: CourseDef = {
  id: 'midtown',
  version: 3, // v2 (SPEC 13.8): #9 40 → 90 m, road gap; v3 (13.10): gap 40 → 62 m; old PBs / ghosts are dropped
  name: 'MIDTOWN LOOP',
  subtitle: 'ミッドタウン・ループ',
  difficulty: 2,
  type: 'lap',
  origin: { x: 0, y: 16, z: 0, heading: 0 },
  path: [...HALF, ...HALF],
  lanes: 3,
  startS: 0,
  startLane: 1,
  checkpoints: [600, 1250],
  gates: [
    { s: 300, lane: 1 }, // chicane exit, straight, centre lane (beginner)
    { s: 590, lane: 2 }, // hairpin 1 exit, inside
    { s: 1232, lane: 0 }, // 2nd chicane exit, slow lane
    { s: 1520, lane: 2 }, // hairpin 2 exit, inside
  ],
  jumps: [{ s: 940, kind: 'gap', gap: 62 }], // 2nd-half S/F straight: ramp 900–940, gap 940–1002, clear by 1090
  hazards: [{ sStart: 760, sEnd: 840, side: 'left' }], // 1st-half S-bend, outside of the right curve (works)
  bosozoku: { sRange: [150, 700] }, // clear of the closed window 740–1152 (SPEC 13.5)
  traffic: {
    seed: 202,
    laneChangeProb: 0.2,
    streams: [
      { lane: 0, speed: 19, meet: [90, 150], truckRatio: 0.25 },
      { lane: 1, speed: 23, meet: [110, 170], truckRatio: 0.1 },
      { lane: 2, speed: 27, meet: [140, 220], truckRatio: 0 },
    ],
  },
  timeLimit: 90,
  medals: { gold: 47.0, silver: 51.0, bronze: 58.0 }, // provisional v2: +2 s (bot 55.7 s, TASKS 6-8)
  scenery: { seed: 22, frontDensity: 1.0 },
};
