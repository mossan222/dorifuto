// Traffic schedule / view parameters (SPEC 4.1 / 4.2 / 4.3). Contact response values live in
// config/tuning.ts (TRAFFIC_*, SPEC 4.5). Mutable for the debug panel.

export type TrafficType = 'sedan' | 'van' | 'truck';

export interface TrafficTypeSpec {
  length: number; // m (collision box = length × width)
  width: number;
  height: number;
}

export const TRAFFIC_TYPES: Record<TrafficType, TrafficTypeSpec> = {
  sedan: { length: 4.4, width: 1.8, height: 1.4 },
  van: { length: 4.8, width: 1.95, height: 1.9 },
  truck: { length: 8.5, width: 2.4, height: 3.2 },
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
  blinkerSize: [0.22, 0.12, 0.08] as [number, number, number], // m (x, y, z) per lamp
  initialCapacity: 8, // instances per type, grown on demand
  castShadow: true,
};
