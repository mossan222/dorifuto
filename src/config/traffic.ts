// Traffic schedule / view parameters (SPEC 4.1 / 4.2 / 4.3). Contact response values live in
// config/tuning.ts (TRAFFIC_*, SPEC 4.5). Mutable for the debug panel.

export type TrafficType = 'sedan' | 'van' | 'truck' | 'bosozoku';

export interface TrafficTypeSpec {
  length: number; // m (collision box = length × width)
  width: number;
  height: number;
}

export const TRAFFIC_TYPES: Record<TrafficType, TrafficTypeSpec> = {
  sedan: { length: 4.4, width: 1.8, height: 1.4 },
  van: { length: 4.8, width: 1.95, height: 1.9 },
  truck: { length: 8.5, width: 2.4, height: 3.2 },
  bosozoku: { length: 4.4, width: 1.8, height: 1.3 }, // v1.1 (SPEC 4.1 / 11.4)
};

export interface TrafficConfig {
  V_REF: number;
  MIN_GAP: number;
  SAFE_AHEAD: number;
  SAFE_BEHIND: number;
  END_REF_EXTRA: number;
  WALL_WINDOW: number;
  VAN_RATIO: number;
  LANE_CHANGE_DUR: number;
  LANE_CHANGE_LEAD_MIN: number;
  LANE_CHANGE_LEAD_MAX: number;
  BLINK_LEAD: number;
  BLINK_HZ: number;
  VALIDATE_DT: number;
  PASS_V_MIN: number;
  PASS_V_MAX: number;
  PASS_T_LAG: number;
  PASS_AHEAD: number;
  PASS_BEHIND: number;
  START_CLEAR_TIME: number;
  START_CLEAR_RANGE: number;
  OPEN_END_CLEAR: number;
  CONTACT_RANGE: number;
  VIEW_AHEAD: number;
  VIEW_BEHIND: number;
}

export const TRAFFIC: TrafficConfig = {
  V_REF: 46, // m/s: reference player speed for "meet" spacing
  MIN_GAP: 28, // m: same-lane minimum gap (TRAFFIC_MIN_GAP)
  SAFE_AHEAD: 120, // m: no car placed closer than this ahead of startS
  SAFE_BEHIND: 150, // m: lap only, no car placed this far behind startS
  END_REF_EXTRA: 60, // m: sEndRef = goal·(1 − v/V_REF) + this
  WALL_WINDOW: 12, // m: ±window for the "all lanes blocked" check
  VAN_RATIO: 0.25, // share of vans among non-trucks
  LANE_CHANGE_DUR: 2.5, // s
  LANE_CHANGE_LEAD_MIN: 1.5, // s before the reference meet time
  LANE_CHANGE_LEAD_MAX: 3.0,
  BLINK_LEAD: 1.0, // s of blinking before the lane change starts
  BLINK_HZ: 2,
  VALIDATE_DT: 0.1, // s: schedule validation step
  // pass zone (SPEC 4.2): validation rules 1–2 only where the player can be at time t
  PASS_V_MIN: 34, // m/s: slow player pace (after PASS_T_LAG; bronze ≈ 38 m/s average)
  PASS_V_MAX: 58, // m/s: fast player pace (boosting; gold ≈ 48 m/s average)
  PASS_T_LAG: 3, // s: launch allowance for the slow pace
  PASS_AHEAD: 100, // m: margin ahead of the fast pace
  PASS_BEHIND: 30, // m: margin behind the slow pace
  START_CLEAR_TIME: 5, // s: cars entering ±START_CLEAR_RANGE of startS in [0, this] are removed
  START_CLEAR_RANGE: 120, // m
  OPEN_END_CLEAR: 6, // m: sprint courses: cars disappear past L − this (before the end barrier)
  CONTACT_RANGE: 15, // m: |Δs| of the cars checked for contact (SPEC 4.5)
  VIEW_AHEAD: 450, // m: drawn range ahead of the player
  VIEW_BEHIND: 80, // m: … and behind
};

/** Traffic drawing (render/TrafficView.ts, SPEC 4.1). */
export const TRAFFIC_VIEW = {
  sedanWheelbase: 2.7, // m
  vanWheelbase: 2.95, // m
  blinkerSize: [0.34, 0.2, 0.1] as [number, number, number], // m (x, y, z) per lamp (unlit, bright)
  /** Tail lamps (unlit bright red, readable from far away): width = ratio × car width, height, depth (m). */
  tailLampWidthRatio: 0.3,
  tailLampHeight: 0.24,
  tailLampDepth: 0.06,
  /** Drop shadow plate under each car: margin beyond the footprint (m), height over the road (m), opacity. */
  dropShadowPad: 0.35,
  dropShadowY: 0.03,
  dropShadowOpacity: 0.55,
  initialCapacity: 8, // instances per type, grown on demand
  castShadow: true,
};
