// Arc-length resampled track (SPEC 2.4–2.6). Pure TS, Struct-of-Arrays, no per-call allocation.
import { TRACK, trackConfigFor, type TrackConfig } from '../../config/track';
import { clamp, DEG, lerp, lerpAngle, wrapPi } from '../math2d';
import { CatmullRom, type SplineTangents, type Vec3Like } from './CatmullRom';
import { buildPath, type PathOrigin, type PathSeg } from './PathBuilder';

/** Merge-lane widening outside the shoulder (SPEC 2.1 / 2.6). */
export interface ExtraLaneDef {
  side: 'left' | 'right';
  sStart: number; // full width from here
  sTaper: number; // start narrowing here
  sEnd: number; // zero width here
}

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
  psi: number;
  kappa: number;
  grade: number;
  bank: number;
}

export interface TrackFrame extends TrackPoint {
  s: number;
  d: number;
}

/** Section without guard rail on one side (SPEC 2.1 / 11.3). */
export interface HazardSection {
  sStart: number;
  sEnd: number;
  side: 'left' | 'right';
}

/** Minimal course description needed to build a Track (CourseDef satisfies it structurally). */
export interface TrackSource {
  origin: PathOrigin;
  path: readonly PathSeg[];
  type: 'sprint' | 'lap';
  lanes: number;
  extraLanes?: readonly ExtraLaneDef[];
  hazards?: readonly HazardSection[];
  /** Per-course TrackConfig overrides (SPEC_TOUGE_COURSE 1.4); none = TRACK. */
  track?: Partial<TrackConfig>;
}

export function createTrackPoint(): TrackPoint {
  return { x: 0, y: 0, z: 0, psi: 0, kappa: 0, grade: 0, bank: 0 };
}

export function createTrackFrame(): TrackFrame {
  return { x: 0, y: 0, z: 0, psi: 0, kappa: 0, grade: 0, bank: 0, s: 0, d: 0 };
}

const tmpXZ = { x: 0, z: 0 };
const tmpP: TrackPoint = createTrackPoint();

export class Track {
  readonly length: number;
  readonly closed: boolean;
  readonly ds: number;
  readonly lanes: number;
  /** Number of sample intervals N (open: N+1 samples, closed: N samples). */
  readonly n: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly psi: Float64Array;
  readonly kappa: Float64Array;
  readonly grade: Float64Array;
  readonly bank: Float64Array;
  /** Base half width H (lanes + shoulder). */
  readonly halfWidth: number;
  readonly extraLanes: readonly ExtraLaneDef[];
  /** Hazard sections: no wall on their side (SPEC 11.3). Set by fromSource. */
  hazards: readonly HazardSection[] = [];
  readonly spline: CatmullRom;
  private readonly cfg: TrackConfig;

  static fromSource(src: TrackSource, cfg: TrackConfig = trackConfigFor(src)): Track {
    const built = buildPath(src.origin, src.path, src.type, cfg);
    const t = new Track(built.points, built.closed, src.lanes, src.extraLanes ?? [], cfg, built.tangents);
    t.hazards = src.hazards ?? [];
    return t;
  }

