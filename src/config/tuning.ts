// Vehicle physics parameters (SPEC 3.2 / 2.9 / 4.5). Angles in degrees here, converted at use site.
// Mutable object so the debug panel can tweak values at runtime.

export interface Tuning {
  CAR_LENGTH: number;
  CAR_WIDTH: number;
  WHEELBASE: number;
  MAX_SPEED_FWD: number;
  MAX_SPEED_ABS: number;
  MAX_SPEED_REV: number;
  REVERSE_ACCEL: number;
  REVERSE_ENGAGE_DELAY: number;
  REVERSE_MAX_SLIDE: number;
  ENGINE_ACCEL: number;
  BRAKE_DECEL_HIGH: number;
  BRAKE_DECEL_LOW: number;
  BRAKE_ASSIST_SPEED: number;
  ROLL_DRAG: number;
  AIR_DRAG: number;
  OVERSPEED_DECEL: number;
  LOW_SPEED_FRICTION: number;
  STEER_MAX_LOW: number;
  STEER_MAX_HIGH: number;
  GRIP_LAT_ACCEL: number;
  YAW_RESPONSE_GRIP: number;
  LAT_GRIP: number;
  LAT_GRIP_LOWSPEED: number;
  LAT_DRIFT_EXIT: number;
  GRIP_RECOVERY_TIME: number;
  DRIFT_EXIT_ALIGN: number;
  DRIFT_EXIT_STEER_SCALE: number;
  DRIFT_EXIT_THRUST_HEADING: number;
  MAX_SLIP: number;
  DRIFT_MIN_SPEED: number;
  DRIFT_EXIT_SPEED: number;
  DRIFT_INPUT_BUFFER: number;
  DRIFT_STEER_DEADZONE: number;
  DRIFT_ALAT_WIDE: number;
  DRIFT_ALAT_TIGHT: number;
  DRIFT_SLIP_WIDE: number;
  DRIFT_SLIP_TIGHT: number;
  DRIFT_YAW_RESPONSE: number;
  DRIFT_THRUST_SCALE: number;
  DRIFT_DRAG: number;
  WALL_RESTITUTION: number;
  WALL_FRICTION: number;
  WALL_ALIGN: number;
  WALL_FULL_IMPACT: number;
  WALL_DRIFT_CANCEL_SEV: number;
  /** v1.5: true = the old rule (a hit ≥ WALL_DRIFT_CANCEL_SEV cancels the drift); false = MiniTurbo drains the charge. */
  WALL_DRIFT_CANCEL_ENABLED: boolean;
  WALL_SCRAPE_MIN_SPEED: number;
  WALL_BREACH_IMPACT: number;
  WALL_BREACH_MIN_SPEED: number;
  /** While drifting (CarState.drifting): the lower inbound normal speed / speed that already break the rail. */
  WALL_BREACH_DRIFT_IMPACT: number;
  WALL_BREACH_DRIFT_MIN_SPEED: number;
  WALL_BREACH_ENABLED: boolean;
  CONTACT_SPEED: number;
  TRAFFIC_RESTITUTION: number;
  TRAFFIC_SHARE: number;
  TRAFFIC_BUMP_MAX_DV: number;
  TRAFFIC_BUMP_TAU: number;
  TRAFFIC_RETURN_TAU: number;
  TRAFFIC_BUMP_MAX_LAT: number;
  TRAFFIC_FRICTION: number;
  TRAFFIC_FULL_IMPACT: number;
  TRAFFIC_SIDE_KICK: number;
  TRAFFIC_YAW_KICK: number;
  TRAFFIC_IGNORE_TIME: number;
  TRAFFIC_DRIFT_CANCEL_SEV: number;
}

