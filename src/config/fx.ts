// Speed effects (SPEC 6.3 – 6.6): camera shake, particles, drift / contact sparks, afterfire.

/** Camera shake (SPEC 6.3, trauma model). */
export const SHAKE = {
  MAX_OFFSET: 0.25, // m at trauma 1
  MAX_ROT: 1.5, // deg at trauma 1
  FREQ: 25, // Hz noise frequency
  DECAY: 1.6, // trauma per real second
  // trauma added per source
  TRAFFIC_BASE: 0.25,
  TRAFFIC_SEV: 0.4,
  WALL_BASE: 0.1,
  WALL_SEV: 0.35,
  SCRAPE_FLOOR: 0.15, // trauma ≥ this while scraping
  GATE: 0.25,
  MT3: 0.15,
  MT2: 0.08,
  // v1.1 (SPEC 6.3)
  DAMAGE: 0.5,
  CRASH: 0.9,
  COURSE_OUT: 0.6,
  BREACH: 0.8,
  LAND_BASE: 0.15, // + LAND_SEV·landSev
  LAND_SEV: 0.35,
  // high-speed rumble: trauma ≥ SPEED_FLOOR·clamp01((v − SPEED_FROM) / SPEED_RANGE)
  SPEED_FLOOR: 0.06,
  SPEED_FROM: 50, // m/s
  SPEED_RANGE: 15, // m/s
};

/** Shared particle pool (SPEC 6.6). */
export const PARTICLES = {
  POOL: 1024, // 13.10: room for the gap landing burst
  SIZE_X: 0.04, // m (box cross-section)
  SIZE_Y: 0.04,
  SIZE_Z: 0.25, // m (along the velocity)
  WHITE_TIME: 0.25, // share of the life spent fading from white to the particle colour
  FADE_TIME: 0.35, // share of the life spent fading out at the end
  MIN_SPEED_ALIGN: 0.05, // m/s: slower particles keep their last direction
};

/** Drift sparks at the rear wheels (SPEC 6.6). Index = mini-turbo level 0..3. */
export const DRIFT_SPARKS = {
  RATE: [20, 70, 70, 90], // particles per second per wheel
  INSET: 0.15, // m in from the body side (x = ±(W/2 − INSET))
  Y: 0.06, // m above the road (contact patch)
  CAR_VEL: 0.6, // × car velocity
  SIDE_VEL: 1.5, // m/s random sideways (±)
  UP_MIN: 2, // m/s
  UP_MAX: 4,
  BACK_VEL: 3, // m/s random backwards (0..)
  GRAVITY: 12, // m/s²
  LIFE_MIN: 0.18, // s
  LIFE_MAX: 0.35,
  DUST_UP_SCALE: 0.4, // Lv0 dust: lower and fatter
  DUST_WIDTH: 2.5,
  DUST_LENGTH: 0.6,
  BURST: 40, // particles on a level up (both wheels together)
  BURST_SPEED: 4, // m/s extra random spread of the burst
  RING_RADIUS: 2.5, // m at the end of the ring flash
  RING_TIME: 0.2, // s
  RING_WIDTH: 0.18, // share of the radius
  RING_OPACITY: 0.9,
};

/** Contact sparks (SPEC 6.6). */
export const CONTACT_SPARKS = {
  COLOR_START: '#ffd36b',
  COLOR_END: '#ff7a1a',
  TRAFFIC_BURST: 30, // particles per traffic contact
  TRAFFIC_Y: 0.5, // m above the road
  TRAFFIC_CAR_VEL: 0.4, // × player velocity
  TRAFFIC_SPEED: 7, // m/s random spread
  SCRAPE_RATE: 150, // particles per second while scraping (front + rear corner together)
  SCRAPE_Y: 0.35, // m above the road
  SCRAPE_TANGENT: 0.5, // × car velocity
  SCRAPE_UP_MIN: 1.5, // m/s
  SCRAPE_UP_MAX: 4,
  SCRAPE_OUT: 1.5, // m/s random outward (toward the wall side, 0..)
  SCRAPE_JITTER: 2, // m/s random spread
  GRAVITY: 12,
  LIFE_MIN: 0.18,
  LIFE_MAX: 0.4,
};

