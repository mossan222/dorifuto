// Replay camera shots (docs/SPEC_REPLAY_AND_PHOTO.md 2.6). Pure TS (no three.js).
//   TV      trackside stations planned once per course (planTrackside): inside the wall lines, checked by the
//           guard, each covering the range of track whose sight lines are clear; FOV keeps the car's size.
//   CINEMA  low side follow, offset smoothed in the track frame (a drift does not swing it), swaying.
//   HELI    high behind, looking down ≥ MIN_PITCH, distance shortened in fog.
//   AUTO    the broadcast director: TV → CINEMA → HELI → CHASE shots of SHOT seconds, hard cuts.
import { REPLAY } from '../config/replay';
import type { CourseDef } from '../courses/CourseTypes';
import { clamp, DEG } from '../physics/math2d';
import { createTrackFrame, type Track } from '../physics/track/Track';
import type { Vec3Like } from './cameraClearance';
import { carCovered, guardCamera, sightBlocked, type GuardEnv } from './cameraGuard';

export type CamConfig = typeof REPLAY.CAM;

/** A camera position + look point + vertical FOV. */
export interface Shot {
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
  fov: number;
}

export function createShot(): Shot {
  return { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, fov: 50 };
}

/** The car for the cameras: draw position, track s / d (s = wrapped), heading. */
export interface ShotCar {
  x: number;
  y: number;
  z: number;
  s: number;
  d: number;
  heading: number;
}

export interface TracksideStation {
  s: number;
  x: number;
  y: number;
  z: number;
  /** Covered range relative to s (m, along the track). */
  lo: number;
  hi: number;
}

export interface TracksidePlan {
  stations: TracksideStation[];
  /** Share of the sampled course range covered by some station. */
  coverage: number;
}

const f = createTrackFrame();

function world(track: Track, s: number, d: number, h: number, out: Vec3Like): Vec3Like {
  track.sampleAt(track.wrapS(s), f);
  out.x = f.x - Math.cos(f.psi) * d;
  out.z = f.z + Math.sin(f.psi) * d;
  out.y = f.y - d * Math.sin(f.bank) + h;
  return out;
}

/** The course range the cars drive (sprint: start → goal + run-out, lap: the whole loop). */
export function courseRange(course: CourseDef, track: Track): [number, number] {
  if (track.closed) return [0, track.length];
  const c = REPLAY.CAM.TRACKSIDE;
  return [Math.max(0, course.startS - c.RANGE_BEFORE), Math.min(track.length, (course.goalS ?? track.length) + c.RANGE_AFTER)];
}

const cand = { x: 0, y: 0, z: 0 };
const carP = { x: 0, y: 0, z: 0 };

/** Covered range [lo, hi] (relative to s) of a camera at `p` beside s; lo > hi when not even s is seen. */
function coverRange(env: GuardEnv, p: Vec3Like, s: number, range: [number, number], cfg: CamConfig['TRACKSIDE']): [number, number] {
  const t = env.track;
  const lanes = [t.laneCenter(0), t.laneCenter(t.lanes - 1)];
  const seen = (ds: number): boolean => {
    const ss = s + ds;
    if (!t.closed && (ss < range[0] || ss > range[1])) return false;
    for (const d of lanes) {
      world(t, ss, d, cfg.LOOK_HEIGHT, carP);
      if (sightBlocked(env, p, carP, ss)) return false;
    }
    return true;
  };
  if (!seen(0)) return [1, 0];
  let hi = 0;
  while (hi + cfg.COVER_STEP <= cfg.COVER && seen(hi + cfg.COVER_STEP)) hi += cfg.COVER_STEP;
  let lo = 0;
  while (lo - cfg.COVER_STEP >= -cfg.COVER && seen(lo - cfg.COVER_STEP)) lo -= cfg.COVER_STEP;
  return [lo, hi];
}

/**
 * Plan the TV stations of a course: a candidate every SPACING m (outside of the curve first, then the
 * other side; a few heights), inside the walls, accepted only when the guard leaves it in place and its
 * sight lines cover enough of the track.
 */
