// Durability (HP) and the crash (SPEC 11.1). Mutable for the debug panel.

export const DAMAGE = {
  HP_MAX: 2,
  DAMAGE_SEV: 0.45, // contact sev below this does no damage (impact ≈ 6.75 m/s)
  DAMAGE_CAR: 1, // sedan / van
  DAMAGE_TRUCK: 2,
  BOSO_DAMAGE: 2,
  DAMAGE_IFRAME: 1.0, // s without further damage after a hit
  CRASH_SLIDE_TAU: 0.9, // s: v ← v·exp(−dt/τ) after the crash
  CRASH_SPIN_RATE: 7, // rad/s at the crash, ×exp(−t_w/CRASH_SPIN_TAU)
  CRASH_SPIN_TAU: 0.8, // s
  CRASH_STOP_SPEED: 0.3, // m/s: the wreck stops below this
  CRASH_BANNER_DELAY: 0.5, // s (real) before CRASH!
  COURSE_OUT_BANNER_DELAY: 0.9, // s (real) before COURSE OUT!
};