  constructor(
    points: readonly Vec3Like[],
    closed: boolean,
    lanes: number,
    extraLanes: readonly ExtraLaneDef[] = [],
    cfg: TrackConfig = TRACK,
    tangents?: SplineTangents,
  ) {
    this.cfg = cfg;
    this.closed = closed;
    this.lanes = lanes;
    this.extraLanes = extraLanes;
    this.halfWidth = (lanes * cfg.LANE_WIDTH) / 2 + cfg.SHOULDER_WIDTH;
    const spline = new CatmullRom(points, closed, tangents);
    this.spline = spline;

    // 1. cumulative XZ chord length table
    const sub = cfg.SPLINE_SUBDIV;
    const m = spline.segmentCount * sub;
    const cum = new Float64Array(m + 1);
    spline.evalXZ(0, 0, tmpXZ);
    let px = tmpXZ.x;
    let pz = tmpXZ.z;
    for (let j = 1; j <= m; j++) {
      const seg = Math.min(spline.segmentCount - 1, Math.floor((j - 1) / sub));
      spline.evalXZ(seg, (j - seg * sub) / sub, tmpXZ);
      cum[j] = cum[j - 1] + Math.hypot(tmpXZ.x - px, tmpXZ.z - pz);
      px = tmpXZ.x;
      pz = tmpXZ.z;
    }
    const L = cum[m];
    this.length = L;
    const N = Math.max(2, Math.round(L / cfg.SAMPLE_DS));
    this.n = N;
    this.ds = L / N;

    // 2. resample at s_k = k·ds by evaluating the spline exactly
    const count = closed ? N : N + 1;
    this.x = new Float64Array(count);
    this.y = new Float64Array(count);
    this.z = new Float64Array(count);
    this.psi = new Float64Array(count);
    this.kappa = new Float64Array(count);
    this.grade = new Float64Array(count);
    this.bank = new Float64Array(count);
    const p = { x: 0, y: 0, z: 0 };
    let j = 0;
    for (let k = 0; k < count; k++) {
      const s = k === N ? L : k * this.ds;
      while (j < m - 1 && cum[j + 1] <= s) j++;
      const span = cum[j + 1] - cum[j];
      const f = span > 0 ? clamp((s - cum[j]) / span, 0, 1) : 0;
      const seg = Math.floor(j / sub);
      spline.evalSegment(seg, (j - seg * sub + f) / sub, p);
      this.x[k] = p.x;
      this.y[k] = p.y;
      this.z[k] = p.z;
    }

    // 3. derived per-sample quantities
    const ds = this.ds;
    const last = count - 1;
    for (let k = 0; k < count; k++) {
      const a = this.nb(k - 1);
      const b = this.nb(k + 1);
      this.psi[k] = Math.atan2(this.x[b] - this.x[a], this.z[b] - this.z[a]);
    }
    for (let k = 0; k < count; k++) {
      const a = this.nb(k - 1);
      const b = this.nb(k + 1);
      const span = closed || (k > 0 && k < last) ? 2 * ds : ds;
      this.kappa[k] = wrapPi(this.psi[b] - this.psi[a]) / span;
      this.grade[k] = (this.y[b] - this.y[a]) / span;
    }
    const bankMax = cfg.BANK_MAX * DEG;
    for (let k = 0; k < count; k++) {
      let sum = 0;
      for (let t = -4; t <= 4; t++) sum += this.kappa[this.nb(k + t)];
      this.bank[k] = clamp((-sum / 9) * cfg.BANK_GAIN, -bankMax, bankMax);
    }
  }

  /** Neighbour sample index: wraps (closed) or clamps (open). */
  private nb(k: number): number {
    if (this.closed) {
      const n = this.n;
      return ((k % n) + n) % n;
    }
    return k < 0 ? 0 : k > this.n ? this.n : k;
  }

  /** Closed: s mod L into [0, L). Open: clamp to [0, L]. */
  wrapS(s: number): number {
    const L = this.length;
    if (this.closed) {
      const r = s % L;
      return r < 0 ? r + L : r;
    }
    return s < 0 ? 0 : s > L ? L : s;
  }

  /** a − b along the track (closed: folded into (−L/2, L/2]). */
  deltaS(a: number, b: number): number {
    const d = a - b;
    if (!this.closed) return d;
    const L = this.length;
    let r = d % L;
    if (r <= -L / 2) r += L;
    else if (r > L / 2) r -= L;
    return r;
  }

  sampleAt<T extends TrackPoint>(s: number, out: T): T {
    const u = this.wrapS(s) / this.ds;
    let i = Math.floor(u);
    let f = u - i;
    let j: number;
    if (this.closed) {
      i %= this.n;
      j = i + 1 === this.n ? 0 : i + 1;
    } else {
      if (i >= this.n) {
        i = this.n - 1;
        f = 1;
      }
      j = i + 1;
    }
    out.x = lerp(this.x[i], this.x[j], f);
    out.y = lerp(this.y[i], this.y[j], f);
    out.z = lerp(this.z[i], this.z[j], f);
    out.psi = wrapPi(lerpAngle(this.psi[i], this.psi[j], f));
    out.kappa = lerp(this.kappa[i], this.kappa[j], f);
    out.grade = lerp(this.grade[i], this.grade[j], f);
    out.bank = lerp(this.bank[i], this.bank[j], f);
    return out;
  }