export function planTrackside(env: GuardEnv, course: CourseDef, cfg: CamConfig = REPLAY.CAM): TracksidePlan {
  const t = env.track;
  const c = cfg.TRACKSIDE;
  const g = REPLAY.GUARD;
  const range = courseRange(course, t);
  const heights = env.theme === 'touge' ? c.HEIGHTS_TOUGE : c.HEIGHTS_CITY;
  const stations: TracksideStation[] = [];
  let k = 0;
  for (let s = range[0] + c.SPACING / 2; s < range[1]; s += c.SPACING, k++) {
    t.sampleAt(t.wrapS(s), f);
    const kap = f.kappa;
    // kappa > 0: turning left → the outside is the right (+d)
    const out: 1 | -1 = Math.abs(kap) > c.STRAIGHT_KAPPA ? (kap > 0 ? 1 : -1) : k % 2 === 0 ? 1 : -1;
    let best: TracksideStation | null = null;
    for (const side of [out, -out as 1 | -1]) {
      const ss = t.wrapS(s);
      const d = side > 0 ? t.wallRight(ss) - g.WALL_MARGIN - c.WALL_INSET : t.wallLeft(ss) + g.WALL_MARGIN + c.WALL_INSET;
      for (const h of heights) {
        world(t, s, d, h, cand);
        const target = world(t, s, t.laneCenter(Math.floor(t.lanes / 2)), c.LOOK_HEIGHT, { x: 0, y: 0, z: 0 });
        const moved = guardCamera(env, cand, { target, hintS: ss });
        if (moved > c.STILL) continue; // stations sit where the guard has nothing to say
        const [lo, hi] = coverRange(env, cand, s, range, c);
        if (hi - lo < c.MIN_COVER) continue;
        if (!best || hi - lo > best.hi - best.lo) best = { s: ss, x: cand.x, y: cand.y, z: cand.z, lo, hi };
      }
      if (best && best.hi - best.lo >= 2 * c.COVER - c.COVER_STEP) break;
    }
    if (best) stations.push(best);
  }
  // coverage of the driven range
  let n = 0;
  let hit = 0;
  for (let s = range[0]; s < range[1]; s += c.COVER_STEP, n++) {
    if (stationsCovering(stations, t, s).length) hit++;
  }
  return { stations, coverage: n ? hit / n : 0 };
}

function rel(t: Track, s: number, st: TracksideStation): number {
  return t.closed ? t.deltaS(t.wrapS(s), st.s) : s - st.s;
}

export function stationsCovering(stations: readonly TracksideStation[], t: Track, s: number): TracksideStation[] {
  return stations.filter((st) => {
    const r = rel(t, s, st);
    return r >= st.lo && r <= st.hi;
  });
}

/** Keep the current station while it covers the car; else the covering one that keeps it longest. */
export function pickStation(plan: TracksidePlan, t: Track, s: number, current: TracksideStation | null): TracksideStation | null {
  if (current) {
    const r = rel(t, s, current);
    if (r >= current.lo && r <= current.hi) return current;
  }
  let best: TracksideStation | null = null;
  let left = -Infinity;
  for (const st of plan.stations) {
    const r = rel(t, s, st);
    if (r < st.lo || r > st.hi) continue;
    if (st.hi - r > left) {
      left = st.hi - r;
      best = st;
    }
  }
  return best;
}

/** FOV that shows `size` m at `dist` as `share` of the screen height. */
export function fovFor(dist: number, size: number, share: number, range: readonly [number, number]): number {
  return clamp((2 * Math.atan(size / (2 * Math.max(0.1, dist) * share))) / DEG, range[0], range[1]);
}

/** TV shot from a station (null when the car is beyond the fog share). */
export function tvShot(st: TracksideStation, car: ShotCar, fogFar: number, out: Shot, cfg: CamConfig = REPLAY.CAM): Shot | null {
  const c = cfg.TRACKSIDE;
  const ly = car.y + c.LOOK_HEIGHT;
  const dist = Math.hypot(car.x - st.x, ly - st.y, car.z - st.z);
  if (dist > fogFar * REPLAY.GUARD.FOG_SHARE) return null;
  out.x = st.x;
  out.y = st.y;
  out.z = st.z;
  out.lx = car.x;
  out.ly = ly;
  out.lz = car.z;
  out.fov = fovFor(dist, c.CAR_SIZE, (c.APPARENT[0] + c.APPARENT[1]) / 2, c.FOV);
  return out;
}

const fe = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));

/** CINEMA: low beside the car, offset smoothed in the track frame, swaying round the car. */
export class CinemaShot {
  private side: 1 | -1 = 1;
  private dOff = 0;
  private along = 0;
  private t = 0;
  private fresh = true;

  reset(): void {
    this.fresh = true;
  }

