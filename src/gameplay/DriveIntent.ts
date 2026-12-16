// Drive intent (docs/SPEC_REPLAY_AND_PHOTO.md 2.2): the digital "what the player wants" of one fixed step
// (throttle / brake / left / right / drift) and the analog ramps that turn it into a DriveInput. Pure TS.
// Input.sample (live play) and the replay (input tape) both go through rampDrive, so a replayed run gets
// the very same double values step by step (no float quantization of the analog input).
import type { DriveInput } from '../physics/CarPhysics';

export interface InputRates {
  throttleUp: number; // s for 0→1
  throttleDown: number;
  brakeUp: number;
  brakeDown: number;
  steerToward: number; // units/s
  steerReturn: number;
  steerReverse: number;
}

export const INPUT_RATES: InputRates = {
  throttleUp: 0.15,
  throttleDown: 0.08,
  brakeUp: 0.1,
  brakeDown: 0.05,
  steerToward: 4.0,
  steerReturn: 6.0,
  steerReverse: 8.0,
};

/** Intent bits (one byte per fixed step on the tape). */
export const INTENT = {
  THROTTLE: 1, // throttle key or auto-accel
  BRAKE: 2,
  LEFT: 4,
  RIGHT: 8,
  DRIFT: 16,
} as const;

/** The ramp state: the analog values plus the left / right roll-over memory. */
export interface DriveRamp {
  readonly drive: DriveInput;
  leftWas: boolean;
  rightWas: boolean;
  /** Side pressed last (left + right priority). */
  lastSide: -1 | 0 | 1;
}

export function createDriveRamp(): DriveRamp {
  return { drive: { throttle: 0, brake: 0, steer: 0, drift: false, steerDir: 0 }, leftWas: false, rightWas: false, lastSide: 0 };
}

/** Copy every field of `src` into `dst` (the tape's GO state). */
export function copyDriveRamp(src: DriveRamp, dst: DriveRamp): DriveRamp {
  const a = src.drive;
  const b = dst.drive;
  b.throttle = a.throttle;
  b.brake = a.brake;
  b.steer = a.steer;
  b.drift = a.drift;
  b.steerDir = a.steerDir ?? 0;
  dst.leftWas = src.leftWas;
  dst.rightWas = src.rightWas;
  dst.lastSide = src.lastSide;
  return dst;
}

function ramp(v: number, target: number, upTime: number, downTime: number, dt: number): number {
  if (v < target) return Math.min(target, v + dt / upTime);
  if (v > target) return Math.max(target, v - dt / downTime);
  return v;
}

/** Intent byte from the digital states. */
export function intentOf(throttle: boolean, brake: boolean, left: boolean, right: boolean, drift: boolean): number {
  return (throttle ? INTENT.THROTTLE : 0) | (brake ? INTENT.BRAKE : 0) | (left ? INTENT.LEFT : 0) | (right ? INTENT.RIGHT : 0) | (drift ? INTENT.DRIFT : 0);
}

/** One fixed step of the analog ramps toward `intent` (updates and returns st.drive). */
export function rampDrive(st: DriveRamp, intent: number, dt: number, r: InputRates = INPUT_RATES): DriveInput {
  const d = st.drive;
  const braking = (intent & INTENT.BRAKE) !== 0;
  // brake wins over every throttle source (key or auto-accel), so W+S and AUTO+BRAKE behave alike
  const accel = (intent & INTENT.THROTTLE) !== 0 && !braking;
  d.throttle = ramp(d.throttle, accel ? 1 : 0, r.throttleUp, r.throttleDown, dt);
  d.brake = ramp(d.brake, braking ? 1 : 0, r.brakeUp, r.brakeDown, dt);
  d.drift = (intent & INTENT.DRIFT) !== 0;

  // left + right together (keyboard roll-over in an S-curve, two fingers on the pad): the side pressed
  // last wins, so the steer heads where the player is going instead of parking at 0
  const left = (intent & INTENT.LEFT) !== 0;
  const right = (intent & INTENT.RIGHT) !== 0;
  if (left && !st.leftWas) st.lastSide = -1;
  if (right && !st.rightWas) st.lastSide = 1;
  st.leftWas = left;
  st.rightWas = right;
  const target: -1 | 0 | 1 = left && right ? st.lastSide : right ? 1 : left ? -1 : 0;
  d.steerDir = target;
  let rate: number;
  if (target === 0) rate = r.steerReturn;
  else if (d.steer !== 0 && Math.sign(target) !== Math.sign(d.steer)) rate = r.steerReverse;
  else rate = r.steerToward;
  const step = rate * dt;
  if (d.steer < target) d.steer = Math.min(target, d.steer + step);
  else if (d.steer > target) d.steer = Math.max(target, d.steer - step);
  return d;
}
