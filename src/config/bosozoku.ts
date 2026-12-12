// Bosozoku: the rare weaving gang encounter (SPEC 11.4). Mutable for the debug panel.

export const BOSOZOKU = {
  BOSO_CHANCE: 0.09, // appearance chance per run ('auto', courses with bosozoku data)
  BOSO_SALT: 0x6b05, // rng = mulberry32((trafficSeed ^ SALT) >>> 0): its own stream
  BOSO_TRIO_RATIO: 0.4, // share of 'trio' (3 in a column) against 'snake' (1)
  BOSO_SPEED: [34, 38] as [number, number], // m/s: faster than traffic, slower than the player's cruise
  BOSO_AMP: 1.6, // m: weave amplitude around the middle of the 2-lane band
  BOSO_FREQ: [0.25, 0.35] as [number, number], // Hz
  BOSO_TRIO_SPACING: 11, // m between the trio cars
  BOSO_TRIO_PHASE: 0.9, // rad weave phase lag per trio car
  BOSO_CLEAR: 40, // m: band traffic this close to a bosozoku before t_meet + CLEAR_AFTER is removed
  BOSO_CLEAR_AFTER: 8, // s
  BOSO_NEAR_GAP: 1.5, // m: near-miss gap for a bosozoku (normal: 1.2)
  BOSO_DRIFT_CHARGE: 0.8, // mini-turbo charge on a bosozoku near miss while drifting
  BOSO_WARN_DIST: 350, // m ahead: ⚠ BOSOZOKU! the first time one is this close
  BOSO_BLINK_HZ: 2.5, // hazard lamps (render)
  ON_AHEAD: 400, // m: 'on' without course data meets in [startS + this, goal − ON_BEFORE_GOAL]
  ON_BEFORE_GOAL: 300, // m
  DEBUG_AHEAD: 300, // m: lil-gui「暴走族を今すぐ出す」places the lead car this far ahead of the player
};

/** Bosozoku look (SPEC 11.4 演出, proceduralBosozoku + TrafficView's dedicated pool). */
export const BOSOZOKU_VIEW = {
  MAX: 3, // pool size (trio)
  WHEELBASE: 2.6, // m (sedan-derived)
  LOWER: 0.07, // m: body dropped over the wheels
  PAINTS: ['#3b1260', '#121018', '#b8912c'], // deep purple / black metallic / gold (never the player's red)
  NEON: ['#ff2bd6', '#22e6ff', '#8cff2a'], // magenta / cyan / lime underglow per gang car
  NEON_SIZE: [2.4, 5.0] as [number, number], // m: width × length of the additive plate
  NEON_Y: 0.05, // m over the deck
  NEON_OPACITY: 0.85,
  WING_SPAN: 1.9, // m: big rear wing (wider than the body)
  WING_CHORD: 0.42,
  WING_Y: 1.42, // m: deck height
  STRUT_H: 0.42,
  MUFFLER_R: 0.07, // m: two pipes rising diagonally out of the rear
  MUFFLER_LEN: 0.9,
  MUFFLER_TILT: 0.75, // rad from horizontal
  MUFFLER_X: 0.42,
  SPLITTER_DEPTH: 0.28, // m: front spoiler lip
  HAZARD_SIZE: [0.2, 0.12, 0.08] as [number, number, number], // amber lamps at the four corners
  PASS_PERIOD: 1.4, // s: headlight passing cycle (two quick flashes)
  PASS_FLASH: 0.09, // s each flash
  PASS_DIM: 0.25, // headlight brightness between flashes
  PASS_OFFSET: 0.37, // s phase shift per gang car
};
