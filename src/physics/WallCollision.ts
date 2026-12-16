// Guard-rail collision in track coordinates (SPEC 2.9). Pure TS, in-place, no allocation.
// v1.1 (SPEC 11.3): no wall on the side of a hazard section, none while flying over the parapets, and
// the breach check (a very hard ground hit goes through the rail instead of bouncing).
import type { Tuning } from '../config/tuning';
import { endDrift, type CarState } from './CarPhysics';
import { clamp01, wrapPi } from './math2d';
import type { Track, TrackFrame } from './track/Track';

export interface WallHit {
  side: -1 | 0 | 1; // −1 left wall, +1 right wall, 0 none / end wall
  impact: number; // inbound normal speed (m/s), 0 if none
  sev: number; // 0..1
  scraping: boolean; // touching the wall at speed (sparks, charge ×0.5)
  /** v1.1: the car broke through the rail on `side` this step (no push-out / reflection, SPEC 11.3). */
  breach: boolean;
  /** v1.1: clearance from the body edge to the nearer existing side wall (m, before the push-out; ∞ if none). */
  gap: number;
  /** Clearance to the left / right wall (∞ where that side has no wall), SPEC 11.5. */
  gapL: number;
  gapR: number;
}

export function createWallHit(): WallHit {
  return { side: 0, impact: 0, sev: 0, scraping: false, breach: false, gap: Infinity, gapL: Infinity, gapR: Infinity };
}

/** What holds the car this step (SPEC 2.9 v1.1). */
export interface WallOptions {
  /** Flying over the parapets of a no-fence jump: no side walls (the sprint end walls still hold). */
  sideWallsOff: boolean;
  /** Check the breach (on the ground, timed run, course-out enabled). */
  breach: boolean;
  /** Hazard sections keep their wall (course-out disabled / untimed). */
  hazardsSolid: boolean;
}

export const DEFAULT_WALL_OPTIONS: Readonly<WallOptions> = { sideWallsOff: false, breach: false, hazardsSolid: false };

/** Sprint courses: the car centre is kept within [END_MARGIN, L − END_MARGIN]. */
const END_MARGIN = 1;

/** Push out along the outward normal (ox, oz) by pen, then reflect / scrub / align (SPEC 2.9). */
function respond(s: CarState, ox: number, oz: number, pen: number, p: Tuning, out: WallHit): void {
  s.x -= ox * pen;
  s.z -= oz * pen;
  const vn = s.vx * ox + s.vz * oz;
  if (vn <= 0) return;
  const sev = clamp01(vn / p.WALL_FULL_IMPACT);
  s.vx -= ox * vn * (1 + p.WALL_RESTITUTION);
  s.vz -= oz * vn * (1 + p.WALL_RESTITUTION);
  // wall tangent (either direction; only its axis matters)
  const tx = -oz;
  const tz = ox;
  const vt = s.vx * tx + s.vz * tz;
  s.vx -= tx * vt * p.WALL_FRICTION * sev;
  s.vz -= tz * vt * p.WALL_FRICTION * sev;
  let dTheta = wrapPi(Math.atan2(tx, tz) - s.heading);
  if (Math.abs(dTheta) > Math.PI / 2) dTheta = wrapPi(dTheta + Math.PI); // ψ or ψ+π, whichever is nearer
  s.heading += dTheta * p.WALL_ALIGN * sev;
  s.yawRate *= 1 - sev;
  if (vn > out.impact) out.impact = vn;
  if (sev > out.sev) out.sev = sev;
  // v1.5: the drift goes on (MiniTurbo drains the charge by sev); the old cancel only when enabled
  if (p.WALL_DRIFT_CANCEL_ENABLED && sev >= p.WALL_DRIFT_CANCEL_SEV) endDrift(s, 'cancel');
}

