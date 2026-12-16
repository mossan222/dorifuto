// Common camera guard (docs/SPEC_REPLAY_AND_PHOTO.md 2.6.3). Pure TS (no three.js): replay cameras (TV /
// CINEMA / HELI), the photo orbit and the TV station planning all go through it, so no camera ends up in
// a wall, a building, an upper deck, a gantry / lamp post, the mountain or the forest.
//   walls        low cameras stay WALL_MARGIN inside the wall lines (parapets, the car's height)
//   buildings    city courses: |d| ≤ CITY_CORRIDOR (the buildings start at CORRIDOR_HALF)
//   forest       touge: ≤ TOUGE_OUTSIDE beyond the wall line unless over the tree tops
//   upper decks  (SKYLINE JCT) under a deck above the car: below its underside − CEIL_MARGIN
//   gantries / lamp posts: known positions as vertical cylinders / beams, pushed out of
//   road / terrain: cameraClearance.clearCamera (under, around and the sight line)
// `pull` (photo orbit): the walls / corridor are met by moving toward the car (shorter distance) instead of
// sliding sideways.
import { REPLAY } from '../config/replay';
import { DECK, HIGHWAY_CITY } from '../config/highwayCity';
import type { CourseDef } from '../courses/CourseTypes';
import { clamp } from '../physics/math2d';
import { TRACK } from '../config/track';
import type { DeckCover } from '../physics/track/Stacking';
import { createTrackFrame, type Track } from '../physics/track/Track';
import { clearCamera, type HeightFn, type Vec3Like } from './cameraClearance';
import { trackSurfaceAt } from './introPath';

export type GuardConfig = typeof REPLAY.GUARD;

/** A vertical cylinder (x1 = x2) or a horizontal beam (plan segment) with a height range. */
export interface CamObstacle {
  s: number;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  r: number;
  y0: number;
  y1: number;
}

export interface GuardEnv {
  track: Track;
  theme: 'city' | 'touge';
  /** Terrain height (touge), null on city courses. */
  ground: HeightFn | null;
  obstacles: CamObstacle[];
  /** Gantry beams only (sight lines). */
  beams: CamObstacle[];
  /** The track crosses over itself somewhere (SKYLINE): the deck checks run. */
  stacked: boolean;
  /** Track sample indices per GRID cell (deck lookups without scanning the whole track). */
  grid: Map<number, number[]>;
}

const GRID = 24;
const cellKey = (cx: number, cz: number) => cx * 100003 + cz;

function buildGrid(track: Track): Map<number, number[]> {
  const g = new Map<number, number[]>();
  for (let k = 0; k < track.x.length; k++) {
    const key = cellKey(Math.floor(track.x[k] / GRID), Math.floor(track.z[k] / GRID));
    let a = g.get(key);
    if (!a) g.set(key, (a = []));
    a.push(k);
  }
  return g;
}

const cand: number[] = [];

/**
 * Stacking.decksCovering through the grid: decks of track parts at least CROSS_MIN_ARC from sSelf whose
 * footprint (wall lines + margin) covers (x, z). Written to `out`; returns the count.
 */
export function decksNear(env: GuardEnv, x: number, z: number, sSelf: number, out: DeckCover[], margin: number): number {
  const t = env.track;
  const reach = t.halfWidth + 2 * TRACK.LANE_WIDTH + margin + 2 * t.ds;
  const reach2 = reach * reach;
  const r = Math.ceil(reach / GRID);
  const cx = Math.floor(x / GRID);
  const cz = Math.floor(z / GRID);
  cand.length = 0;
  for (let i = -r; i <= r; i++) {
    for (let j = -r; j <= r; j++) {
      const a = env.grid.get(cellKey(cx + i, cz + j));
      if (!a) continue;
      for (const k of a) {
        if ((t.x[k] - x) ** 2 + (t.z[k] - z) ** 2 >= reach2) continue;
        if (Math.abs(t.deltaS(k * t.ds, sSelf)) < TRACK.CROSS_MIN_ARC - reach) continue;
        cand.push(k);
      }
    }
  }
  if (!cand.length) return 0;
  cand.sort((a, b) => a - b);
  let count = 0;
  const gap = Math.ceil((3 * reach) / t.ds);
  let i = 0;
  while (i < cand.length) {
    let best = cand[i];
    let bd = Infinity;
    let j = i;
    while (j < cand.length && (j === i || cand[j] - cand[j - 1] <= gap)) {
      const k = cand[j];
      const d2 = (t.x[k] - x) ** 2 + (t.z[k] - z) ** 2;
      if (d2 < bd) {
        bd = d2;
        best = k;
      }
      j++;
    }
    i = j;
    const f = t.project(x, z, best * t.ds, dframe);
    if (Math.abs(t.deltaS(f.s, sSelf)) < TRACK.CROSS_MIN_ARC) continue;
    if (f.d < t.wallLeft(f.s) - margin || f.d > t.wallRight(f.s) + margin) continue;
    if (count >= out.length) out.push({ s: 0, d: 0, y: 0 });
    const c = out[count++];
    c.s = f.s;
    c.d = f.d;
    c.y = f.y - f.d * Math.sin(f.bank);
  }
  return count;
}

