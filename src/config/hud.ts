// HUD effects (SPEC 9.2 / 9.3). Checkpoint split display time is RACE.CP_DELTA_SHOW.

export const HUD_FX = {
  POPUP_MAX: 3, // popups stacked at once
  POPUP_TIME: 0.8, // s (real) per popup: pop-in 0.12 s → hold → float up 20 px while fading
  SPEED_GLOW_FROM: 47, // m/s: speedometer glows from here (= speed lines start, SPEC 6.4)
  POPUP_TIME_BOSO: 1.2, // s: BOSOZOKU NEAR MISS!! (SPEC 9.3 v1.1)
  BOSO_WARN_TIME: 2, // s: ⚠ BOSOZOKU! blinking (SPEC 9.2 v1.1)
  GAP_WARN_TIME: 2, // s: GAP 50m AHEAD (SPEC 9.2 v1.3)
  SPEED_GAUGE_MAX: 270, // km/h at the end of the speedometer arc (270°)
};
