// Vehicle physics parameters (SPEC 2.2). Angles in degrees here, converted at use site.
// Mutable object so the debug panel can tweak values at runtime.

export interface Tuning {
  CAR_LENGTH: number;
  CAR_WIDTH: number;
  WHEELBASE: number;
  MAX_SPEED_FWD: number;
  MAX_SPEED_REV: number;
  ENGINE_ACCEL: number;
  REVERSE_ACCEL: number;
  REVERSE_ENGAGE_DELAY: number;
  BRAKE_DECEL_HIGH: number;
  BRAKE_DECEL_LOW: number;
  BRAKE_ASSIST_SPEED: number;
  ROLL_DRAG: number;
  AIR_DRAG: number;
  LOW_SPEED_FRICTION: number;
  STEER_MAX_LOW: number;
  STEER_MAX_HIGH: number;
  YAW_RESPONSE_GRIP: number;
  YAW_RESPONSE_DRIFT: number;
  LAT_GRIP: number;
  LAT_GRIP_LOWSPEED: number;
  LAT_DRIFT: number;
  LAT_HANDBRAKE: number;
  HANDBRAKE_DECEL: number;
  HANDBRAKE_DECEL_LOW: number;
  HANDBRAKE_YAW_GAIN: number;
  DRIFT_STEER_GAIN: number;
  DRIFT_ALIGN: number;
  DRIFT_ENTER_SLIP: number;
  DRIFT_ENTER_SPEED: number;
  DRIFT_HANDBRAKE_SPEED: number;
  DRIFT_EXIT_SLIP: number;
  DRIFT_EXIT_TIME: number;
  DRIFT_EXIT_SPEED: number;
  GRIP_RECOVERY_TIME: number;
  DRIFT_MOMENTUM_TRANSFER: number;
  MAX_SLIP: number;
}

export const TUNING: Tuning = {
  CAR_LENGTH: 4.2, // m
  CAR_WIDTH: 1.8, // m
  WHEELBASE: 2.6, // m
  MAX_SPEED_FWD: 28, // m/s
  MAX_SPEED_REV: 7, // m/s
  ENGINE_ACCEL: 14, // m/s²
  REVERSE_ACCEL: 7, // m/s²
  REVERSE_ENGAGE_DELAY: 0.25, // s: brake held at standstill before reverse engages
  BRAKE_DECEL_HIGH: 22, // m/s² (vF >= BRAKE_ASSIST_SPEED)
  BRAKE_DECEL_LOW: 9, // m/s² (vF -> 0) precision-stop assist
  BRAKE_ASSIST_SPEED: 4, // m/s
  ROLL_DRAG: 0.6, // m/s²
  AIR_DRAG: 0.0025, // 1/m
  LOW_SPEED_FRICTION: 3.0, // m/s² when no input and |v| < 0.3
  STEER_MAX_LOW: 32, // deg
  STEER_MAX_HIGH: 12, // deg
  YAW_RESPONSE_GRIP: 10, // 1/s
  YAW_RESPONSE_DRIFT: 4, // 1/s
  LAT_GRIP: 12, // 1/s
  LAT_GRIP_LOWSPEED: 20, // 1/s (|v| < 2)
  LAT_DRIFT: 1.2, // 1/s
  LAT_HANDBRAKE: 0.6, // 1/s
  HANDBRAKE_DECEL: 4, // m/s²
  HANDBRAKE_DECEL_LOW: 10, // m/s² (|v| < 3)
  HANDBRAKE_YAW_GAIN: 1.6,
  DRIFT_STEER_GAIN: 1.4,
  DRIFT_ALIGN: 2.0, // 1/s: heading turns toward velocity while drifting (self-align)
  DRIFT_ENTER_SLIP: 12, // deg
  DRIFT_ENTER_SPEED: 8, // m/s
  DRIFT_HANDBRAKE_SPEED: 5, // m/s
  DRIFT_EXIT_SLIP: 5, // deg
  DRIFT_EXIT_TIME: 0.15, // s
  DRIFT_EXIT_SPEED: 3, // m/s
  GRIP_RECOVERY_TIME: 0.35, // s
  DRIFT_MOMENTUM_TRANSFER: 0.25,
  MAX_SLIP: 70, // deg
};

/** Fixed physics timestep (SPEC 1.1). */
export const FIXED_DT = 1 / 120;
export const MAX_SUBSTEPS = 8;
export const MAX_FRAME_DT = 0.1;