export interface GuardOpts {
  /** Car / look point (the sight line ends here). */
  target: Vec3Like;
  /** Track s near the camera / car (projection hint, own deck). */
  hintS: number;
  minClear?: number;
  /** Photo orbit: meet the side limits by moving toward the target. */
  pull?: boolean;
  /** Traffic cars near the camera (low cameras rise over them). */
  cars?: readonly { x: number; z: number }[];
}

const frame = createTrackFrame();
const dframe = createTrackFrame();
const sframe = createTrackFrame();
const covers: DeckCover[] = [];
const tmp = { x: 0, y: 0, z: 0 };

/** Road plane height at (s, d) (bank applied). */
function roadY(track: Track, s: number, d: number): number {
  track.sampleAt(track.wrapS(s), frame);
  return frame.y - d * Math.sin(frame.bank);
}

function worldAt(track: Track, s: number, d: number, out: { x: number; z: number }): void {
  track.sampleAt(track.wrapS(s), frame);
  out.x = frame.x - Math.cos(frame.psi) * d;
  out.z = frame.z + Math.sin(frame.psi) * d;
}

/** Gantries (START / CP / GOAL) and city lamp posts as camera obstacles. */
export function courseObstacles(course: CourseDef, track: Track, cfg: GuardConfig = REPLAY.GUARD): CamObstacle[] {
  const out: CamObstacle[] = [];
  const goal = course.type === 'lap' ? course.startS : (course.goalS ?? track.length);
  const p1 = { x: 0, z: 0 };
  const p2 = { x: 0, z: 0 };
  for (const s0 of [course.startS, ...course.checkpoints, goal]) {
    const s = track.wrapS(s0);
    const wl = track.wallLeft(s) - cfg.GANTRY_INSET;
    const wr = track.wallRight(s) + cfg.GANTRY_INSET;
    worldAt(track, s, wl, p1);
    worldAt(track, s, wr, p2);
    const y = roadY(track, s, 0);
    const top = y + DECK.GANTRY_HEIGHT;
    out.push({ s, x1: p1.x, z1: p1.z, x2: p1.x, z2: p1.z, r: cfg.POLE_R, y0: y - cfg.POLE_BELOW, y1: top + cfg.TOP_MARGIN });
    out.push({ s, x1: p2.x, z1: p2.z, x2: p2.x, z2: p2.z, r: cfg.POLE_R, y0: y - cfg.POLE_BELOW, y1: top + cfg.TOP_MARGIN });
    out.push({ s, x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z, r: cfg.BEAM_HALF, y0: top - cfg.BEAM_DEPTH, y1: top + cfg.TOP_MARGIN });
  }
  if (course.scenery.theme !== 'touge') {
    const sp = HIGHWAY_CITY.LAMP_SPACING / 2;
    for (let s = 0; s < track.length; s += sp) {
      const k = Math.round(s / sp);
      const side = k % 2 === 0 ? -1 : 1;
      if (s < cfg.LAMP_END_GAP || s > track.length - cfg.LAMP_END_GAP || !track.hasWall(s, side)) continue;
      const d = side < 0 ? track.wallLeft(s) - DECK.PARAPET_WIDTH / 2 : track.wallRight(s) + DECK.PARAPET_WIDTH / 2;
      worldAt(track, s, d, p1);
      worldAt(track, s, d - side * cfg.LAMP_ARM, p2);
      const y = roadY(track, s, d) + DECK.PARAPET_HEIGHT;
      const top = y + HIGHWAY_CITY.LAMP_HEIGHT;
      out.push({ s, x1: p1.x, z1: p1.z, x2: p1.x, z2: p1.z, r: cfg.POLE_R, y0: y - cfg.LAMP_BELOW, y1: top + cfg.TOP_MARGIN });
      out.push({ s, x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z, r: cfg.POLE_R * cfg.LAMP_ARM_R, y0: top - cfg.LAMP_HEAD, y1: top + cfg.TOP_MARGIN });
    }
  }
  return out;
}

