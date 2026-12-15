// Start intro camera (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 3): a fixed, pre-checked orbit around the car on
// the grid during the countdown. Path parameter q: 0..1 = the solo countdown (3·2·1, 1.35 s), −1..0 = the
// room-race pre-roll before the countdown shows. Angles in deg (φ = azimuth from the nose, 180 = behind).
import { CAMERA } from './camera';
import { MP } from './mp';
import { RACE } from './race';

export const INTRO = {
  /** Solo countdown length (s): the intro never makes the start longer. */
  T: 3 * RACE.COUNT_STEP,
  /** Room race: READY → GO on the shared clock (s); the countdown shows for the last T of it. */
  MP_T: MP.MP_START_DELAY / 1000,

  // ---- to the chase view ----
  A_END: 0.25, // q: front shot ends
  B_END: 0.85, // q: orbit ends
  BLEND_FROM: 0.7, // q: blend into the live chase camera from here (weight 1 at q = 1)
  PHI_A: [25, 38] as const, // deg: slow drift round the front mask
  R_A: [5.4, 5.1] as const, // m
  H_A: [0.95, 1.05] as const, // m above the car
  PHI_B: 176, // deg at the end of the orbit
  R_B: 7.0,
  H_B: 2.9,
  R_DELAY: 0.45, // share of the orbit before r starts to grow
  H_DELAY: 0.3, // … h
  LOOK_DELAY: 0.4, // … the look target moves from the grille to the chase look point
  FOV_A: 48, // deg vertical
  FOV_B: CAMERA.fov.base,
  LOOK_FRONT: { x: 0, y: 0.65, z: 1.6 }, // car-local: the grille
  LOOK_CHASE: { x: 0, y: CAMERA.chase.lookHeight, z: CAMERA.chase.lookAheadBase }, // the chase look point

  // ---- to the cockpit view ----
  C_END: 0.78, // q: snapshot crossfade into the cockpit
  C_PHI: 165,
  C_R: 4.8,
  C_H: 2.0,
  C_FOV: 56,
  ARRIVE_END: 0.96, // q: seated (arrival offset 0)
  ARRIVE: { x: 0, y: 0.06, z: -0.3 }, // body-local arrival offset (eased to 0)
  ARRIVE_FOV: 6, // deg extra at the switch (eased to 0)
  FADE: 0.18, // s crossfade

  // ---- retry (same course again): the second half only, same 1.35 s ----
  SHORT_PHI: 70, // deg: start azimuth of the short version

  // ---- room race pre-roll (q −1..0): a slow push round the front ----
  MP_PHI0: 10,
  MP_R0: 6.0,

  // ---- fallback when the checked path still collides: a short dolly behind ----
  FB_PHI0: 150,

  // ---- path check (3.5) ----
  SAMPLES: 24, // intervals (25 points)
  WALL_MARGIN: 0.8, // m inside the wall lines
  MIN_CLEAR: 0.6, // m above the road / ground (+ sight line on the touge)
  OBSTACLE_CLEAR: 3.0, // m from traffic / bosozoku
  MIN_K: 0.3, // r may shrink to this share at most
  SMOOTH_WIN: 4, // ± samples of the min / max filter (then SMOOTH_WIN − 1 passes of a 3-point average)
  REMOTE_HIDE_Q: 0.9, // room race: remote cars on the grid stay hidden until here
};
