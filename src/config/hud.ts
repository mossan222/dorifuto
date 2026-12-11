// HUD effects (SPEC 9.2 / 9.3). Checkpoint split display time is RACE.CP_DELTA_SHOW.

export const HUD_FX = {
  POPUP_MAX: 3, // popups stacked at once
  POPUP_TIME: 0.8, // s (real) per popup: pop-in 0.12 s → hold → float up 20 px while fading
  SPEED_GLOW_FROM: 47, // m/s: speedometer glows from here (= speed lines start, SPEC 6.4)
};
