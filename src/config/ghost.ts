// Ghost (SPEC 5.5): recording cadence, storage and look.

export const GHOST = {
  SAMPLE_EVERY: 4, // fixed steps per sample (120 Hz / 4 = 30 Hz game time)
  FORMAT_VERSION: 1,
  STORAGE_PREFIX: 'hda.v1.ghost.', // + mode + '.' + courseId (SPEC 5.6 / 12)
  OPACITY: 0.35,
  NEAR_OPACITY: 0.15, // when the player is within NEAR_DIST
  NEAR_DIST: 3, // m
  COLOR: '#7fd6ff',
  DELTA_HZ: 10, // HUD GHOST ±x.xx refresh rate
  TOP_COLOR: '#ffc93d', // v1.4 online #1 ghost (SPEC 15.11): gold
};
