// Autopilot (SPEC 5.8): curvature look-ahead speed + feed-forward / P lane keeping. Pure function.
// Traffic avoidance is an optional input; without cars the bot keeps its current lane.
// v1.1: straight take-off before a jump lip; a bosozoku occupies its 2-lane band (SPEC 11.4).
// v1.3 (SPEC 13.6): full cruise from AP_GAP_RUNUP before a gap lip, straight from AP_GAP_ALIGN_DIST.
import { AUTOPILOT, type AutopilotConfig } from '../config/autopilot';
import { TUNING, type Tuning } from '../config/tuning';
import { forwardSpeed, steerMaxRad, type CarState, type DriveInput } from '../physics/CarPhysics';
import { clamp, clamp01, wrapPi } from '../physics/math2d';
import type { JumpProfile } from '../physics/track/JumpProfile';
import type { Track, TrackFrame } from '../physics/track/Track';

/** Minimal view of a traffic car for avoidance (a car changing lanes is listed once per lane it occupies). */
export interface AutopilotTrafficCar {
  sU: number;
  lane: number;
  /** Speed along the track (m/s): the bot follows it when it cannot pass. */
  v: number;
  /**
   * v1.1: a bosozoku band entry (listed once per band lane while Δs ∈ [−AP_SIDE_CLEAR, AP_AVOID_DIST +
   * AP_BOSO_EXTRA]): the lane is occupied — never chosen, and left when the bot is on it.
   */
  boso?: boolean;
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
 * @param jumps the course jumps (v1.1): within AP_JUMP_ALIGN_DIST of a lip the bot drives straight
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
  jumps: JumpProfile | null = null,
): DriveInput {
  const v = forwardSpeed(car);
  // v1.3 (SPEC 13.6): the run-up to a gap is taken at AP_CRUISE whatever the cruise asked for (FINISH / RESULT 18 m/s too)
  const gapDist = jumps !== null && jumps.gaps.length > 0 ? jumps.distToLip(sU, true) : Infinity;
  if (gapDist <= cfg.AP_GAP_RUNUP) cruise = cfg.AP_CRUISE;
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
  // v1.1 (SPEC 5.8): before a lip, no lane change and no lateral correction (straight take-off)
  const align = jumps !== null && (jumps.distToLip(sU) <= cfg.AP_JUMP_ALIGN_DIST || gapDist <= cfg.AP_GAP_ALIGN_DIST);
  const hz = hazardLanes(track, f.s, cfg);
  let target = laneAt(track, f.d);
  if (!align) {
    if (cars && cars.length) target = chooseLane(track, target, sU, cars, cfg, hz);
    else if (hz & (1 << target)) target += target === 0 ? 1 : -1; // move inward off the hazard lane
  }
  if (cars && cars.length) {
    // cannot pass (yet): follow the nearest car ahead that overlaps the bot laterally
    const lead = leadCar(track, f.d, sU, cars, cfg.AP_FOLLOW_LAT);
    if (lead) vT = Math.min(vT, Math.max(0, lead.v + cfg.AP_FOLLOW_K * (lead.sU - sU - cfg.AP_FOLLOW_GAP)));
  }
  out.throttle = v < vT - 1 ? 1 : 0;
  out.brake = v > vT + 2 ? clamp01((v - vT) / 8) : 0;

  const kD = Math.min(cfg.AP_K_D, 1 / (Math.max(v, 1) * cfg.AP_LAT_TAU)); // first-order lateral approach
  const psiDes = align ? 0 : clamp(kD * (f.d - track.laneCenter(target)), -cfg.AP_PSI_MAX, cfg.AP_PSI_MAX); // + = point left
  const psiRel = wrapPi(car.heading - f.psi);
  const ff = -Math.atan(f.kappa * p.WHEELBASE) / steerMaxRad(Math.max(v, 1), p);
  out.steer = clamp(ff + cfg.AP_K_PSI * (psiRel - psiDes), -1, 1);
  out.drift = false;
  return out;
}

/**
 * Lanes to stay off (bit mask): the outermost lane on the side of a hazard section that starts within
 * AP_HAZARD_LEAD ahead of s or covers s (SPEC 5.8 v1.1).
 */
export function hazardLanes(track: Track, s: number, cfg: AutopilotConfig = AUTOPILOT): number {
  if (track.hazards.length === 0) return 0;
  let m = 0;
  for (let x = 0; x <= cfg.AP_HAZARD_LEAD; x += cfg.AP_LOOKAHEAD_STEP * 5) {
    const u = track.closed ? s + x : Math.min(s + x, track.length);
    if (!track.hasWall(u, -1)) m |= 1;
    if (!track.hasWall(u, 1)) m |= 1 << (track.lanes - 1);
  }
  return m;
}

/** Nearest car ahead whose lane centre is within `lat` of d (null if none). */
function leadCar(track: Track, d: number, sU: number, cars: readonly AutopilotTrafficCar[], lat: number): AutopilotTrafficCar | null {
  let best: AutopilotTrafficCar | null = null;
  for (const c of cars) {
    if (c.sU > sU && Math.abs(track.laneCenter(c.lane) - d) < lat && (!best || c.sU < best.sU)) best = c;
  }
  return best;
}

/**
 * Avoid a lane with a car within AP_AVOID_DIST ahead; prefer the freer neighbour (ties → left). A
 * neighbour with a car alongside (up to AP_SIDE_CLEAR behind) counts as blocked (gap 0), and one with
 * less than AP_SWITCH_MIN_GAP of room is not taken. v1.1: a bosozoku band lane or a hazard lane (mask
 * `hz`) is never taken; on one, the bot only leaves for a lane with AP_AVOID_DIST of room ahead (across
 * the next one if need be) — a forced move must not cut in close behind slow traffic — and otherwise stays
 * and follows.
 */
function chooseLane(track: Track, cur: number, sU: number, cars: readonly AutopilotTrafficCar[], cfg: AutopilotConfig, hz = 0): number {
  const gap = (lane: number, behind: number) => {
    let g = Infinity;
    for (const c of cars) if (c.lane === lane && c.sU > sU - behind) g = Math.min(g, Math.max(0, c.sU - sU));
    return g;
  };
  const band = (lane: number) => {
    if (hz & (1 << lane)) return true;
    for (const c of cars) if (c.boso && c.lane === lane) return true;
    return false;
  };
  const onBand = band(cur);
  const curGap = onBand ? 0 : gap(cur, 0);
  if (curGap > cfg.AP_AVOID_DIST) return cur;
  const need = onBand ? cfg.AP_AVOID_DIST : cfg.AP_SWITCH_MIN_GAP;
  let best = cur;
  let bestGap = curGap;
  for (const l of [cur - 1, cur + 1]) {
    if (l < 0 || l >= track.lanes || band(l)) continue;
    const g = gap(l, cfg.AP_SIDE_CLEAR);
    if (g >= need && g > bestGap) {
      best = l;
      bestGap = g;
    }
  }
  if (best !== cur || !onBand) return best;
  // on the band with both neighbours in the band / blocked: cross the other band lane when it is clear
  for (const dir of [-1, 1]) {
    const mid = cur + dir;
    const far = cur + 2 * dir;
    if (far < 0 || far >= track.lanes || band(far)) continue;
    const g = gap(far, cfg.AP_SIDE_CLEAR);
    if (gap(mid, cfg.AP_SIDE_CLEAR) >= need && g >= need && g > bestGap) {
      best = far;
      bestGap = g;
    }
  }
  return best;
}
