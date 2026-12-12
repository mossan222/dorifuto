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
  /** Lateral time constant (s): K_D is capped at 1/(v·AP_LAT_TAU) so lane changes do not overshoot at speed. */
  AP_LAT_TAU: number;
  AP_AVOID_DIST: number;
  /** A car up to this far behind the player still blocks a neighbouring lane (alongside). */
  AP_SIDE_CLEAR: number;
  /** A neighbouring lane is taken only with at least this much room ahead (m). */
  AP_SWITCH_MIN_GAP: number;
  /** Cars ahead whose lane centre is within this of the bot (m, laterally) are followed when too close. */
  AP_FOLLOW_LAT: number;
  /** Stuck behind a car: target speed = v_car + AP_FOLLOW_K·(gap − AP_FOLLOW_GAP). */
  AP_FOLLOW_GAP: number;
  AP_FOLLOW_K: number;
  /** v1.1: no lane change and ψdes = 0 within this distance before a jump lip (straight take-off). */
  AP_JUMP_ALIGN_DIST: number;
  /** v1.1: a bosozoku occupies its 2-lane band while Δs ∈ [−AP_SIDE_CLEAR, AP_AVOID_DIST + this]. */
  AP_BOSO_EXTRA: number;
  /** v1.3 (SPEC 13.6): from this far before a gap lip the target speed is AP_CRUISE (an untimed slow cruise too). */
  AP_GAP_RUNUP: number;
  /** v1.3: no lane change / bosozoku or hazard escape and ψdes = 0 within this distance before a gap lip. */
  AP_GAP_ALIGN_DIST: number;
  /**
   * v1.1: from this far before a hazard section to its end, the outermost lane on the hazard side is
   * not used (a lane change or a slide on the outside of the curve would leave the deck there).
   */
  AP_HAZARD_LEAD: number;
  /** Sprint run-off: target speed tapers to 0 this far before the deck end … */
  AP_STOP_MARGIN: number;
  /** … with this deceleration (m/s²). */
  AP_STOP_DECEL: number;
}

export const AUTOPILOT: AutopilotConfig = {
  AP_LOOKAHEAD_TIME: 1.4, // s
  AP_LOOKAHEAD_MIN: 25, // m
  AP_LOOKAHEAD_STEP: 2, // m: curvature scan step
  AP_GRIP_MARGIN: 0.8,
  AP_CRUISE: 48, // m/s (bot / demo)
  AP_K_D: 0.08, // rad/m
  AP_K_PSI: 2.0,
  AP_PSI_MAX: 0.3, // rad
  AP_LAT_TAU: 0.9, // s
  AP_AVOID_DIST: 60, // m (traffic avoidance)
  AP_SIDE_CLEAR: 8, // m
  AP_SWITCH_MIN_GAP: 20, // m
  AP_FOLLOW_LAT: 2.4, // m
  AP_FOLLOW_GAP: 14, // m centre to centre
  AP_FOLLOW_K: 0.6, // 1/s
  AP_JUMP_ALIGN_DIST: 60, // m before a lip
  AP_BOSO_EXTRA: 40, // m
  AP_GAP_RUNUP: 250, // m before a gap lip
  AP_GAP_ALIGN_DIST: 120, // m before a gap lip
  AP_HAZARD_LEAD: 150, // m (the first warning sign)
  AP_STOP_MARGIN: 15, // m
  AP_STOP_DECEL: 6, // m/s²
};

/** FINISH / RESULT: slow cruise after the goal. */
export const AP_CRUISE_FINISH = 18; // m/s
