// Photo mode (docs/SPEC_REPLAY_AND_PHOTO.md 3): orbit limits and feel, the watermark layout, the file name.

export const PHOTO = {
  KEY: 'KeyX', // enter / leave (F is the fullscreen key)
  ORBIT: {
    LIFT: [-0.3, 2.5] as readonly [number, number], // m: look point over the car origin
    LIFT_DEFAULT: 0.6,
    PITCH: [-5, 85] as readonly [number, number], // deg
    DIST: [2.5, 25] as readonly [number, number], // m
    FOV: [15, 90] as readonly [number, number], // deg
    TAU: 0.08, // s: shown values follow the targets
    DRAG_DEG_PER_PX: 0.3,
    WHEEL_K: 0.0015, // distance × exp(wheel delta × this)
    FOV_WHEEL: 0.03, // deg per wheel delta unit (Shift)
    LIFT_PER_PX: 0.01, // m per px (right drag / two-finger slide)
    KEY_LIFT: 1.2, // m/s (Q / E)
    KEY_FOV: 30, // deg/s ([ / ])
    MIN_CLEAR: 0.3, // m over the road / ground (lower than the driving camera)
  },
  HINT_TIME: 4, // s
  /** Shutter sound: two highpass noise clicks. */
  SHUTTER: { F: 3200, Q: 0.8, CLICK: 0.03, GAP: 0.07, GAIN: 0.3 },
  FLASH_TIME: 0.15, // s
  FILE_PREFIX: 'HDA_',
  WATERMARK: {
    MARGIN: 0.03, // × the short side
    LOGO: 0.045, // logo height × the short side
    LOGO_MIN: 18, // px
    LINE: 0.6, // second line height × the logo height
    OPACITY: 0.85,
    MAX_W: 0.6, // × the width: the block never gets wider
    LOGO_EM_W: 7.2, // logo width per px of its big line (italic 900 'DRIFT ATTACK' ≈ 6.9 em, upper bound)
    BIG_SHARE: 0.62, // big logo line × the logo height (the small line gets the rest)
    INFO_FONT: 0.55, // info font × its line height
    INFO_BASE: 0.25, // × the info font: baseline above the block bottom
    SHADOW_BLUR: 0.3, // × the info font (≥ 2 px)
  },
};
