// Guard-rail collision in track coordinates (SPEC 2.9). Pure TS, in-place, no allocation.
import type { Tuning } from '../config/tuning';
import { endDrift, type CarState } from './CarPhysics';
import { clamp01, wrapPi } from './math2d';
import type { Track, TrackFrame } from './track/Track';

export interface WallHit {
  side: -1 | 0 | 1; // −1 left wall, +1 right wall, 0 none / end wall
  impact: number; // inbound normal speed (m/s), 0 if none
  sev: number; // 0..1
  scraping: boolean; // touching the wall at speed (sparks, charge ×0.5)
}

export function createWallHit(): WallHit {
  return { side: 0, impact: 0, sev: 0, scraping: false };
}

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
  if (sev >= p.WALL_DRIFT_CANCEL_SEV) endDrift(s, 'cancel');
}

/**
 * Keep the car between wallLeft(s) and wallRight(s), using its d-direction half extent at the
 * current drift angle. `f` is the car's current track frame (from TrackTracker); `f.d` is updated.
 * sideWallsOff: the car flies over the parapets (no-fence jump above PARAPET_CLEAR, SPEC 11.2); the
 * sprint end walls still hold.
 */
export function collideWalls(s: CarState, f: TrackFrame, track: Track, p: Tuning, out: WallHit, sideWallsOff = false): WallHit {
  out.side = 0;
  out.impact = 0;
  out.sev = 0;
  out.scraping = false;

  const sn = Math.sin(f.psi);
  const cs = Math.cos(f.psi);
  const nx = -cs; // right normal
  const nz = sn;
  const rel = wrapPi(s.heading - f.psi);
  const ed = (p.CAR_LENGTH / 2) * Math.abs(Math.sin(rel)) + (p.CAR_WIDTH / 2) * Math.abs(Math.cos(rel));
  const dMax = track.wallRight(f.s) - ed;
  const dMin = track.wallLeft(f.s) + ed;
  let touched = false;

  if (sideWallsOff) {
    // over the parapets: no side response
  } else if (f.d > dMax) {
    respond(s, nx, nz, f.d - dMax, p, out);
    f.d = dMax;
    out.side = 1;
    touched = true;
  } else if (f.d < dMin) {
    respond(s, -nx, -nz, dMin - f.d, p, out);
    f.d = dMin;
    out.side = -1;
    touched = true;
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
