// Arcade car physics (SPEC 2.3). Pure TS, in-place updates (no allocation per step).
import type { Tuning } from '../config/tuning';
import { approachZero, clamp01, DEG, lerp } from './math2d';

export interface CarState {
  x: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  yawRate: number;
  steer: number; // applied steer input (-1..1, +1 = right)
  drifting: boolean;
  gripBlend: number; // 0 = drift friction, 1 = full grip
  slip: number; // rad, signed slip angle β
  driftExitTimer: number;
  reverseTimer: number; // time brake has been held at standstill
  reverseEngaged: boolean;
}

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1 (+1 = right)
  handbrake: boolean;
}

export function createCarState(): CarState {
  return {
    x: 0,
    z: 0,
    heading: 0,
    vx: 0,
    vz: 0,
    yawRate: 0,
    steer: 0,
    drifting: false,
    gripBlend: 1,
    slip: 0,
    driftExitTimer: 0,
    reverseTimer: 0,
    reverseEngaged: false,
  };
}

export function resetCarState(s: CarState, x: number, z: number, heading: number, speed: number): void {
  s.x = x;
  s.z = z;
  s.heading = heading;
  s.vx = Math.sin(heading) * speed;
  s.vz = Math.cos(heading) * speed;
  s.yawRate = 0;
  s.steer = 0;
  s.drifting = false;
  s.gripBlend = 1;
  s.slip = 0;
  s.driftExitTimer = 0;
  s.reverseTimer = 0;
  s.reverseEngaged = false;
}

export function carSpeed(s: CarState): number {
  return Math.hypot(s.vx, s.vz);
}

/** Signed forward speed (m/s). */
export function forwardSpeed(s: CarState): number {
  return s.vx * Math.sin(s.heading) + s.vz * Math.cos(s.heading);
}

export function brakeDecel(vF: number, p: Tuning): number {
  return lerp(p.BRAKE_DECEL_LOW, p.BRAKE_DECEL_HIGH, clamp01(Math.abs(vF) / p.BRAKE_ASSIST_SPEED));
}

export function steerMaxRad(vF: number, p: Tuning): number {
  return lerp(p.STEER_MAX_LOW, p.STEER_MAX_HIGH, clamp01(Math.abs(vF) / p.MAX_SPEED_FWD)) * DEG;
}