/**
 * Whether a ground hit with inbound normal speed `vn` at `speed` breaks through the rail (SPEC 11.3):
 * gripping ≥ WALL_BREACH_IMPACT at ≥ WALL_BREACH_MIN_SPEED; v1.9 drifting already from
 * WALL_BREACH_DRIFT_IMPACT at ≥ WALL_BREACH_DRIFT_MIN_SPEED (a mid-speed drift into the rail breaks it).
 */
export function breachHit(vn: number, speed: number, drifting: boolean, p: Tuning): boolean {
  if (!p.WALL_BREACH_ENABLED) return false;
  if (vn >= p.WALL_BREACH_IMPACT && speed >= p.WALL_BREACH_MIN_SPEED) return true;
  return drifting && vn >= p.WALL_BREACH_DRIFT_IMPACT && speed >= p.WALL_BREACH_DRIFT_MIN_SPEED;
}

/** Breach check of a wall hit along the outward normal (ox, oz); sets out on a breach. */
function breaches(s: CarState, ox: number, oz: number, p: Tuning, out: WallHit): boolean {
  const vn = s.vx * ox + s.vz * oz;
  if (!breachHit(vn, Math.hypot(s.vx, s.vz), s.drifting, p)) return false;
  out.breach = true;
  out.impact = vn;
  out.sev = 1;
  return true;
}

/**
 * Keep the car between wallLeft(s) and wallRight(s), using its d-direction half extent at the
 * current drift angle. `f` is the car's current track frame (from TrackTracker); `f.d` is updated.
 * opts (v1.1): no side walls over the parapets, hazard sections without wall on their side, breach.
 */
export function collideWalls(
  s: CarState,
  f: TrackFrame,
  track: Track,
  p: Tuning,
  out: WallHit,
  opts: Readonly<WallOptions> = DEFAULT_WALL_OPTIONS,
): WallHit {
  out.side = 0;
  out.impact = 0;
  out.sev = 0;
  out.scraping = false;
  out.breach = false;

  const sn = Math.sin(f.psi);
  const cs = Math.cos(f.psi);
  const nx = -cs; // right normal
  const nz = sn;
  const rel = wrapPi(s.heading - f.psi);
  const ed = (p.CAR_LENGTH / 2) * Math.abs(Math.sin(rel)) + (p.CAR_WIDTH / 2) * Math.abs(Math.cos(rel));
  const dMax = track.wallRight(f.s) - ed;
  const dMin = track.wallLeft(f.s) + ed;
  const off = opts.sideWallsOff;
  const right = !off && (opts.hazardsSolid || track.hasWall(f.s, 1));
  const left = !off && (opts.hazardsSolid || track.hasWall(f.s, -1));
  out.gapR = right ? dMax - f.d : Infinity;
  out.gapL = left ? f.d - dMin : Infinity;
  out.gap = Math.min(out.gapL, out.gapR);
  let touched = false;

  if (right && f.d > dMax) {
    out.side = 1;
    if (!(opts.breach && breaches(s, nx, nz, p, out))) {
      respond(s, nx, nz, f.d - dMax, p, out);
      f.d = dMax;
      touched = true;
    }
  } else if (left && f.d < dMin) {
    out.side = -1;
    if (!(opts.breach && breaches(s, -nx, -nz, p, out))) {
      respond(s, -nx, -nz, dMin - f.d, p, out);
      f.d = dMin;
      touched = true;
    }
  }

  if (!track.closed) {
    // along-track offset beyond the clamped ends
    const sEff = f.s + (s.x - f.x) * sn + (s.z - f.z) * cs;
    const sMax = track.length - END_MARGIN;
    if (sEff < END_MARGIN) {
      respond(s, -sn, -cs, END_MARGIN - sEff, p, out);
      touched = true;
    } else if (sEff > sMax) {
      respond(s, sn, cs, sEff - sMax, p, out);
      touched = true;
    }
  }

  out.scraping = touched && Math.hypot(s.vx, s.vz) > p.WALL_SCRAPE_MIN_SPEED;
  return out;
}