/** Afterfire: blue exhaust flames while boosting (SPEC 6.5). */
export const AFTERFIRE = {
  OUTER_COLOR: '#2f7bff',
  OUTER_OPACITY: 0.6,
  OUTER_RADIUS: 0.11, // m (cone base)
  CORE_COLOR: '#d6ecff',
  CORE_RADIUS: 0.055,
  CORE_LENGTH: 0.6, // × flame length
  LEN_BASE: 0.5, // len = env·(LEN_BASE + LEN_PER_LEVEL·srcLevel)·(1 + NOISE·noise(t·NOISE_FREQ))
  LEN_PER_LEVEL: 0.25,
  NOISE: 0.25,
  NOISE_FREQ: 40, // Hz
  POP_TIMES: [0, 0.07, 0.14], // s after a boost (near miss: the first only)
  POP_TIME: 0.04, // s each flash lasts
  POP_SIZE: 0.6, // m
  POP_COLOR: '#9fd0ff',
  /** srcLevel per boost source (near misses count as 1). */
  SRC_LEVEL: { mt1: 1, mt2: 2, mt3: 3, gate: 3, nearNear: 1, nearClose: 1, land: 2, pin: 1, razor: 2, boso: 3 },
  TAIL_BOOST_EMISSIVE: 0.8, // tail lamps while boosting (SPEC 6.8; braking 1.6 wins)
};

/** Speed lines: full-screen additive overlay (SPEC 6.4). */
export const SPEED_LINES = {
  FROM: 47, // m/s: I = max(clamp01((v − FROM) / (TO − FROM)), BOOST_I·boostEnv) + pulse
  TO: 62,
  BOOST_I: 0.9,
  PULSE: 0.4, // added on a boost event
  PULSE_TAU: 0.3, // s
  BINS: 180, // angular bins
  SPEED: 2.4, // radial scroll speed
  LEN_MIN: 0.12, // band length, lerped by I
  LEN_MAX: 0.3,
  INNER_MIN: 0.18, // inner mask radius = lerp(INNER_MAX, INNER_MIN, I)
  INNER_MAX: 0.3,
  INNER_SOFT: 0.3,
  DENSITY_BASE: 0.08, // share of bins drawn = DENSITY_BASE + DENSITY_I·I
  DENSITY_I: 0.25,
  OPACITY: 0.55,
  COLOR: '#ffffff',
  BOOST_COLOR: '#9ff4ff', // cyan tint while boosting
};

/** Tyre smoke while drifting (SPEC 6.7). */
export const SMOKE = {
  POOL: 160,
  RATE: 25, // puffs per second per rear wheel
  COLOR: '#f4f4f4',
  OPACITY: 0.5,
  LIFE: 0.6, // s
  SIZE_START: 0.3, // m
  SIZE_END: 1.4,
  RISE: 0.6, // m/s
  CAR_VEL: 0.25, // × car velocity
  JITTER: 0.6, // m/s random spread
};

/** Skid marks while drifting (SPEC 6.7). */
export const SKID = {
  SEGMENTS: 4000, // ring buffer (both wheels together)
  WIDTH: 0.22, // m
  Y: 0.01, // m above the road (+ polygonOffset)
  MIN_STEP: 0.4, // m between strip points
  COLOR: '#15161a',
  OPACITY: 0.45,
};

/** White smoke from the bonnet while damaged (SPEC 11.1, render/fx/DamageSmoke.ts). */
export const DAMAGE_SMOKE = {
  POOL: 48,
  RATE: 6, // puffs per second per emitter point (two points: 12/s)
  COLOR: '#e8e8e8',
  OPACITY: 0.45,
  LIFE: 0.8, // s
  SIZE_START: 0.35, // m
  SIZE_END: 1.6,
  RISE: 1.2, // m/s
  CAR_VEL: 0.6, // × car velocity (the puffs trail the car a little)
  JITTER: 0.4, // m/s random spread
  BONNET_Z: 1.3, // m ahead of the car centre
  BONNET_X: 0.4, // m either side
  BONNET_Y: 0.9, // m above the road
};