  /** World position of track coordinates (s, d): C(s) + n(s)·d, banked y. */
  toWorld<T extends { x: number; y: number; z: number }>(s: number, d: number, out: T): T {
    const p = this.sampleAt(s, tmpP);
    out.x = p.x - Math.cos(p.psi) * d;
    out.z = p.z + Math.sin(p.psi) * d;
    out.y = p.y - d * Math.sin(p.bank);
    return out;
  }

  /**
   * Project (x, z) onto the track near `hintS` (SPEC 2.5). Window search over sample segments, then
   * Newton refinement so that toWorld(out.s, out.d) reproduces (x, z) exactly.
   */
  project(x: number, z: number, hintS: number, out: TrackFrame): TrackFrame {
    const ds = this.ds;
    let k0 = Math.floor((hintS - this.cfg.PROJECT_BACK) / ds);
    let k1 = Math.ceil((hintS + this.cfg.PROJECT_FWD) / ds);
    if (!this.closed) {
      k0 = Math.max(0, k0);
      k1 = Math.min(this.n - 1, k1);
    }
    let best = Infinity;
    let bestS = hintS;
    for (let k = k0; k <= k1; k++) {
      const a = this.nb(k);
      const b = this.closed ? (a + 1 === this.n ? 0 : a + 1) : a + 1;
      const ax = this.x[a];
      const az = this.z[a];
      const ex = this.x[b] - ax;
      const ez = this.z[b] - az;
      const len2 = ex * ex + ez * ez;
      let f = len2 > 0 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0;
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      const dx = x - (ax + ex * f);
      const dz = z - (az + ez * f);
      const d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2;
        bestS = (k + f) * ds;
      }
    }

    // Newton on g(s) = (P − C(s))·t(s); dg/ds ≈ −(1 + κ·d)
    let s = this.wrapS(bestS);
    for (let it = 0; it < 8; it++) {
      const p = this.sampleAt(s, tmpP);
      const sn = Math.sin(p.psi);
      const cs = Math.cos(p.psi);
      const dx = x - p.x;
      const dz = z - p.z;
      const g = dx * sn + dz * cs;
      const d = -dx * cs + dz * sn;
      let step = g / Math.max(0.2, 1 + p.kappa * d);
      step = clamp(step, -2 * ds, 2 * ds);
      const next = this.wrapS(s + step);
      const moved = this.closed ? this.deltaS(next, s) : next - s;
      s = next;
      if (Math.abs(moved) < 1e-10) break;
    }
    this.sampleAt(s, out);
    out.s = s;
    out.d = -(x - out.x) * Math.cos(out.psi) + (z - out.z) * Math.sin(out.psi);
    return out;
  }

  /** Lateral centre of a lane (0 = leftmost; −1 / lanes = merge lanes). */
  laneCenter(lane: number): number {
    return (lane - (this.lanes - 1) / 2) * this.cfg.LANE_WIDTH;
  }

  /** Width factor 0..1 of the extra lane on `side` at s (SPEC 2.6). */
  extraLaneFactor(side: 'left' | 'right', s: number): number {
    let e = 0;
    const ws = this.wrapS(s);
    for (const x of this.extraLanes) {
      if (x.side !== side) continue;
      let v = 0;
      if (ws >= x.sStart && ws < x.sTaper) v = 1;
      else if (ws >= x.sTaper && ws < x.sEnd) v = (x.sEnd - ws) / (x.sEnd - x.sTaper);
      if (v > e) e = v;
    }
    return e;
  }

  wallRight(s: number): number {
    return this.halfWidth + this.cfg.LANE_WIDTH * this.extraLaneFactor('right', s);
  }

  wallLeft(s: number): number {
    return -(this.halfWidth + this.cfg.LANE_WIDTH * this.extraLaneFactor('left', s));
  }

  /** Hazard section covering s on `side` (−1 left / +1 right), or null (SPEC 11.3). */
  hazardAt(s: number, side: -1 | 1): HazardSection | null {
    const hz = this.hazards;
    if (hz.length === 0) return null;
    const ws = this.wrapS(s);
    const name = side < 0 ? 'left' : 'right';
    for (let i = 0; i < hz.length; i++) {
      const h = hz[i];
      if (h.side === name && ws >= h.sStart && ws <= h.sEnd) return h;
    }
    return null;
  }

  /** False inside a hazard section on that side: no guard rail there (SPEC 2.9 v1.1 / 11.3). */
  hasWall(s: number, side: -1 | 1): boolean {
    return this.hazardAt(s, side) === null;
  }
}