export const TUNING: Tuning = {
  CAR_LENGTH: 4.2, // m
  CAR_WIDTH: 1.8, // m
  WHEELBASE: 2.6, // m
  MAX_SPEED_FWD: 52, // m/s: base cap vBase (steady ≈ 50 m/s = 180 km/h)
  MAX_SPEED_ABS: 75, // m/s: absolute cap (270 km/h)
  MAX_SPEED_REV: 7, // m/s
  REVERSE_ACCEL: 7, // m/s²
  REVERSE_ENGAGE_DELAY: 0.25, // s: brake held at standstill before reverse engages
  REVERSE_MAX_SLIDE: 0.5, // m/s: reverse never engages while the car still moves faster than this
  ENGINE_ACCEL: 20, // m/s²
  BRAKE_DECEL_HIGH: 24, // m/s² (vF >= BRAKE_ASSIST_SPEED)
  BRAKE_DECEL_LOW: 9, // m/s² (vF -> 0)
  BRAKE_ASSIST_SPEED: 4, // m/s
  ROLL_DRAG: 0.4, // m/s²
  AIR_DRAG: 0.0004, // 1/m: 1.0 m/s² at 50 m/s
  OVERSPEED_DECEL: 6, // m/s²: above the (boosted) cap, with or without throttle
  LOW_SPEED_FRICTION: 3.0, // m/s² when no input and |v| < 0.3
  STEER_MAX_LOW: 32, // deg
  STEER_MAX_HIGH: 6, // deg
  GRIP_LAT_ACCEL: 16, // m/s²: grip cornering lateral-g limit
  YAW_RESPONSE_GRIP: 10, // 1/s
  LAT_GRIP: 12, // 1/s
  LAT_GRIP_LOWSPEED: 20, // 1/s (|v| < 2)
  LAT_DRIFT_EXIT: 2.5, // 1/s: lateral damping right after a drift (gripBlend 0, eased up to LAT_GRIP)
  GRIP_RECOVERY_TIME: 0.5, // s: gripBlend 0 → 1 after a drift (smoothstep-eased where used)
  DRIFT_EXIT_ALIGN: 7, // 1/s: recovery: the nose turns toward the velocity (×(1 − ease(gripBlend)))
  DRIFT_EXIT_STEER_SCALE: 0.35, // recovery: grip yaw target ×this at gripBlend 0 (→ 1 with the ease)
  DRIFT_EXIT_THRUST_HEADING: 0.3, // recovery: share of thrust / boost kick along the nose at gripBlend 0 (rest along the velocity)
  MAX_SLIP: 50, // deg: safety clamp while gripping
  DRIFT_MIN_SPEED: 15, // m/s: needed to start a drift
  DRIFT_EXIT_SPEED: 11, // m/s: below this the drift cancels
  DRIFT_INPUT_BUFFER: 0.12, // s: steer accepted this long after the button press
  DRIFT_STEER_DEADZONE: 0.2, // |steer| needed to pick the direction
  DRIFT_ALAT_WIDE: 8, // m/s²: lateral g while counter-steering (wide line)
  DRIFT_ALAT_TIGHT: 26, // m/s²: … while steering in (tight line)
  DRIFT_SLIP_WIDE: 14, // deg: target drift angle (wide)
  DRIFT_SLIP_TIGHT: 34, // deg: target drift angle (tight)
  DRIFT_YAW_RESPONSE: 9, // 1/s: body heading follow
  DRIFT_THRUST_SCALE: 0.9,
  DRIFT_DRAG: 1.5, // m/s²: extra decel while drifting
  WALL_RESTITUTION: 0.3,
  WALL_FRICTION: 0.2,
  WALL_ALIGN: 0.6,
  WALL_FULL_IMPACT: 12, // m/s
  WALL_DRIFT_CANCEL_SEV: 0.5, // only with WALL_DRIFT_CANCEL_ENABLED
  WALL_DRIFT_CANCEL_ENABLED: false, // v1.5 (SPEC_DRIFT_AND_SKINS 2): walls drain the mini-turbo, the drift goes on
  WALL_SCRAPE_MIN_SPEED: 5, // m/s
  WALL_BREACH_IMPACT: 14, // m/s inbound normal speed that breaks through the rail (v1.1, SPEC 11.3; v1.9: 30 → 14)
  WALL_BREACH_MIN_SPEED: 28, // m/s: … only this fast (v1.9: 48 → 28; ≈ 30° at 28 m/s, 20° at 41, 16° at 50)
  WALL_BREACH_DRIFT_IMPACT: 6, // m/s: v1.9 drifting into the rail breaks it from this inbound normal speed …
  WALL_BREACH_DRIFT_MIN_SPEED: 22, // m/s: … at this speed or more (mid speed ≈ 80 km/h: 16° at 22 m/s, 10° at 35)
  WALL_BREACH_ENABLED: true, // lil-gui「コースアウト無効」turns it off
  CONTACT_SPEED: 1.5, // m/s: impacts faster than this count as a contact
  // traffic contact (SPEC 4.5)
  TRAFFIC_RESTITUTION: 0.1,
  TRAFFIC_SHARE: 0.5, // share of the impulse taken by the traffic car
  TRAFFIC_BUMP_MAX_DV: 14, // m/s: cap of the traffic car's bump velocity per contact
  TRAFFIC_BUMP_TAU: 0.6, // s: bump velocity decay
  TRAFFIC_RETURN_TAU: 2.0, // s: lateral bump offset returns to the lane
  TRAFFIC_BUMP_MAX_LAT: 1.0, // m
  TRAFFIC_FRICTION: 0.15, // tangential relative speed ×(1 − this·sev)
  TRAFFIC_FULL_IMPACT: 15, // m/s: sev = 1
  TRAFFIC_SIDE_KICK: 3, // m/s (×sev)
  TRAFFIC_YAW_KICK: 0.8, // rad/s (×sev)
  TRAFFIC_IGNORE_TIME: 0.4, // s: no second penalty from the same car
  TRAFFIC_DRIFT_CANCEL_SEV: 0.35,
};

/** Fixed physics timestep (SPEC 1.1). */
export const FIXED_DT = 1 / 120;
/** Longest frame (s) the loop accepts; a longer one (tab switch, hitch) loses the excess. */
export const MAX_FRAME_DT = 0.1;
/** Steps per frame: a whole MAX_FRAME_DT, so frame rates ≥ 10 fps never lose sim time. */
export const MAX_SUBSTEPS = Math.round(MAX_FRAME_DT / FIXED_DT);
