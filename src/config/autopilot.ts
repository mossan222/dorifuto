// Autopilot (SPEC 5.8): FINISH / RESULT run-out, title demo (P4) and the E2E bot.

export interface AutopilotConfig {
  AP_LOOKAHEAD_TIME: number;
  AP_LOOKAHEAD_MIN: number;
  AP_LOOKAHEAD_STEP: number;
  AP_GRIP_MARGIN: number;
  AP_CRUISE: number;
  AP_K_D: number;
  AP_K_PSI: number;
  AP_PSI_MAX: number;
  AP_AVOID_DIST: number;
  /** Sprint run-off: target speed tapers to 0 this far before the deck end … */
  AP_STOP_MARGIN: number;
  /** … with this deceleration (m/s²). */
  AP_STOP_DECEL: number;
}

export const AUTOPILOT: AutopilotConfig = {
  AP_LOOKAHEAD_TIME: 1.4, // s
  AP_LOOKAHEAD_MIN: 25, // m
  AP_LOOKAHEAD_STEP: 2, // m: curvature scan step
  AP_GRIP_MARGIN: 0.9,
  AP_CRUISE: 48, // m/s (bot / demo)
  AP_K_D: 0.08, // rad/m
  AP_K_PSI: 2.0,
  AP_PSI_MAX: 0.3, // rad
  AP_AVOID_DIST: 60, // m (traffic avoidance, Phase 2)
  AP_STOP_MARGIN: 15, // m
  AP_STOP_DECEL: 6, // m/s²
};

/** FINISH / RESULT: slow cruise after the goal. */
export const AP_CRUISE_FINISH = 18; // m/s