/** Does any part of the track pass over another (sampled every 20 m)? */
function trackIsStacked(env: GuardEnv): boolean {
  const t = env.track;
  for (let s = 0; s < t.length; s += 20) {
    t.sampleAt(s, frame);
    if (decksNear(env, frame.x, frame.z, s, covers, 0) > 0) return true;
  }
  return false;
}

export function buildGuardEnv(course: CourseDef, track: Track, ground: HeightFn | null, cfg: GuardConfig = REPLAY.GUARD): GuardEnv {
  const obstacles = courseObstacles(course, track, cfg);
  const env: GuardEnv = {
    track,
    theme: course.scenery.theme === 'touge' ? 'touge' : 'city',
    ground,
    obstacles,
    beams: obstacles.filter((o) => o.x1 !== o.x2 && o.r === cfg.BEAM_HALF),
    stacked: false,
    grid: buildGrid(track),
  };
  env.stacked = trackIsStacked(env);
  return env;
}

/** Road (or ground off the road) height under a point, from the car's own deck. */
export function guardSurface(env: GuardEnv, x: number, z: number, hintS: number): number | null {
  return trackSurfaceAt(env.track, x, z, hintS, env.ground, sframe);
}

/** Lateral limits [lo, hi] (track d) for a camera at (x, y, z), or null when free. */
function lateralLimits(env: GuardEnv, x: number, y: number, z: number, hintS: number, cfg: GuardConfig, out: { s: number; lo: number; hi: number }): boolean {
  const t = env.track;
  const f = t.project(x, z, hintS, frame);
  const s = f.s;
  const ry = f.y - f.d * Math.sin(f.bank);
  let lo = -Infinity;
  let hi = Infinity;
  if (y - ry < cfg.LOW_H) {
    lo = t.wallLeft(s) + cfg.WALL_MARGIN;
    hi = t.wallRight(s) - cfg.WALL_MARGIN;
  }
  if (env.theme === 'city') {
    lo = Math.max(lo, -cfg.CITY_CORRIDOR);
    hi = Math.min(hi, cfg.CITY_CORRIDOR);
  } else {
    const g = env.ground?.(x, z) ?? ry;
    if (y - g < cfg.TREE_TOP + cfg.TREE_CLEAR) {
      lo = Math.max(lo, t.wallLeft(s) - cfg.TOUGE_OUTSIDE);
      hi = Math.min(hi, t.wallRight(s) + cfg.TOUGE_OUTSIDE);
    }
  }
  out.s = s;
  out.lo = lo;
  out.hi = hi;
  return f.d >= lo - 1e-6 && f.d <= hi + 1e-6;
}

const lim = { s: 0, lo: 0, hi: 0 };

/** The camera is within the side limits (walls / corridor / forest). */
export function lateralOk(env: GuardEnv, p: Vec3Like, hintS: number, cfg: GuardConfig = REPLAY.GUARD): boolean {
  return lateralLimits(env, p.x, p.y, p.z, hintS, cfg, lim);
}

/** Distance from (x, z) to the plan segment of an obstacle, and the push direction. */
function segDist(o: CamObstacle, x: number, z: number, out: { d: number; nx: number; nz: number }): void {
  const ex = o.x2 - o.x1;
  const ez = o.z2 - o.z1;
  const l2 = ex * ex + ez * ez;
  const u = l2 > 0 ? clamp(((x - o.x1) * ex + (z - o.z1) * ez) / l2, 0, 1) : 0;
  const px = o.x1 + ex * u;
  const pz = o.z1 + ez * u;
  let nx = x - px;
  let nz = z - pz;
  const d = Math.hypot(nx, nz);
  if (d > 1e-6) {
    nx /= d;
    nz /= d;
  } else if (l2 > 0) {
    const l = Math.sqrt(l2);
    nx = -ez / l;
    nz = ex / l;
  } else {
    nx = 1;
    nz = 0;
  }
  out.d = d;
  out.nx = nx;
  out.nz = nz;
}

