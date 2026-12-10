// Stop confirmation (SPEC 1.4). Pure TS.
import type { CarState, DriveInput } from '../physics/CarPhysics';
import { DEG } from '../physics/math2d';

export interface StopConfig {
  stopSpeed: number; // m/s
  stopYawDeg: number; // deg/s
  judgeMinInside: number;
}

export const STOP_CONFIG: StopConfig = {
  stopSpeed: 0.05,
  stopYawDeg: 1.0,
  judgeMinInside: 0.5,
};

/** none: still moving / committed: judge now / outside: stopped but not in the spot (show hint). */
export type StopResult = 'none' | 'committed' | 'outside';

export function checkStop(
  car: CarState,
  input: DriveInput,
  insideRatio: number,
  cfg: StopConfig = STOP_CONFIG,
): StopResult {
  const speed = Math.hypot(car.vx, car.vz);
  if (speed >= cfg.stopSpeed) return 'none';
  if (Math.abs(car.yawRate) >= cfg.stopYawDeg * DEG) return 'none';
  if (input.throttle > 0) return 'none';
  if (input.brake > 0 && car.reverseEngaged) return 'none';
  if (insideRatio < cfg.judgeMinInside) return 'outside';
  return 'committed';
}

/** Snap the car to a full stop at the moment of commitment. */
export function snapStop(car: CarState): void {
  car.vx = 0;
  car.vz = 0;
  car.yawRate = 0;
  car.slip = 0;
  car.drifting = false;
}
