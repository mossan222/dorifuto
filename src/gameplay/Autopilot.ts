// Autopilot (SPEC 5.8): curvature look-ahead speed + feed-forward / P lane keeping. Pure function.
// Traffic avoidance is an optional input (Phase 2); without cars the bot keeps its current lane.
import { AUTOPILOT, type AutopilotConfig } from '../config/autopilot';
import { TUNING, type Tuning } from '../config/tuning';
import { forwardSpeed, steerMaxRad, type CarState, type DriveInput } from '../physics/CarPhysics';
import { clamp, clamp01, wrapPi } from '../physics/math2d';
import type { Track, TrackFrame } from '../physics/track/Track';

/** Minimal view of a traffic car for avoidance (Phase 2). */
export interface AutopilotTrafficCar {
  sU: number;
  lane: number;
}

/** Nearest base lane to d. */
export function laneAt(track: Track, d: number): number {
  const lw = track.laneCenter(1) - track.laneCenter(0);
  return clamp(Math.round(d / lw + (track.lanes - 1) / 2), 0, track.lanes - 1);
}

/**
 * @param f the car's current track frame (s, d, psi, kappa)
 * @param cruise target cruising speed (m/s)
 * @param cars optional traffic for lane choice (null = keep the current lane)
 */
export function autopilot(
  car: CarState,
  f: TrackFrame,
  track: Track,
  cars: readonly AutopilotTrafficCar[] | null,
  out: DriveInput,
  cruise = AUTOPILOT.AP_CRUISE,
  cfg: AutopilotConfig = AUTOPILOT,
  p: Tuning = TUNING,
  sU = f.s,
): DriveInput {
  const v = forwardSpeed(car);
  const look = Math.max(cfg.AP_LOOKAHEAD_MIN, v * cfg.AP_LOOKAHEAD_TIME);
  let kMax = 0;
  for (let x = 0; x <= look; x += cfg.AP_LOOKAHEAD_STEP) {
    const s = f.s + x;
    if (!track.closed && s > track.length) break;
    const i = Math.min(track.kappa.length - 1, Math.floor(track.wrapS(s) / track.ds));
    kMax = Math.max(kMax, Math.abs(track.kappa[i]));
  }
  let vT = Math.min(cruise, Math.sqrt((p.GRIP_LAT_ACCEL * cfg.AP_GRIP_MARGIN) / Math.max(kMax, 1e-4)));
  if (!track.closed) {
    const left = track.length - cfg.AP_STOP_MARGIN - f.s;
    vT = Math.min(vT, Math.sqrt(2 * cfg.AP_STOP_DECEL * Math.max(0, left)));
  }
  out.throttle = v < vT - 1 ? 1 : 0;
  out.brake = v > vT + 2 ? clamp01((v - vT) / 8) : 0;

  let target = laneAt(track, f.d);
  if (cars && cars.length) target = chooseLane(track, target, sU, cars, cfg);
  const psiDes = clamp(cfg.AP_K_D * (f.d - track.laneCenter(target)), -cfg.AP_PSI_MAX, cfg.AP_PSI_MAX); // + = point left
  const psiRel = wrapPi(car.heading - f.psi);
  const ff = -Math.atan(f.kappa * p.WHEELBASE) / steerMaxRad(Math.max(v, 1), p);
  out.steer = clamp(ff + cfg.AP_K_PSI * (psiRel - psiDes), -1, 1);
  out.drift = false;
  return out;
}

/** Avoid a lane with a car within AP_AVOID_DIST ahead; prefer the freer neighbour (ties → left). */
function chooseLane(track: Track, cur: number, sU: number, cars: readonly AutopilotTrafficCar[], cfg: AutopilotConfig): number {
  const gap = (lane: number) => {
    let g = Infinity;
    for (const c of cars) if (c.lane === lane && c.sU > sU) g = Math.min(g, c.sU - sU);
    return g;
  };
  if (gap(cur) > cfg.AP_AVOID_DIST) return cur;
  let best = cur;
  let bestGap = gap(cur);
  for (const l of [cur - 1, cur + 1]) {
    if (l < 0 || l >= track.lanes) continue;
    const g = gap(l);
    if (g > bestGap) {
      best = l;
      bestGap = g;
    }
  }
  return best;
}