const sd = { d: 0, nx: 0, nz: 0 };

/** Inside an obstacle volume (cylinder / beam)? */
export function inObstacle(env: GuardEnv, p: Vec3Like, hintS: number): CamObstacle | null {
  const t = env.track;
  for (const o of env.obstacles) {
    if (Math.abs(t.deltaS(o.s, t.wrapS(hintS))) > REPLAY.GUARD.OBSTACLE_RANGE) continue;
    if (p.y < o.y0 || p.y > o.y1) continue;
    segDist(o, p.x, p.z, sd);
    if (sd.d < o.r) return o;
  }
  return null;
}

/** The deck above the car that covers (x, z): its underside (−Infinity when none). */
function ceilingAt(env: GuardEnv, x: number, z: number, targetY: number, hintS: number): number {
  if (!env.stacked) return Infinity;
  const n = decksNear(env, x, z, hintS, covers, REPLAY.GUARD.DECK_SLACK);
  let ceil = Infinity;
  for (let i = 0; i < n; i++) {
    const c = covers[i];
    if (c.y > targetY + REPLAY.GUARD.DECK_SLACK) ceil = Math.min(ceil, c.y - DECK.THICKNESS);
  }
  return ceil;
}

/** Floors of other decks below the car under (x, z) (the highest one), or −Infinity. */
function lowerDeckAt(env: GuardEnv, x: number, z: number, targetY: number, hintS: number): number {
  if (!env.stacked) return -Infinity;
  const n = decksNear(env, x, z, hintS, covers, REPLAY.GUARD.DECK_SLACK);
  let floor = -Infinity;
  for (let i = 0; i < n; i++) {
    const c = covers[i];
    if (c.y <= targetY + REPLAY.GUARD.DECK_SLACK) floor = Math.max(floor, c.y);
  }
  return floor;
}

/** The car at (x, y, z) is under another deck (HELI would look at the deck). */
export function carCovered(env: GuardEnv, x: number, y: number, z: number, hintS: number): boolean {
  return Number.isFinite(ceilingAt(env, x, z, y, hintS));
}

/** Upper deck underside / lower deck floor checks of a camera point (true = fine). */
export function deckOk(env: GuardEnv, p: Vec3Like, target: Vec3Like, hintS: number, minClear: number, cfg: GuardConfig = REPLAY.GUARD): boolean {
  if (!env.stacked) return true;
  const ceil = ceilingAt(env, p.x, p.z, target.y, hintS);
  if (p.y > ceil - cfg.CEIL_MARGIN + 1e-6) return false;
  const floor = lowerDeckAt(env, p.x, p.z, target.y, hintS);
  return !(p.y < floor + minClear - 1e-6 && p.y > floor - DECK.THICKNESS - cfg.CEIL_MARGIN);
}

/**
 * Correct camera point `p` in place. Returns how far it moved (m). Order: side limits (slide or pull),
 * obstacles (pushed out), traffic (low cameras rise), road / terrain + sight line (clearCamera), decks.
 */
