// Arcade car physics (SPEC 3.3 grip / 3.4 button drift / 11.2 air mode). Pure TS, in-place updates (no
// allocation per step).
import { JUMP } from '../config/jump';
import type { Tuning } from '../config/tuning';
import { approachZero, clamp, clamp01, DEG, lerp, wrapPi } from './math2d';

export type DriftEnd = 'none' | 'release' | 'cancel';

export interface CarState {
  x: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  yawRate: number;
  steer: number; // applied steer input (-1..1, +1 = right)
  gripBlend: number; // 0 = just left a drift, 1 = full grip
  slip: number; // rad, signed slip angle β (right drift → < 0)
  reverseTimer: number; // time brake has been held at standstill
  reverseEngaged: boolean;
  drifting: boolean;
  driftDir: -1 | 0 | 1; // +1 = right drift
  driftTime: number; // s since driftStart
  driftHeld: boolean; // drift button state of the previous step
  driftArm: number; // s left in the steer input buffer after a press
  driftEnd: DriftEnd; // set on the step a drift ends, back to 'none' next step
  pressAge: number; // s since the last drift button press (hop visual)
}

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1 (+1 = right)
  drift: boolean; // drift button held
  /**
   * Raw steer direction pressed right now (−1 / 0 / +1, unsmoothed; the latest press wins when both are
   * held). Optional: the autopilot / bots leave it out and the drift side comes from `steer` alone.
   */
  steerDir?: -1 | 0 | 1;
}

/** Boost-derived modifiers (SPEC 3.7, envelope already applied) and the air mode (SPEC 11.2). */
export interface PhysicsMods {
  capBonus: number; // speed cap multiplier bonus (0.2 → cap ×1.2)
  boostAccel: number; // m/s², applied without throttle
  airborne?: boolean; // in the air: no grip / drive / brake / boost accel, only drag and a little yaw
}

export const NO_MODS: Readonly<PhysicsMods> = Object.freeze({ capBonus: 0, boostAccel: 0, airborne: false });

const PRESS_AGE_IDLE = 99;

export function createCarState(): CarState {
  const s = {} as CarState;
  resetCarState(s, 0, 0, 0, 0);
  return s;
}