/**
 * Landing sparks (SPEC 11.2 / 13.10, render/fx/WreckFx.ts): every landing throws sparks from the four wheels
 * (BASE + SEV·landSev in all); a clean landing (NICE LANDING!) adds a radial ring burst, a gap landing a
 * bigger, faster one. Colours are multiplied by BRIGHT (additive, not tone-mapped: hot white-yellow).
 */
export const LAND_SPARKS = {
  BASE: 48, // particles over the four wheels
  SEV: 96, // + this × landSev
  SPEED: 7, // m/s random horizontal spread per wheel spark
  UP_MIN: 1.5, // m/s
  UP_MAX: 6,
  CAR_VEL: 0.6, // × car velocity
  LIFE_MIN: 0.3, // s
  LIFE_MAX: 0.75,
  WIDTH: 2.2, // × PARTICLES.SIZE_X / SIZE_Y (thicker than drift sparks)
  LENGTH: 2.6, // × PARTICLES.SIZE_Z
  BRIGHT: 2.6,
  COLOR_START: '#fff1b8',
  COLOR_END: '#ff8a1a',
  // NICE LANDING! ring burst
  NICE_BURST: 110,
  NICE_SPEED: 12, // m/s radial
  NICE_UP_MAX: 7,
  // gap landing (13.10): biggest burst, a cyan-white core
  GAP_BURST: 170,
  GAP_SPEED: 16,
  GAP_UP_MAX: 9,
  GAP_COLOR: '#d8f6ff',
  BURST_LIFE_MIN: 0.45,
  BURST_LIFE_MAX: 1.0,
};

/** Crash and landing effects (SPEC 11.1 / 11.2, render/fx/WreckFx.ts). */
export const WRECK_FX = {
  SPARKS: 60, // particles at the contact point
  SPARK_SPEED: 9, // m/s random spread
  SPARK_Y: 0.5, // m above the road
  DEBRIS: 16, // dark little boxes
  DEBRIS_SIZE_MIN: 0.12, // m (random edge)
  DEBRIS_SIZE_MAX: 0.35,
  DEBRIS_COLOR: '#26282d',
  DEBRIS_SPEED: 7, // m/s random spread
  DEBRIS_UP_MIN: 2, // m/s
  DEBRIS_UP_MAX: 6,
  DEBRIS_CAR_VEL: 0.5, // × car velocity
  DEBRIS_GRAVITY: 14, // m/s²
  DEBRIS_SPIN: 12, // rad/s random
  DEBRIS_LIFE: 6, // s (then hidden)
  FLASH_TIME: 0.08, // s white screen flash (HUD)
  LAND_RING_COLOR: '#3fa9ff', // clean landing ring
  // course-out (SPEC 11.3, visual only)
  FALL_FLOW_TAU: 2, // s: the plane velocity at the course-out decays with this
  FALL_GRAVITY: 18, // m/s²
  FALL_ROLL_RATE: 120, // deg/s outward roll
  FALL_PITCH_RATE: 60, // deg/s nose down
  FALL_HIDE_TIME: 1.6, // s: or below the ground (y < 0): dust and the car disappears
  FALL_GROUND_SINK: 0.5, // m into the terrain slope (touge, SPEC_TOUGE_COURSE 3.6) before it disappears
  FALL_DUST: 26, // puffs
  BREACH_SPARKS: 80,
  BREACH_DEBRIS: 8, // parapet pieces
  BREACH_DEBRIS_COLOR: '#8a8d93',
  BREACH_DEBRIS_SIZE: [0.3, 0.6] as [number, number], // m
};

/** Dust where a car that left the course comes down (SPEC 11.3). */
export const FALL_DUST = {
  POOL: 40,
  RATE: 0,
  COLOR: '#b9ad95',
  OPACITY: 0.75,
  LIFE: 1.8, // s
  SIZE_START: 2.5, // m
  SIZE_END: 9,
  RISE: 2.2, // m/s
  CAR_VEL: 0,
  JITTER: 4, // m/s
};