export function stepCar(s: CarState, inp: DriveInput, dt: number, p: Tuning): void {
  s.steer = inp.steer;

  // --- decompose velocity into local frame ---
  let fx = Math.sin(s.heading);
  let fz = Math.cos(s.heading);
  let vF = s.vx * fx + s.vz * fz;
  const vL0 = s.vx * -fz + s.vz * fx; // right = (-cosθ, sinθ) = (-fz, fx)
  const speed = Math.hypot(vF, vL0);

  // --- 1. longitudinal ---
  if (inp.throttle > 0) {
    if (vF < -0.5) {
      vF = approachZero(vF, brakeDecel(vF, p) * inp.throttle * dt);
    } else {
      const r = vF / p.MAX_SPEED_FWD;
      vF += p.ENGINE_ACCEL * Math.max(-1, 1 - r * Math.abs(r)) * inp.throttle * dt;
    }
  }

  if (inp.brake > 0) {
    // still sliding (e.g. sideways after a handbrake turn, vF ≈ 0): keep braking, never engage reverse
    if (!s.reverseEngaged && (vF > 0.05 || speed > p.REVERSE_MAX_SLIDE)) {
      vF = approachZero(vF, brakeDecel(vF, p) * inp.brake * dt);
      s.reverseTimer = 0;
    } else {
      s.reverseTimer += dt;
      if (s.reverseEngaged || s.reverseTimer >= p.REVERSE_ENGAGE_DELAY) {
        s.reverseEngaged = true;
        const r = vF / p.MAX_SPEED_REV;
        vF -= p.REVERSE_ACCEL * Math.max(0, 1 - r * r) * inp.brake * dt;
        if (vF < -p.MAX_SPEED_REV) vF = -p.MAX_SPEED_REV;
      } else {
        vF = approachZero(vF, brakeDecel(vF, p) * inp.brake * dt);
      }
    }
  } else {
    s.reverseTimer = 0;
    if (vF >= -0.05) s.reverseEngaged = false;
  }
  if (inp.throttle > 0 && vF >= 0) s.reverseEngaged = false;

  vF = approachZero(vF, (p.ROLL_DRAG + p.AIR_DRAG * vF * vF) * dt);
  if (inp.handbrake) {
    vF = approachZero(vF, (speed < 3 ? p.HANDBRAKE_DECEL_LOW : p.HANDBRAKE_DECEL) * dt);
  }
  if (inp.throttle === 0 && inp.brake === 0 && speed < 0.3) {
    vF = approachZero(vF, p.LOW_SPEED_FRICTION * dt);
  }

  // --- 2. drift state ---
  const beta = Math.atan2(vL0, Math.max(Math.abs(vF), 0.5));
  const absBeta = Math.abs(beta);
  if (!s.drifting) {
    if (
      (inp.handbrake && speed > p.DRIFT_HANDBRAKE_SPEED) ||
      (absBeta > p.DRIFT_ENTER_SLIP * DEG && speed > p.DRIFT_ENTER_SPEED)
    ) {
      s.drifting = true;
      s.driftExitTimer = 0;
    }
  } else {
    if (speed < p.DRIFT_EXIT_SPEED) {
      s.drifting = false;
    } else if (!inp.handbrake && absBeta < p.DRIFT_EXIT_SLIP * DEG) {
      s.driftExitTimer += dt;
      if (s.driftExitTimer >= p.DRIFT_EXIT_TIME) s.drifting = false;
    } else {
      s.driftExitTimer = 0;
    }
  }
  if (s.drifting) s.gripBlend = 0;
  else s.gripBlend = Math.min(1, s.gripBlend + dt / p.GRIP_RECOVERY_TIME);

  // --- 3. yaw ---
  let wTarget: number;
  let k: number;
  if (inp.handbrake) {
    // handbrake turn: the nose swings toward the steer at a rate set by total speed (not vF), so the
    // car keeps rotating past 90° while it slides sideways. No self-align → the angle is the player's.
    wTarget = -inp.steer * p.HANDBRAKE_YAW_RATE * DEG * clamp01(speed / p.HANDBRAKE_YAW_SPEED);
    k = p.HANDBRAKE_YAW_RESPONSE;
  } else {
    const delta = inp.steer * steerMaxRad(vF, p);
    wTarget = -(vF * Math.tan(delta)) / p.WHEELBASE;
    if (s.drifting) {
      wTarget *= p.DRIFT_STEER_GAIN;
      // self-align: heading rotates toward the velocity direction
      wTarget += -beta * p.DRIFT_ALIGN * Math.sign(vF || 1);
    }
    k = lerp(p.YAW_RESPONSE_DRIFT, p.YAW_RESPONSE_GRIP, s.gripBlend);
  }
  s.yawRate += (wTarget - s.yawRate) * (1 - Math.exp(-k * dt));
  if (!s.drifting) {
    // kinematic cap: a gripping car cannot yaw faster than its rolling speed allows
    let cap = (speed * Math.tan(p.STEER_MAX_LOW * DEG)) / p.WHEELBASE;
    if (inp.handbrake) cap *= p.HANDBRAKE_YAW_GAIN;
    if (s.gripBlend >= 1 && Math.abs(s.yawRate) > cap) s.yawRate = Math.sign(s.yawRate) * cap;
  }
  s.heading += s.yawRate * dt;

  // --- 4. lateral (re-decompose on the new heading) ---
  const vx0 = fx * vF + -fz * vL0; // world velocity after longitudinal update
  const vz0 = fz * vF + fx * vL0;
  fx = Math.sin(s.heading);
  fz = Math.cos(s.heading);
  vF = vx0 * fx + vz0 * fz;
  const vL = vx0 * -fz + vz0 * fx;

  const grip = speed < 2 ? p.LAT_GRIP_LOWSPEED : p.LAT_GRIP;
  const mu = inp.handbrake ? p.LAT_HANDBRAKE : lerp(p.LAT_DRIFT, grip, s.gripBlend);
  let vL2 = vL * Math.exp(-mu * dt);
  // sliding friction: the handbrake scrubs the sideways slide at a constant rate, the foot brake harder
  let slideDecel = inp.handbrake ? p.SLIDE_DECEL : 0;
  if ((inp.handbrake || s.drifting) && !s.reverseEngaged) slideDecel += p.SLIDE_BRAKE_DECEL * inp.brake;
  if (slideDecel > 0) vL2 = approachZero(vL2, slideDecel * dt);
  // power-drift only: lost sideways speed is carried forward (a locked rear axle carries nothing)
  if (s.drifting && !inp.handbrake && vF !== 0) {
    vF += Math.sign(vF) * Math.abs(vL - vL2) * p.DRIFT_MOMENTUM_TRANSFER;
  }

  // clamp slip angle while drifting, preserving speed (spin prevention; free while the handbrake is
  // held). Not below drift speed: there lateral grip simply stops a sideways car, it does not push it.
  const maxSlip = (inp.handbrake ? p.MAX_SLIP_HANDBRAKE : p.MAX_SLIP) * DEG;
  const b2 = Math.atan2(Math.abs(vL2), Math.max(Math.abs(vF), 1e-6));
  if (s.drifting && b2 > maxSlip) {
    const sp = Math.hypot(vF, vL2);
    const sf = vF < 0 ? -1 : 1;
    vF = sf * sp * Math.cos(maxSlip);
    vL2 = Math.sign(vL2) * sp * Math.sin(maxSlip);
  }

  s.slip = Math.atan2(vL2, Math.max(Math.abs(vF), 0.5));
  s.vx = fx * vF + -fz * vL2;
  s.vz = fz * vF + fx * vL2;
  s.x += s.vx * dt;
  s.z += s.vz * dt;
}
