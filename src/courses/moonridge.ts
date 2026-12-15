// Moonridge Pass (night touge downhill sprint, SPEC_TOUGE_COURSE v1.0): two lanes (11.2 m wall to wall),
// 200 m → 84 m. Fast opening (R160 sweeper, R90 left) → four alternating 180° hairpins (R52 / R48 / R45 /
// R50, a switchback stack) → S-bend flick (R80 × 2) → the 120° left (R60) → final kinks → long run to the
// goal. Original layout and name (no real pass is reproduced). Rendering: theme 'touge', env 'night'.
// Per-course rule overrides (1.4): shoulder 2.0 m, MIN_RADIUS 42, hairpins from R45 with 60 m lead.
import type { CourseDef } from './CourseTypes';

export const moonridge: CourseDef = {
  id: 'moonridge',
  version: 1,
  name: 'MOONRIDGE PASS',
  subtitle: 'ムーンリッジ・パス',
  difficulty: 3,
  type: 'sprint',
  origin: { x: 0, y: 200, z: 0, heading: 0 },
  path: [
    { kind: 'straight', length: 180, rise: -6 }, // start (summit), G1
    { kind: 'arc', radius: 160, angle: 45, rise: -5 }, // fast right sweeper: open outside (hazard, valley side)
    { kind: 'straight', length: 120, rise: -6 },
    { kind: 'arc', radius: 90, angle: -75, rise: -5 }, // first drift (Lv2)
    { kind: 'straight', length: 110, rise: -5.5 }, // braking zone, CP1
    { kind: 'arc', radius: 52, angle: -180, rise: -7 }, // H1 (left)
    { kind: 'straight', length: 90, rise: -4.5 }, // leg, G2
    { kind: 'arc', radius: 48, angle: 180, rise: -7 }, // H2 (right)
    { kind: 'straight', length: 100, rise: -5 }, // leg
    { kind: 'arc', radius: 45, angle: -180, rise: -6.5 }, // H3 (left, tightest)
    { kind: 'straight', length: 90, rise: -4.5 }, // leg, CP2
    { kind: 'arc', radius: 50, angle: 180, rise: -7 }, // H4 (right)
    { kind: 'straight', length: 130, rise: -6.5 }, // exit, G3
    { kind: 'arc', radius: 80, angle: -70, rise: -4.5 }, // S-bend (left) …
    { kind: 'arc', radius: 80, angle: 70, rise: -4.5 }, // … flick (right)
    { kind: 'straight', length: 110, rise: -5.5 }, // G4
    { kind: 'arc', radius: 60, angle: -120, rise: -5 }, // the 120° left (fast hairpin, not a 2.8-9 hairpin)
    { kind: 'straight', length: 120, rise: -6 }, // G5, CP3
    { kind: 'arc', radius: 110, angle: 60, rise: -4 }, // right
    { kind: 'arc', radius: 110, angle: -40, rise: -3 }, // final kink (left)
    { kind: 'straight', length: 420, rise: -8 }, // goal 2629, run-off
  ],
  lanes: 2,
  startS: 30,
  startLane: 0,
  goalS: 2629,
  checkpoints: [610, 1350, 2170],
  gates: [
    { s: 330, lane: 0, lanes: 2 }, // G1: straight, both lanes (beginner)
    { s: 830, lane: 0 }, // G2: H1 exit, inside
    { s: 1565, lane: 1 }, // G3: H4 exit, inside
    { s: 1890, lane: 1 }, // G4: S-bend exit, inside
    { s: 2125, lane: 0 }, // G5: 120° left exit, inside
  ],
  // the R160 right sweeper's outside: no guard rail, the valley side (at #19 the outside is the mountain side,
  // so the hazard sits on #2 as SPEC_TOUGE_COURSE 2.2 prescribes); ends ≥ 50 m before G1
  hazards: [{ sStart: 190, sEnd: 270, side: 'left' }],
  bosozoku: null, // two lanes: a weaving band would close the whole road
  traffic: {
    seed: 404,
    laneChangeProb: 0, // no sudden lane change on a narrow road
    // a few slow cars on the left lane only: the right lane always stays free for the overtake
    streams: [{ lane: 0, speed: 15, meet: [380, 560], truckRatio: 0.15 }],
  },
  timeLimit: 120,
  medals: { gold: 68.0, silver: 75.0, bronze: 86.0 }, // bot ≈ 82.7 s × 0.82 / 0.90 / 1.03 (provisional)
  scenery: { seed: 44, frontDensity: 0, theme: 'touge', env: 'night' }, // frontDensity: city theme only
  track: { SHOULDER_WIDTH: 2.0, MIN_RADIUS: 42, HAIRPIN_MIN_DATA_RADIUS: 45, HAIRPIN_LEAD: 60 },
};
