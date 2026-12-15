// First-person cockpit view (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2): eye points per body style (right-hand
// drive), screen layout (horizontal-FOV based, compact phones in landscape), gaze follow, horizon
// stabilisation, shake / FOV scaling, head spring, interior geometry and the mini-turbo indicators.
// Car-local axes: +Z forward, +X left (right-hand drive → the driver sits at x < 0), y up from the ground.

export interface CabinDims {
  /** Windshield base (z, y). */
  baseZ: number;
  baseY: number;
  /** Windshield top = roof front (z, y). */
  topZ: number;
  topY: number;
  /** Cabin half width at the windshield base / at the roof. */
  hwB: number;
  hwT: number;
}

export interface CockpitStyle {
  /** Eye point (body-local). */
  eye: { x: number; y: number; z: number };
  cabin: CabinDims;
}

export const COCKPIT = {
  // eye on the driver's side (x −0.36 = right-hand drive) and so far forward that the windshield base is
  // ~20° below the eye: the dash lip sits on that sight line, so the interior never reaches higher
  styles: {
    sport: {
      eye: { x: -0.36, y: 1.17, z: 0.0 },
      cabin: { baseZ: 0.75, baseY: 0.9, topZ: 0.0, topY: 1.36, hwB: 0.78, hwT: 0.63 },
    },
    hearse: {
      eye: { x: -0.36, y: 1.15, z: -0.14 },
      cabin: { baseZ: 0.55, baseY: 0.9, topZ: -0.1, topY: 1.32, hwB: 0.8, hwT: 0.72 },
    },
    panda: {
      eye: { x: -0.36, y: 1.12, z: -0.07 },
      cabin: { baseZ: 0.7, baseY: 0.84, topZ: -0.05, topY: 1.3, hwB: 0.78, hwT: 0.64 },
    },
  } as Record<'sport' | 'hearse' | 'panda', CockpitStyle>,

  // ---- screen layout (2.3): vFOV from a horizontal target, pitch solved for the interior share ----
  layout: {
    H_FOV: 95, // deg horizontal target
    V_FOV_MIN: 50, // deg
    V_FOV_MAX: 66, // deg (desktop / tablets)
    V_FOV_MAX_COMPACT: 58, // deg (phones in landscape: keeps the dash low on 16:9 phones)
    COMPACT_MAX_H: 430, // CSS px: viewport heights up to this use the compact profile
    SHARE: 0.23, // interior share of the screen height from the bottom (target)
    SHARE_COMPACT: 0.18,
    PITCH_MIN: -6, // deg (down)
    PITCH_MAX: -0.5, // deg
    HORIZON_MAX_UP: 0.115, // the horizon stays ≤ this (NDC/2 → 44.25 % from the top) above the centre
  },

  // ---- gaze follow (2.5) ----
  gaze: {
    K_SLIP: 0.6, // share of the slide angle (travel direction) the eyes turn to
    SLIP_CLAMP: 60, // deg
    K_STEER: 0.12, // × steer × STEER_MAX_LOW: turn-in look-ahead
    K_ROAD: 0.25, // share of the road direction ahead
    ROAD_CLAMP: 40, // deg
    ROAD_AHEAD: 18, // m …
    ROAD_AHEAD_PER_SPEED: 0.4, // … + s × speed
    SPEED_FROM: 4, // m/s: the slide / road terms fade in from here …
    SPEED_TO: 12, // … to here
    SPIN_FROM: 100, // deg: beyond this slide angle the gaze returns forward (spin) …
    SPIN_TO: 130, // … fully by here
    MAX: 38, // deg clamp
    MAX_RATE: 150, // deg/s
    OMEGA_DRIFT: 5, // rad/s spring (drifting, gripBlend 0)
    OMEGA_GRIP: 7, // rad/s spring (grip)
  },

  // ---- attitude (2.4): the horizon is mostly held level ----
  attitude: {
    ROAD_PITCH: 1.0, // share of the road grade (the hood never bobs on slopes)
    BODY_PITCH: 0.4, // share of the suspension pitch
    AIR_PITCH: 0.5, // share of the jump pitch
    BANK: 0.35, // share of the road bank in the camera roll
    BODY_ROLL: 0.3, // share of the suspension roll
  },

  // ---- shake (2.6): the shared trauma, scaled down ----
  shake: {
    POS: 0.2, // × chase offset
    ROT: 0.35, // × chase rotation
    ROT_MAX: 0.6, // deg
    FLOOR_SCALE: 0.5, // × speed rumble / scrape floors while in the cockpit
  },

  // ---- FOV effects (2.3): half of the chase ones ----
  fov: {
    FX_SCALE: 0.5,
    MAX_EXTRA: 14, // deg over the layout vFOV
    RATE: 6, // 1/s
  },

  // ---- head offset spring (2.6), body-local m ----
  head: {
    MAX: 0.08, // m total offset clamp
    LAND_V: -0.9, // m/s × sev (down)
    LAND_OMEGA: 14,
    LAND_ZETA: 0.55,
    CONTACT_V: 0.6, // m/s × sev (sideways, against the acceleration)
    CONTACT_OMEGA: 12,
    CONTACT_ZETA: 0.5,
    BOOST_V: { mt2: -0.35, mt3: -0.5, gate: -0.6, boso: -0.6 } as Record<string, number>, // m/s (back)
    BOOST_OMEGA: 10,
    BOOST_ZETA: 0.7,
    LAT_PER_ACCEL: 0.004, // m per m/s² (the head leans out of the turn)
    LAT_MAX: 0.035,
    LONG_PER_ACCEL: 0.003, // m per m/s²
    LONG_MAX: 0.03,
    ACCEL_RATE: 8, // 1/s smoothing of the accelerations
  },

  // ---- interior (2.7), relative to the eye ----
  interior: {
    DASH_BACK: 0.55, // m ahead of the eye: dash lip (on the windshield-base sight line)
    DASH_BOTTOM_Y: 0.45, // m: lower dash panel down to here
    LIP_H: 0.025, // m accent strip along the lip
    BINNACLE_BACK: 0.5, // m ahead of the eye: meter hood rear face
    BINNACLE_DEPTH: 0.16,
    BINNACLE_W: 0.44,
    BINNACLE_H: 0.12, // rear face height
    BINNACLE_BELOW: 0.6, // deg: its top lip stays this far under the dash sight line
    STEER_BACK: 0.43, // m ahead of the eye: wheel centre
    STEER_DROP: 0.32, // m below the eye
    STEER_R: 0.17,
    STEER_TUBE: 0.018,
    STEER_TILT: 22, // deg (top leans toward the driver)
    STEER_RATIO: 200, // wheel deg per full steer input
    STEER_COMPACT_DROP: 0.04, // m lower on compact screens (only the upper rim shows)
    PILLAR: 0.06, // m A-pillar trim
    DOOR_TRIM_Y: 1.0, // m door top trim height
    DOOR_PANEL_Y: 0.45, // m door panel bottom
    DOOR_BACK: 0.9, // m behind the eye: door trims end here
    LED_COUNT: 12, // 4 × 3 stages
    LED_W: 0.36, // m bar width
    LED_SIZE: 0.022, // m per LED (height)
    LED_GAP: 0.006, // m between LEDs
    STRIP_W: 0.012, // m A-pillar glow strip
    STRIP_LEN: 0.6, // share of the pillar length (lower part)
    GAUGE_R: 0.05, // m meter dial radius
    NEEDLE_LEN: 0.042,
    NEEDLE_SWEEP: 240, // deg full scale
    NEEDLE_SPEED: 75, // m/s at full scale
  },

  // ---- mini-turbo indicators (2.9) ----
  mt: {
    LED_OFF: '#1b1e25',
    BLINK_HZ: 4, // Lv3 reached: blink
    STRIP_MIN: 0.25, // glow at fill 0 of a reached stage (× colour)
  },

  // ---- misc ----
  HOP_KEEP: 0.3, // share of the drift-button hop the eye keeps (the rest would bounce the whole view)
  NEAR_HIDE: 2.5, // m: ghosts / remote cars this close to the cockpit camera are hidden
  FADE_SWITCH: 0.12, // s crossfade of a V switch while driving
  FADE_FINISH: 0.18, // s cockpit → chase at the goal
  PULSE_TIME: 0.25, // s level-up edge pulse (CSS)
};

export type CockpitStyleId = keyof typeof COCKPIT.styles;