  update(env: GuardEnv, car: ShotCar, dt: number, out: Shot, cfg: CamConfig = REPLAY.CAM): Shot {
    const c = cfg.CINEMA;
    const g = REPLAY.GUARD;
    const t = env.track;
    const wl = t.wallLeft(car.s) + g.WALL_MARGIN;
    const wr = t.wallRight(car.s) - g.WALL_MARGIN;
    const roomR = wr - car.d;
    const roomL = car.d - wl;
    const need = c.SIDE * c.SWITCH_ROOM;
    if (this.fresh) this.side = roomR >= roomL ? 1 : -1;
    else if ((this.side > 0 ? roomR : roomL) < need && (this.side > 0 ? roomL : roomR) > (this.side > 0 ? roomR : roomL) + c.SWITCH_MARGIN) this.side = this.side > 0 ? -1 : 1;
    this.t += dt;
    const phi = c.SWAY_DEG * DEG * Math.sin((2 * Math.PI * this.t) / c.SWAY_PERIOD);
    const dT = clamp(car.d + this.side * c.SIDE * Math.cos(phi), wl, wr);
    const aT = c.AHEAD + c.SIDE * Math.sin(phi);
    if (this.fresh) {
      this.dOff = dT - car.d;
      this.along = aT;
      this.fresh = false;
    } else {
      const k = fe(dt, c.LAG);
      this.dOff += (dT - car.d - this.dOff) * k;
      this.along += (aT - this.along) * k;
    }
    const d = clamp(car.d + this.dOff, wl, wr);
    world(t, car.s + this.along, d, c.HEIGHT, out);
    out.y = Math.max(out.y, car.y + c.MIN_OVER_CAR);
    out.lx = car.x;
    out.ly = car.y + c.LOOK_HEIGHT;
    out.lz = car.z;
    out.fov = c.FOV;
    guardCamera(env, out, { target: { x: car.x, y: car.y + c.LOOK_HEIGHT, z: car.z }, hintS: car.s });
    return out;
  }
}

/** HELI: high behind along the track, looking down at the car (closer in fog). */
export class HeliShot {
  private px = 0;
  private py = 0;
  private pz = 0;
  private fresh = true;

  reset(): void {
    this.fresh = true;
  }

  update(env: GuardEnv, car: ShotCar, dt: number, fogFar: number, out: Shot, cfg: CamConfig = REPLAY.CAM): Shot {
    const c = cfg.HELI;
    const t = env.track;
    const full = Math.hypot(c.BACK, c.HEIGHT);
    const k = clamp((fogFar * REPLAY.GUARD.FOG_SHARE) / full, c.FOG_MIN_SCALE, 1);
    const back = c.BACK * k;
    const up = Math.max(c.HEIGHT * k, back * Math.tan(c.MIN_PITCH * DEG));
    world(t, car.s - back, car.d * c.D_SHARE, 0, out);
    const tx = out.x;
    const tz = out.z;
    const ty = car.y + up;
    if (this.fresh) {
      this.px = tx;
      this.py = ty;
      this.pz = tz;
      this.fresh = false;
    } else {
      const a = fe(dt, c.LAG);
      this.px += (tx - this.px) * a;
      this.py += (ty - this.py) * a;
      this.pz += (tz - this.pz) * a;
    }
    out.x = this.px;
    out.y = this.py;
    out.z = this.pz;
    world(t, car.s + c.LEAD, car.d, 0, cand);
    out.lx = (car.x + cand.x) / 2;
    out.ly = car.y + c.LOOK_HEIGHT;
    out.lz = (car.z + cand.z) / 2;
    out.fov = c.FOV;
    guardCamera(env, out, { target: { x: car.x, y: car.y + c.GUARD_LOOK, z: car.z }, hintS: car.s });
    return out;
  }
}

export type AutoShotKind = 'tv' | 'cinema' | 'heli' | 'chase';

/** AUTO: shot lengths in SHOT, the ORDER cycle (no repeats), skipping what is not available now. */
export class AutoDirector {
  kind: AutoShotKind = 'chase';
  private left = 0;
  private seed = 12345;
  private idx = -1;

  reset(): void {
    this.left = 0;
    this.idx = -1;
  }

  private rnd(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** Cut now to `kind` (events: drift start → cinema, jump → heli …) if the current shot ran long enough. */
  request(kind: AutoShotKind, avail: (k: AutoShotKind) => boolean, minShown: number = REPLAY.CAM.AUTO.MIN_SHOWN): void {
    const cfg = REPLAY.CAM.AUTO;
    const len = cfg.SHOT[0];
    if (this.kind === kind || !avail(kind) || this.left > len - minShown) return;
    this.kind = kind;
    this.idx = Math.max(0, cfg.ORDER.indexOf(kind));
    this.left = cfg.SHOT[0] + (cfg.SHOT[1] - cfg.SHOT[0]) * this.rnd();
  }

  /** Advance by dt; returns true on a cut. */
  update(dt: number, avail: (k: AutoShotKind) => boolean): boolean {
    const cfg = REPLAY.CAM.AUTO;
    this.left -= dt;
    if (this.left > 0 && avail(this.kind)) return false;
    const order = cfg.ORDER as readonly AutoShotKind[];
    for (let i = 1; i <= order.length; i++) {
      const j = (this.idx + i) % order.length;
      const k = order[j];
      if (k === this.kind && i < order.length) continue;
      if (!avail(k)) continue;
      this.idx = j;
      this.kind = k;
      break;
    }
    this.left = cfg.SHOT[0] + (cfg.SHOT[1] - cfg.SHOT[0]) * this.rnd();
    return true;
  }
}

/** HELI makes sense now (the car is not under another deck). */
export function heliAvailable(env: GuardEnv, car: ShotCar): boolean {
  return !carCovered(env, car.x, car.y, car.z, car.s);
}

