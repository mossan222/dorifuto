// Touch controls / mobile display (SPEC 3.8).

export const TOUCH = {
  /** Steer pad: |x − centre| below this fraction of the pad width is neutral (no steer). */
  STEER_DEADZONE: 0.06,
  /** Auto-accel default when no setting is saved (touch UI only). */
  AUTO_ACCEL_DEFAULT: true,
  /** WRECKED: presses within this many seconds (real) of entering it do not retry (SPEC 3.8). */
  WRECK_TAP_GUARD: 0.25,
};

export const DISPLAY = {
  /** devicePixelRatio cap on desktop (SPEC 10.4). */
  PIXEL_RATIO_MAX: 2,
  /** devicePixelRatio cap on coarse-pointer (mobile) devices, for a stable frame rate. */
  PIXEL_RATIO_MAX_MOBILE: 1.5,
};
