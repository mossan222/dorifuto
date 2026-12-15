// v1.7 rear view in the cockpit view (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2): the approach radar (DOM, no
// WebGL cost; default) or the small rear mirror (low-res render target, every few frames), which falls back
// to the radar for the session when the frame time stays too high.

export const REAR_VIEWS = ['off', 'radar', 'mirror'] as const;
export type RearViewSetting = (typeof REAR_VIEWS)[number];

export const REAR_VIEW_LABEL: Record<RearViewSetting, string> = { off: 'OFF', radar: 'レーダー', mirror: 'ミラー（重い）' };

/** Radar decisions (gameplay/RearRadar.ts, SPEC 2.2): all along the road (Δs / Δd), never world distance. */
export const REAR = {
  RANGE: 60, // m behind
  ALONGSIDE_FRONT: 3, // m ahead still counts (alongside)
  ALONGSIDE_BACK: 6, // m behind: alongside (blind spot) when also |Δd| ≥ SIDE_MIN_D
  SIDE_MIN_D: 1.2, // m: |Δd| below this = right behind (side 0)
  CLOSING_TAU: 0.25, // s smoothing of the closing speed
  DANGER_DS: 12, // m: closer than this and closing > DANGER_CLOSING → danger
  DANGER_CLOSING: 1, // m/s
  DANGER_TTC: 1.2, // s
  CAUTION_DS: 30, // m
  CAUTION_CLOSING: 2, // m/s
  CAUTION_TTC: 3, // s
  LEVEL_HOLD: 0.3, // s before a level goes down
  MAX_BLIPS: 4,
  // ---- HUD (ui/RearRadarHud.ts) ----
  HUD_HZ: 20,
  LAT_RANGE: 6, // m: |Δd| at the panel edge
  TAPER: 0.45, // the far end of the panel is this much narrower (trapezoid)
  BLINK_HZ: 4,
};

/** Small rear mirror (render/RearMirror.ts, SPEC 2.4). */
export const MIRROR = {
  W: 320, // render target px (fixed, any DPR)
  H: 96,
  EVERY: 3, // draw the rear pass every n frames (phones)
  EVERY_DESKTOP: 2,
  V_FOV: 22, // deg
  NEAR: 0.5,
  FAR: 160, // m (the fog far end if shorter)
  EYE_OFFSET: [0, 0.06, -0.25] as const, // m from the cockpit camera (x left, y up, z forward)
  PITCH_DOWN: 2.5, // deg
  // ---- automatic fallback to the radar ----
  WATCH_S: 3, // s window
  FALLBACK_MS: 19, // mean frame time above this → radar for the session
  GRACE_S: 1, // s after the mirror turned on before watching (course load / first passes)
  MAX_SAMPLE_MS: 100, // longer frames (tab switch, hitches) are ignored
};