export function guardCamera(env: GuardEnv, p: Vec3Like, opts: GuardOpts, cfg: GuardConfig = REPLAY.GUARD): number {
  const x0 = p.x;
  const y0 = p.y;
  const z0 = p.z;
  const t = env.track;
  const tg = opts.target;
  const minClear = opts.minClear ?? cfg.MIN_CLEAR;
  // 1. walls / buildings / forest
  if (!lateralLimits(env, p.x, p.y, p.z, opts.hintS, cfg, lim)) {
    if (opts.pull) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < cfg.PULL_STEPS; i++) {
        const k = (lo + hi) / 2;
        tmp.x = tg.x + (x0 - tg.x) * k;
        tmp.y = tg.y + (y0 - tg.y) * k;
        tmp.z = tg.z + (z0 - tg.z) * k;
        if (lateralLimits(env, tmp.x, tmp.y, tmp.z, opts.hintS, cfg, lim)) lo = k;
        else hi = k;
      }
      p.x = tg.x + (x0 - tg.x) * lo;
      p.y = tg.y + (y0 - tg.y) * lo;
      p.z = tg.z + (z0 - tg.z) * lo;
    } else {
      const d = clamp(t.project(p.x, p.z, opts.hintS, frame).d, lim.lo, lim.hi);
      const s = lim.s;
      const ry0 = roadY(t, s, frame.d);
      worldAt(t, s, d, tmp);
      p.x = tmp.x;
      p.z = tmp.z;
      p.y += roadY(t, s, d) - ry0; // keep the height over the road
    }
  }
  // 2. gantries / lamp posts
  for (let pass = 0; pass < 2; pass++) {
    const o = inObstacle(env, p, opts.hintS);
    if (!o) break;
    segDist(o, p.x, p.z, sd);
    if (opts.pull) {
      // toward the target until outside
      let lo = 0;
      let hi = 1;
      const px = p.x;
      const py = p.y;
      const pz = p.z;
      for (let i = 0; i < cfg.PULL_STEPS; i++) {
        const k = (lo + hi) / 2;
        tmp.x = tg.x + (px - tg.x) * k;
        tmp.y = tg.y + (py - tg.y) * k;
        tmp.z = tg.z + (pz - tg.z) * k;
        if (!inObstacle(env, tmp, opts.hintS)) lo = k;
        else hi = k;
      }
      p.x = tg.x + (px - tg.x) * lo;
      p.y = tg.y + (py - tg.y) * lo;
      p.z = tg.z + (pz - tg.z) * lo;
    } else {
      p.x += sd.nx * (o.r - sd.d + cfg.PUSH_OUT);
      p.z += sd.nz * (o.r - sd.d + cfg.PUSH_OUT);
    }
  }
  // 3. traffic beside a low camera
  if (opts.cars) {
    const ry = roadY(t, t.project(p.x, p.z, opts.hintS, frame).s, frame.d);
    if (p.y - ry < cfg.CAR_LIFT) {
      for (const c of opts.cars) {
        if (Math.hypot(c.x - p.x, c.z - p.z) < cfg.CAR_CLEAR) {
          p.y = ry + cfg.CAR_LIFT;
          break;
        }
      }
    }
  }
  // 4. road / terrain under and around + the sight line
  clearCamera(p, { x: tg.x, y: tg.y - 1, z: tg.z }, (x, z) => guardSurface(env, x, z, opts.hintS), env.ground, minClear);
  // 5. decks: under an upper deck / over a lower one
  if (env.stacked) {
    const floor = lowerDeckAt(env, p.x, p.z, tg.y, opts.hintS);
    if (p.y < floor + minClear && p.y > floor - DECK.THICKNESS - cfg.CEIL_MARGIN) p.y = floor + minClear;
    const ceil = ceilingAt(env, p.x, p.z, tg.y, opts.hintS);
    if (p.y > ceil - cfg.CEIL_MARGIN) p.y = Math.max(tg.y - cfg.DECK_SLACK, ceil - cfg.CEIL_MARGIN);
  }
  return Math.hypot(p.x - x0, p.y - y0, p.z - z0);
}

/**
 * The sight line from `a` to `b` is blocked by the terrain, a deck or a gantry beam (sampled every ~2 m).
 */
export function sightBlocked(env: GuardEnv, a: Vec3Like, b: Vec3Like, hintS: number): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const n = Math.max(4, Math.ceil(len / REPLAY.GUARD.SIGHT_STEP));
  for (let i = 1; i < n; i++) {
    const u = i / n;
    tmp.x = a.x + (b.x - a.x) * u;
    tmp.y = a.y + (b.y - a.y) * u;
    tmp.z = a.z + (b.z - a.z) * u;
    if (env.ground) {
      const g = env.ground(tmp.x, tmp.z);
      if (g !== null && tmp.y < g + REPLAY.GUARD.SIGHT_GROUND) return true;
    }
    if (env.stacked) {
      const k = decksNear(env, tmp.x, tmp.z, hintS, covers, 0);
      for (let j = 0; j < k; j++) {
        const c = covers[j];
        if (tmp.y <= c.y + REPLAY.GUARD.SIGHT_DECK && tmp.y >= c.y - DECK.THICKNESS - REPLAY.GUARD.SIGHT_DECK) return true;
      }
    }
    for (const o of env.beams) {
      if (tmp.y < o.y0 || tmp.y > o.y1) continue;
      segDist(o, tmp.x, tmp.z, sd);
      if (sd.d < o.r) return true; // gantry beam / panel (posts are thin against a sight line)
    }
  }
  return false;
}