export function resetCarState(s: CarState, x: number, z: number, heading: number, speed: number): void {
  s.x = x;
  s.z = z;
  s.heading = heading;
  s.vx = Math.sin(heading) * speed;
  s.vz = Math.cos(heading) * speed;
  s.yawRate = 0;
  s.steer = 0;
  s.gripBlend = 1;
  s.slip = 0;
  s.reverseTimer = 0;
  s.reverseEngaged = false;
  s.drifting = false;
  s.driftDir = 0;
  s.driftTime = 0;
  s.driftHeld = false;
  s.driftArm = 0;
  s.driftEnd = 'none';
  s.pressAge = PRESS_AGE_IDLE;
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

/** End the current drift (no-op when not drifting). */
export function endDrift(s: CarState, reason: 'release' | 'cancel'): void {
  if (!s.drifting) return;
  s.drifting = false;
  s.driftDir = 0;
  s.driftArm = 0;
  s.gripBlend = 0;
  s.driftEnd = reason;
}

/** Smoothstep ease of gripBlend: slow at both ends, so the drift's sideways momentum fades out gently. */
export function gripEase(g: number): number {
  const t = clamp01(g);
  return t * t * (3 - 2 * t);
}

/**
 * Share of thrust along the nose (rest along the velocity). 1 in plain grip; right after a drift
 * it starts at DRIFT_EXIT_THRUST_HEADING so a boost does not shove the car toward the inside.
 */
export function thrustHeadingShare(s: CarState, p: Tuning): number {
  return s.gripBlend >= 1 ? 1 : lerp(p.DRIFT_EXIT_THRUST_HEADING, 1, gripEase(s.gripBlend));
}

/**
 * Instant speed kick, capped at MAX_SPEED_ABS. Drifting (or alongVelocity, e.g. in the air): along the
 * velocity. Grip: along the heading, blended toward the velocity while recovering from a drift
 * (thrustHeadingShare).
 */
export function addSpeed(s: CarState, dv: number, p: Tuning, alongVelocity = false): void {
  const v = Math.hypot(s.vx, s.vz);
  if ((s.drifting || alongVelocity) && v > 1e-6) {
    const k = Math.min(Math.max(0, v + dv), p.MAX_SPEED_ABS) / v;
    s.vx *= k;
    s.vz *= k;
    return;
  }
  let dx = Math.sin(s.heading);
  let dz = Math.cos(s.heading);
  const w = thrustHeadingShare(s, p);
  if (w < 1 && v > 1e-6 && dx * s.vx + dz * s.vz > 0) {
    dx = w * dx + ((1 - w) * s.vx) / v;
    dz = w * dz + ((1 - w) * s.vz) / v;
    const n = Math.hypot(dx, dz);
    dx /= n;
    dz /= n;
  }
  s.vx += dx * dv;
  s.vz += dz * dv;
  const v2 = Math.hypot(s.vx, s.vz);
  if (v2 > p.MAX_SPEED_ABS) {
    const k = p.MAX_SPEED_ABS / v2;
    s.vx *= k;
    s.vz *= k;
  }
}

export function stepCar(s: CarState, inp: DriveInput, dt: number, p: Tuning, mods: Readonly<PhysicsMods> = NO_MODS): void {
  s.steer = inp.steer;
  s.driftEnd = 'none';
  if (mods.airborne) {
    stepAir(s, inp, dt, p);
    return;
  }

  // --- drift button: press edge, input buffer, start / end (SPEC 3.4) ---
  const pressed = inp.drift && !s.driftHeld;
  s.driftHeld = inp.drift;
  s.pressAge += dt;
  if (pressed) {
    s.driftArm = p.DRIFT_INPUT_BUFFER;
    s.pressAge = 0;
  }
  const speed = Math.hypot(s.vx, s.vz);
  if (s.drifting) {
    if (!inp.drift) endDrift(s, 'release');
    else if (speed < p.DRIFT_EXIT_SPEED) endDrift(s, 'cancel');
  } else if (s.driftArm > 0) {
    // The smoothed steer lags the keys / pad: right after a flip (S-curve, keyboard roll-over, a finger
    // sliding across the pad) it still sits on the side the player just left. Never lock the drift that
    // way: wait for it to cross, holding the buffer meanwhile (the crossing takes ≤ 1 / steerReverse s).
    const want = inp.steerDir ?? 0;
    const lagging = want !== 0 && inp.steer * want < 0;
    if (!lagging) s.driftArm = Math.max(0, s.driftArm - dt);
    if (
      inp.drift &&
      !lagging &&
      speed >= p.DRIFT_MIN_SPEED &&
      forwardSpeed(s) > 0 &&
      Math.abs(inp.steer) >= p.DRIFT_STEER_DEADZONE
    ) {
      s.drifting = true;
      s.driftDir = inp.steer > 0 ? 1 : -1;
      s.driftTime = 0;
      s.driftArm = 0;
      s.reverseEngaged = false;
    }
  }

  const vCap = p.MAX_SPEED_FWD * (1 + mods.capBonus);
  if (s.drifting) stepDrift(s, inp, dt, p, mods, vCap);
  else stepGrip(s, inp, dt, p, mods, vCap);
}

/**
 * Air mode (SPEC 11.2): the velocity keeps its direction (no grip) and only loses air drag; steering
 * trims the yaw a little. No new drift; a drift in progress is frozen (no φ rotation, no driftTime)
 * and releasing the button ends it right there (the caller fires the mini turbo). gripBlend and the
 * reverse logic are frozen.
 */
function stepAir(s: CarState, inp: DriveInput, dt: number, p: Tuning): void {
  const pressed = inp.drift && !s.driftHeld;
  s.driftHeld = inp.drift;
  s.pressAge += dt;
  if (pressed) s.pressAge = 0;
  s.driftArm = 0;
  if (s.drifting && !inp.drift) endDrift(s, 'release');

  const v = Math.hypot(s.vx, s.vz);
  if (v > 1e-6) {
    const k = Math.max(0, v - p.AIR_DRAG * v * v * dt) / v;
    s.vx *= k;
    s.vz *= k;
  }
  // +steer = right = heading decreases (SPEC 0.3)
  const target = -inp.steer * JUMP.AIR_YAW_MAX;
  s.yawRate += (target - s.yawRate) * (1 - Math.exp(-JUMP.AIR_YAW_RESPONSE * dt));
  s.heading += s.yawRate * dt;
  const fx = Math.sin(s.heading);
  const fz = Math.cos(s.heading);
  s.slip = Math.atan2(s.vx * -fz + s.vz * fx, Math.max(Math.abs(s.vx * fx + s.vz * fz), 0.5));
  s.x += s.vx * dt;
  s.z += s.vz * dt;
}

/** Drift: rotate the velocity direction by a steer-selected lateral g; the body follows at a target angle. */
function stepDrift(s: CarState, inp: DriveInput, dt: number, p: Tuning, mods: Readonly<PhysicsMods>, vCap: number): void {
  const dir = s.driftDir;
  let v = Math.hypot(s.vx, s.vz);
  let phi = Math.atan2(s.vx, s.vz);
  const k = clamp01((inp.steer * dir + 1) / 2); // 0 = counter-steer (wide), 1 = steer in (tight)
  const aLat = lerp(p.DRIFT_ALAT_WIDE, p.DRIFT_ALAT_TIGHT, k);

  if (v < vCap) {
    const r = v / vCap;
    v += p.ENGINE_ACCEL * p.DRIFT_THRUST_SCALE * (1 - r * r) * inp.throttle * dt;
  }
  if (mods.boostAccel > 0) {
    const r = clamp01(v / vCap);
    v += mods.boostAccel * (1 - r * r) * dt;
  }
  v -= (p.ROLL_DRAG + p.AIR_DRAG * v * v + p.DRIFT_DRAG) * dt + brakeDecel(v, p) * inp.brake * dt;
  if (v > vCap) v = Math.max(vCap, v - p.OVERSPEED_DECEL * dt);
  v = clamp(v, 0, p.MAX_SPEED_ABS);

  phi += ((-dir * aLat) / Math.max(v, p.DRIFT_MIN_SPEED)) * dt;
  const betaT = -dir * lerp(p.DRIFT_SLIP_WIDE, p.DRIFT_SLIP_TIGHT, k) * DEG;
  const dTheta = wrapPi(phi + betaT - s.heading) * (1 - Math.exp(-p.DRIFT_YAW_RESPONSE * dt));
  s.heading += dTheta;
  s.yawRate = dTheta / dt;

  s.vx = v * Math.sin(phi);
  s.vz = v * Math.cos(phi);
  const fx = Math.sin(s.heading);
  const fz = Math.cos(s.heading);
  const vF = s.vx * fx + s.vz * fz;
  const vL = s.vx * -fz + s.vz * fx;
  s.slip = Math.atan2(vL, vF);
  s.driftTime += dt;
  s.reverseTimer = 0;
  s.x += s.vx * dt;
  s.z += s.vz * dt;
}

/** Grip driving (SPEC 3.3): longitudinal → yaw → re-decompose → lateral damping → integrate. */
function stepGrip(s: CarState, inp: DriveInput, dt: number, p: Tuning, mods: Readonly<PhysicsMods>, vCap: number): void {
  let fx = Math.sin(s.heading);
  let fz = Math.cos(s.heading);
  let vF = s.vx * fx + s.vz * fz;
  let vL0 = s.vx * -fz + s.vz * fx; // right = (-cosθ, sinθ) = (-fz, fx)
  const speed = Math.hypot(vF, vL0);
  const recovering = s.gripBlend < 1; // just left a drift (SPEC 3.3 recovery)
  const ease = gripEase(s.gripBlend);
  const vFIn = vF;

  // --- 1. longitudinal ---
  if (inp.throttle > 0) {
    if (vF < -0.5) {
      vF = approachZero(vF, brakeDecel(vF, p) * inp.throttle * dt);
    } else if (vF < vCap) {
      const r = vF / vCap;
      vF += p.ENGINE_ACCEL * (1 - r * r) * inp.throttle * dt;
    }
  }
  if (mods.boostAccel > 0 && inp.brake < 0.5) {
    const r = clamp01(vF / vCap);
    vF += mods.boostAccel * (1 - r * r) * dt;
  }

  // recovery: part of the thrust follows the velocity instead of the inward-pointing nose
  if (recovering && vFIn > 0 && vF > vFIn) {
    const gain = vF - vFIn;
    const w = thrustHeadingShare(s, p);
    const k = (gain * (1 - w)) / speed; // (1 − w)·gain along the unit velocity (vFIn, vL0)/speed
    vF = vFIn + gain * w + k * vFIn;
    vL0 += k * vL0;
  }

  if (inp.brake > 0) {
    // still rolling or sliding: keep braking, never engage reverse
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
  if (vF > vCap) vF = Math.max(vCap, vF - p.OVERSPEED_DECEL * dt);
  if (vF > p.MAX_SPEED_ABS) vF = p.MAX_SPEED_ABS;
  if (inp.throttle === 0 && inp.brake === 0 && speed < 0.3) {
    vF = approachZero(vF, p.LOW_SPEED_FRICTION * dt);
  }

  // --- 2. yaw ---
  const delta = inp.steer * steerMaxRad(vF, p);
  const latCap = p.GRIP_LAT_ACCEL / Math.max(Math.abs(vF), 1);
  // recovery: steering bites gradually, so a held steer-in does not whip the nose further inside
  const steerScale = recovering ? lerp(p.DRIFT_EXIT_STEER_SCALE, 1, ease) : 1;
  const wTarget = clamp(-(vF * Math.tan(delta)) / p.WHEELBASE, -latCap, latCap) * steerScale;
  s.yawRate += (wTarget - s.yawRate) * (1 - Math.exp(-p.YAW_RESPONSE_GRIP * dt));
  // kinematic cap: a gripping car cannot yaw faster than its rolling speed allows
  const cap = (speed * Math.tan(p.STEER_MAX_LOW * DEG)) / p.WHEELBASE;
  if (s.gripBlend >= 1 && Math.abs(s.yawRate) > cap) s.yawRate = Math.sign(s.yawRate) * cap;
  s.heading += s.yawRate * dt;

  const vx0 = fx * vF + -fz * vL0;
  const vz0 = fz * vF + fx * vL0;
  // recovery: the nose swings out toward the velocity, so the slip closes from both sides
  // instead of the velocity snapping onto the inward-pointing nose
  if (recovering && speed > 1) {
    const beta = wrapPi(Math.atan2(vx0, vz0) - s.heading);
    if (Math.abs(beta) < Math.PI / 2) s.heading += beta * (1 - Math.exp(-p.DRIFT_EXIT_ALIGN * (1 - ease) * dt));
  }

  // --- 3. lateral (re-decompose on the new heading) ---
  fx = Math.sin(s.heading);
  fz = Math.cos(s.heading);
  vF = vx0 * fx + vz0 * fz;
  const vL = vx0 * -fz + vz0 * fx;

  s.gripBlend = Math.min(1, s.gripBlend + dt / p.GRIP_RECOVERY_TIME);
  const grip = speed < 2 ? p.LAT_GRIP_LOWSPEED : p.LAT_GRIP;
  const mu = lerp(p.LAT_DRIFT_EXIT, grip, gripEase(s.gripBlend));
  let vL2 = vL * Math.exp(-mu * dt);
  if (recovering) {
    // just left a drift: keep the speed, only the direction lines up with the nose
    vF = (vF < 0 ? -1 : 1) * Math.sqrt(Math.max(0, vF * vF + vL * vL - vL2 * vL2));
  }

  // spin safety clamp (speed preserved). Only when rolling forward at speed: a slow sideways car
  // is simply stopped by lateral grip, not pushed along its nose.
  const maxSlip = p.MAX_SLIP * DEG;
  if (vF > 0 && speed > p.DRIFT_EXIT_SPEED && Math.atan2(Math.abs(vL2), vF) > maxSlip) {
    const sp = Math.hypot(vF, vL2);
    vF = sp * Math.cos(maxSlip);
    vL2 = Math.sign(vL2) * sp * Math.sin(maxSlip);
  }

  s.slip = Math.atan2(vL2, Math.max(Math.abs(vF), 0.5));
  s.vx = fx * vF + -fz * vL2;
  s.vz = fz * vF + fx * vL2;
  s.x += s.vx * dt;
  s.z += s.vz * dt;
}
