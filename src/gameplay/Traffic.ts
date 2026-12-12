// Traffic (SPEC 4.2 / 4.3). Pure TS. generateTraffic builds a deterministic schedule from the
// course's lane streams; TrafficSim evaluates each car as a function of game time (kinematic,
// s(t) = s0 + v·t) plus a small "bump" offset integrated on contact.
import { TRAFFIC, TRAFFIC_TYPES, type TrafficConfig, type TrafficType } from '../config/traffic';
import { TUNING, type Tuning } from '../config/tuning';
import type { CourseDef, TrafficCarDef } from '../courses/CourseTypes';
import { lerp, mulberry32, smoothstep01 } from '../physics/math2d';
import { createTrackPoint, type Track } from '../physics/track/Track';

// ---------------------------------------------------------------------------------------------
// Schedule generation (SPEC 4.2)
// ---------------------------------------------------------------------------------------------

/** Lateral lane of a scheduled car at time t: from-lane, to-lane, or both while changing; a weaving
 * bosozoku always holds both lanes of its band (SPEC 11.4). */
export function occupies(c: TrafficCarDef, lane: number, t: number): boolean {
  if (c.weave) return lane === c.lane || lane === c.lane + 1;
  const ch = c.change;
  if (!ch || t < ch.t) return c.lane === lane;
  if (t < ch.t + ch.dur) return c.lane === lane || ch.toLane === lane;
  return ch.toLane === lane;
}

interface ScheduleCtx {
  track: Track;
  closed: boolean;
  cfg: TrafficConfig;
  startS: number;
  /** Stream speed per lane (target speed of a lane change). */
  laneSpeed: ReadonlyMap<number, number>;
  /** Ids from here on are hand-placed (their lane changes are never re-sided). */
  handPlacedFrom: number;
}

/** Scheduled speed at time t: v, blended (smoothstep) to change.toV during a lane change. */
export function scheduleV(c: TrafficCarDef, t: number): number {
  const ch = c.change;
  if (!ch || ch.toV === undefined) return c.v;
  const u = Math.min(Math.max((t - ch.t) / ch.dur, 0), 1);
  return c.v + (ch.toV - c.v) * smoothstep01(u);
}

/** Scheduled (bump-free, unwrapped) s at time t: the integral of scheduleV. */
export function scheduleS(c: TrafficCarDef, t: number): number {
  const ch = c.change;
  const s = c.s0 + c.v * t;
  if (!ch || ch.toV === undefined || t <= ch.t) return s;
  const dt = t - ch.t;
  const u = dt / ch.dur;
  // ∫ smoothstep = dur·(u³ − u⁴/2) during the change, then dt − dur/2
  const f = u < 1 ? ch.dur * (u * u * u - (u * u * u * u) / 2) : dt - ch.dur / 2;
  return s + (ch.toV - c.v) * f;
}

/** Nominal (bump-free) s at time t (closed: wrapped). */
function sAt(x: ScheduleCtx, c: TrafficCarDef, t: number): number {
  const s = scheduleS(c, t);
  return x.closed ? x.track.wrapS(s) : s;
}

/** Open courses: cars leave before the end barrier. */
function activeAt(x: ScheduleCtx, s: number): boolean {
  return x.closed || (s >= 0 && s <= x.track.length - x.cfg.OPEN_END_CLEAR);
}

/**
 * Pass zone (SPEC 4.2): could the player be near s at time t? The player runs between a slow
 * (PASS_V_MIN after PASS_T_LAG of launch) and a fast (PASS_V_MAX) pace from startS; the zone is that
 * span widened by PASS_BEHIND / PASS_AHEAD. Validation only cares about cars inside it.
 */
export function inPassZone(track: Track, cfg: TrafficConfig, startS: number, s: number, t: number): boolean {
  const lo = startS + cfg.PASS_V_MIN * Math.max(0, t - cfg.PASS_T_LAG) - cfg.PASS_BEHIND;
  const hi = startS + cfg.PASS_V_MAX * t + cfg.PASS_AHEAD;
  if (!track.closed) return s >= lo && s <= hi;
  if (hi - lo >= track.length) return true;
  return track.wrapS(s - lo) <= hi - lo;
}

function inZone(x: ScheduleCtx, s: number, t: number): boolean {
  return inPassZone(x.track, x.cfg, x.startS, s, t);
}

function dist(x: ScheduleCtx, a: number, b: number): number {
  return Math.abs(x.closed ? x.track.deltaS(a, b) : a - b);
}

/**
 * Deterministic traffic schedule for a course (same seed + course → same cars; seed defaults to
 * course.traffic.seed, normal play passes a random one per run). Generated cars
 * get ids in s0 order (so "drop the max id" spreads over the lanes), hand-placed cars follow
 * (their own ids are replaced). The result is
 * validated (SPEC 4.2): conflicting lane changes are cancelled, cars that block every lane or
 * enter the start zone early are removed.
 */
export function generateTraffic(
  course: CourseDef,
  track: Track,
  cfg: TrafficConfig = TRAFFIC,
  seed: number = course.traffic.seed,
): TrafficCarDef[] {
  const def = course.traffic;
  const rnd = mulberry32(seed);
  const closed = course.type === 'lap';
  const goal = closed ? track.length : (course.goalS ?? track.length);
  const cars: TrafficCarDef[] = [];
  const laneSpeed = new Map(def.streams.map((st) => [st.lane, st.speed]));

  for (const st of def.streams) {
    const k = 1 - st.speed / cfg.V_REF;
    if (k <= 0) continue; // never met by the reference player
    const sEndRef = goal * k + cfg.END_REF_EXTRA;
    const gap = () => Math.max(lerp(st.meet[0], st.meet[1], rnd()) * k, cfg.MIN_GAP);
    let s = course.startS + cfg.SAFE_AHEAD + rnd() * gap();
    while (s <= sEndRef) {
      // fixed number of draws per car keeps the sequence stable
      const rType = rnd();
      const rVan = rnd();
      const rChange = rnd();
      const rLead = rnd();
      const rSide = rnd();
      const s0 = closed ? track.wrapS(s) : s;
      const behind = closed ? track.deltaS(course.startS, s0) : -1;
      if (!(closed && behind > 0 && behind <= cfg.SAFE_BEHIND)) {
        const type: TrafficType = rType < st.truckRatio ? 'truck' : rVan < cfg.VAN_RATIO ? 'van' : 'sedan';
        const car: TrafficCarDef = { id: 0, type, lane: st.lane, s0, v: st.speed };
        if (rChange < def.laneChangeProb) {
          const tMeet = (s - course.startS) / (cfg.V_REF - st.speed);
          const t = tMeet - lerp(cfg.LANE_CHANGE_LEAD_MIN, cfg.LANE_CHANGE_LEAD_MAX, rLead);
          const left = st.lane - 1 >= 0;
          const right = st.lane + 1 < track.lanes;
          const toLane = left && right ? (rSide < 0.5 ? st.lane - 1 : st.lane + 1) : left ? st.lane - 1 : st.lane + 1;
          // the car settles into the target lane's flow (its speed), so it does not drift into its cars
          const toV = laneSpeed.get(toLane) ?? st.speed;
          if (t >= 0 && (left || right)) car.change = { t, toLane, dur: cfg.LANE_CHANGE_DUR, toV };
        }
        cars.push(car);
      }
      s += gap();
    }
  }
  cars.sort((a, b) => a.s0 - b.s0 || a.lane - b.lane);
  let id = 0;
  for (const c of cars) c.id = id++;
  const handPlacedFrom = id;
  for (const h of def.handPlaced ?? []) {
    cars.push({ ...h, id: id++, change: h.change ? { ...h.change } : undefined });
  }

  validateSchedule(cars, course, scheduleCtx(course, track, cfg, handPlacedFrom));
  return cars;
}

function scheduleCtx(course: CourseDef, track: Track, cfg: TrafficConfig, handPlacedFrom: number): ScheduleCtx {
  const laneSpeed = new Map(course.traffic.streams.map((st) => [st.lane, st.speed]));
  return { track, closed: course.type === 'lap', cfg, startS: course.startS, laneSpeed, handPlacedFrom };
}

/**
 * Rule 2 of the validation again (SPEC 11.4 整合 2), with the bosozoku in `cars` occupying both lanes of
 * their band: walls are broken by removing ordinary cars only. In place.
 */
export function revalidateWalls(cars: TrafficCarDef[], course: CourseDef, track: Track, cfg: TrafficConfig = TRAFFIC): void {
  validateSchedule(cars, course, scheduleCtx(course, track, cfg, Infinity), true);
}

/** Scheduled s at time t (closed: wrapped), and whether the car is on the deck then (open courses). */
export function scheduleSAt(track: Track, c: TrafficCarDef, t: number, cfg: TrafficConfig = TRAFFIC): { s: number; active: boolean } {
  const s0 = scheduleS(c, t);
  const s = track.closed ? track.wrapS(s0) : s0;
  return { s, active: track.closed || (s >= 0 && s <= track.length - cfg.OPEN_END_CLEAR) };
}

/**
 * In-place validation (SPEC 4.2 rules 1–3), evaluated on t ∈ [0, timeLimit] every VALIDATE_DT.
 * Rules 1–2 only count moments where the car is inside the pass zone (inPassZone): what happens
 * far ahead of / behind every plausible player position is never seen and must not thin the traffic.
 */
function validateSchedule(cars: TrafficCarDef[], course: CourseDef, x: ScheduleCtx, wallsOnly = false): void {
  const cfg = x.cfg;
  const steps = Math.floor(course.timeLimit / cfg.VALIDATE_DT + 1e-9);
  const lanes = x.track.lanes;

  // Position, activity / pass zone and lane mask per (car, step), precomputed (a row is redone
  // when rule 1 edits that car's lane change).
  const n = cars.length;
  const nk = steps + 1;
  const pos = new Float64Array(n * nk);
  const ok = new Uint8Array(n * nk); // bit0: active, bit1: inside the pass zone
  const mask = new Uint8Array(n * nk); // occupied lanes (both while changing)
  const fillRow = (i: number) => {
    for (let k = 0; k < nk; k++) {
      const t = k * cfg.VALIDATE_DT;
      const q = i * nk + k;
      const sc = sAt(x, cars[i], t);
      pos[q] = sc;
      ok[q] = activeAt(x, sc) ? (inZone(x, sc, t) ? 3 : 1) : 0;
      let m = 0;
      for (let l = 0; l < lanes; l++) if (occupies(cars[i], l, t)) m |= 1 << l;
      mask[q] = m;
    }
  };
  for (let i = 0; i < n; i++) fillRow(i);

  // 1. a lane change that brings two cars of one lane closer than MIN_GAP (while the changing car
  //    is in the pass zone) first tries the other side (generated cars with two neighbours), then
  //    is cancelled. A cancel keeps that car in its own lane longer, so repeat until nothing changes.
  const resided = new Uint8Array(n);
  for (let again = !wallsOnly; again; ) {
    again = false;
    for (let i = 0; i < n; i++) {
      const c = cars[i];
      const ch = c.change;
      if (!ch) continue;
      const bit = 1 << ch.toLane;
      let bad = false;
      for (let k = Math.max(0, Math.ceil(ch.t / cfg.VALIDATE_DT - 1e-9)); k < nk && !bad; k++) {
        const qi = i * nk + k;
        if (ok[qi] !== 3) continue;
        for (let j = 0; j < n; j++) {
          const qj = j * nk + k;
          if (j !== i && mask[qj] & bit && ok[qj] && dist(x, pos[qi], pos[qj]) < cfg.MIN_GAP) {
            bad = true;
            break;
          }
        }
      }
      if (!bad) continue;
      const other = 2 * c.lane - ch.toLane;
      if (!resided[i] && c.id < x.handPlacedFrom && other >= 0 && other < lanes) {
        resided[i] = 1;
        ch.toLane = other;
        ch.toV = x.laneSpeed.get(other) ?? c.v;
      } else {
        c.change = undefined;
      }
      fillRow(i);
      again = true;
    }
  }

  // 2. no moment where every base lane is occupied within ±WALL_WINDOW of a car in the pass zone.
  //    Greedy: count how often each car takes part in such a "wall", drop the most frequent (ties:
  //    non-truck first, then the max id), repeat until no wall is left.
  //    Every wall candidate (centre car + the cars within the window, with their lane masks) is
  //    listed once; it stays a wall while its centre and members covering every lane are alive.
  const full = (1 << lanes) - 1;
  const alive = new Uint8Array(n).fill(1);
  const hits = new Int32Array(n);
  const evCentre: number[] = [];
  const evStart: number[] = []; // member range of candidate e: [evStart[e], evStart[e + 1])
  const evCar: number[] = [];
  const evMask: number[] = [];
  for (let k = 0; k < nk; k++) {
    for (let i = 0; i < n; i++) {
      const qi = i * nk + k;
      if (ok[qi] !== 3) continue;
      const from = evCar.length;
      let m = 0;
      for (let j = 0; j < n; j++) {
        const qj = j * nk + k;
        if (ok[qj] && dist(x, pos[qi], pos[qj]) <= cfg.WALL_WINDOW) {
          evCar.push(j);
          evMask.push(mask[qj]);
          m |= mask[qj];
        }
      }
      if (m === full) {
        evCentre.push(i);
        evStart.push(from);
      } else {
        evCar.length = evMask.length = from;
      }
    }
  }
  evStart.push(evCar.length);
  for (;;) {
    hits.fill(0);
    let any = false;
    for (let e = 0; e < evCentre.length; e++) {
      if (!alive[evCentre[e]]) continue;
      let m = 0;
      for (let q = evStart[e]; q < evStart[e + 1]; q++) if (alive[evCar[q]]) m |= evMask[q];
      if (m !== full) continue;
      any = true;
      for (let q = evStart[e]; q < evStart[e + 1]; q++) if (alive[evCar[q]]) hits[evCar[q]]++;
    }
    if (!any) break;
    let w = -1;
    for (let i = 0; i < n; i++) {
      if (!hits[i] || cars[i].type === 'bosozoku') continue; // the bosozoku are never removed
      if (w < 0 || hits[i] > hits[w]) {
        w = i;
      } else if (hits[i] === hits[w]) {
        const it = cars[i].type === 'truck';
        const wt = cars[w].type === 'truck';
        if (it !== wt ? wt : cars[i].id > cars[w].id) w = i;
      }
    }
    if (w < 0) break; // only bosozoku left in the walls
    alive[w] = 0;
  }
  for (let i = n - 1; i >= 0; i--) if (!alive[i]) cars.splice(i, 1);
  if (wallsOnly) return;

  // 3. nothing within ±START_CLEAR_RANGE of the start during the first START_CLEAR_TIME seconds
  const startSteps = Math.floor(cfg.START_CLEAR_TIME / cfg.VALIDATE_DT + 1e-9);
  for (let i = cars.length - 1; i >= 0; i--) {
    for (let k = 0; k <= startSteps; k++) {
      const s = sAt(x, cars[i], k * cfg.VALIDATE_DT);
      if (activeAt(x, s) && dist(x, s, course.startS) < cfg.START_CLEAR_RANGE) {
        cars.splice(i, 1);
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Simulation (SPEC 4.3)
// ---------------------------------------------------------------------------------------------

/** Pose of a traffic car at some time (TrafficSim.poseAt, rendering). */
export interface TrafficPose {
  active: boolean;
  s: number; // closed: wrapped. open: unclamped
  d: number;
  heading: number;
  x: number;
  z: number;
  /** Blinker side while signalling (+1 right), 0 otherwise. */
  signal: -1 | 0 | 1;
}

export interface TrafficCarState extends TrafficPose {
  readonly index: number;
  readonly id: number;
  readonly type: TrafficType;
  readonly length: number;
  readonly width: number;
  readonly height: number;
  /** Scheduled speed (m/s). */
  readonly v: number;
  /** Lane the car is mostly in (switches half-way through a lane change). */
  lane: number;
  /** Track-frame velocity (along / right, bump included) and world velocity. */
  vLong: number;
  vLat: number;
  vx: number;
  vz: number;
  /** Bump: along / lateral offset (m) and their velocities (m/s). */
  sb: number;
  db: number;
  vbS: number;
  vbD: number;
  /** Contact ignore timer (s, SPEC 4.5). */
  ignore: number;
}

const tmpP = createTrackPoint();

/** v1.3 (SPEC 13.5): a stretch of course s the traffic leaves (gap jumps), [from, to] not wrapped. */
export type ClosedWindow = readonly [number, number];

export class TrafficSim {
  readonly cars: TrafficCarState[];

  constructor(
    readonly defs: readonly TrafficCarDef[],
    readonly track: Track,
    private tuning: Tuning = TUNING,
    private cfg: TrafficConfig = TRAFFIC,
    /** v1.3 (SPEC 13.5): cars inside these are inactive (schedules, bumps untouched → still deterministic). */
    readonly closed: readonly ClosedWindow[] = [],
  ) {
    this.cars = defs.map((d, index) => {
      const spec = TRAFFIC_TYPES[d.type];
      return {
        index,
        id: d.id,
        type: d.type,
        length: spec.length,
        width: spec.width,
        height: spec.height,
        v: d.v,
        lane: d.lane,
        active: false,
        s: 0,
        d: 0,
        heading: 0,
        x: 0,
        z: 0,
        signal: 0,
        vLong: 0,
        vLat: 0,
        vx: 0,
        vz: 0,
        sb: 0,
        db: 0,
        vbS: 0,
        vbD: 0,
        ignore: 0,
      };
    });
    this.reset();
  }

  get count(): number {
    return this.cars.length;
  }

  /** Back to t = 0: bumps, contact timers cleared (the schedule is kept). */
  reset(): void {
    for (const c of this.cars) {
      c.sb = c.db = c.vbS = c.vbD = c.ignore = 0;
      this.evaluate(c, 0, c);
    }
  }

  /** Integrate the bumps over dt and evaluate every car at game time t. */
  step(t: number, dt: number): void {
    const p = this.tuning;
    const kb = Math.exp(-dt / p.TRAFFIC_BUMP_TAU);
    const kr = Math.exp(-dt / p.TRAFFIC_RETURN_TAU);
    const maxLat = p.TRAFFIC_BUMP_MAX_LAT;
    for (const c of this.cars) {
      c.vbS *= kb;
      c.sb += c.vbS * dt;
      c.vbD *= kb;
      c.db += c.vbD * dt;
      if (Math.abs(c.db) > maxLat) {
        c.db = Math.sign(c.db) * maxLat;
        c.vbD = 0;
      }
      c.db *= kr;
      c.ignore = Math.max(0, c.ignore - dt);
      this.evaluate(c, t, c);
    }
  }

  /** Pose of car i at time t with its current bump (render interpolation at t_render). */
  poseAt(i: number, t: number, out: TrafficPose): TrafficPose {
    return this.evaluate(this.cars[i], t, out);
  }

  /** Add a bump velocity (track frame: along / right). */
  bump(index: number, dvLong: number, dvLat: number): void {
    const c = this.cars[index];
    c.vbS += dvLong;
    c.vbD += dvLat;
  }

  /** Car i takes part (contacts, near misses, autopilot, drawing) — false off the open course / in a closed window. */
  isActive(i: number): boolean {
    return this.cars[i].active;
  }

  /** s inside a closed window (SPEC 13.5; closed tracks: wrapped). */
  inClosed(s: number): boolean {
    const tr = this.track;
    for (const [a, b] of this.closed) {
      if (tr.closed ? tr.wrapS(s - a) <= b - a : s >= a && s <= b) return true;
    }
    return false;
  }

  /**
   * Visual scale of a car at s moving at v near a closed window (SPEC 13.5): 1 → 0 over the last
   * fadeTime seconds before the entry, 0 → 1 over the first after the exit, 0 inside, 1 elsewhere.
   */
  closureScale(s: number, v: number, fadeTime: number): number {
    if (this.closed.length === 0) return 1;
    const tr = this.track;
    const reach = Math.max(1, Math.abs(v)) * fadeTime;
    let k = 1;
    for (const [a, b] of this.closed) {
      const before = tr.closed ? tr.deltaS(a, s) : a - s; // > 0: the window is still ahead
      const after = tr.closed ? tr.deltaS(s, b) : s - b; // > 0: past its exit
      if (before <= 0 && after <= 0) return 0;
      if (before > 0 && before < reach) k = Math.min(k, before / reach);
      if (after > 0 && after < reach) k = Math.min(k, after / reach);
    }
    return k;
  }

  /** Signed distance along the track from progress sU to car c (closed: folded). */
  deltaS(c: TrafficPose, sU: number): number {
    const tr = this.track;
    return tr.closed ? tr.deltaS(c.s, tr.wrapS(sU)) : c.s - sU;
  }

  /** Active cars with |Δs| < range from sU, written to out (cleared). Returns the count. */
  nearby(sU: number, range: number, out: TrafficCarState[]): number {
    out.length = 0;
    for (const c of this.cars) {
      if (c.active && Math.abs(this.deltaS(c, sU)) < range) out.push(c);
    }
    return out.length;
  }

  private evaluate(c: TrafficCarState, t: number, out: TrafficPose): TrafficPose {
    const def = this.defs[c.index];
    const tr = this.track;
    let s = scheduleS(def, t) + c.sb;
    const v = scheduleV(def, t);
    if (tr.closed) s = tr.wrapS(s);
    const from = tr.laneCenter(def.lane);
    let dl = from;
    let ddl = 0;
    let signal: -1 | 0 | 1 = 0;
    let lane = def.lane;
    const ch = def.change;
    const wv = def.weave;
    if (wv) {
      // bosozoku (SPEC 11.4): weave around the middle of the band
      const mid = (from + tr.laneCenter(def.lane + 1)) / 2;
      const w = 2 * Math.PI * wv.freq;
      const a = w * t + wv.phase;
      dl = mid + wv.amp * Math.sin(a);
      ddl = wv.amp * w * Math.cos(a);
      lane = dl > mid ? def.lane + 1 : def.lane;
    } else if (ch) {
      const u = (t - ch.t) / ch.dur;
      const to = tr.laneCenter(ch.toLane);
      if (u > 0) {
        dl = lerp(from, to, smoothstep01(u));
        if (u < 1) ddl = ((to - from) * 6 * u * (1 - u)) / ch.dur;
      }
      if (u >= 0.5) lane = ch.toLane;
      if (t >= ch.t - this.cfg.BLINK_LEAD && u < 1) signal = ch.toLane > def.lane ? 1 : -1;
    }
    const d = dl + c.db;
    const p = tr.sampleAt(s, tmpP);
    const sn = Math.sin(p.psi);
    const cs = Math.cos(p.psi);
    out.active = (tr.closed || (s >= 0 && s <= tr.length - this.cfg.OPEN_END_CLEAR)) && (this.closed.length === 0 || !this.inClosed(s));
    out.s = s;
    out.d = d;
    // moving right (d increasing) turns the nose right, i.e. heading decreases (SPEC 0.3)
    out.heading = p.psi - Math.atan2(ddl, v);
    out.x = p.x - cs * d;
    out.z = p.z + sn * d;
    out.signal = signal;
    if (out === c) {
      c.lane = lane;
      c.vLong = v + c.vbS;
      c.vLat = ddl + c.vbD;
      c.vx = sn * c.vLong - cs * c.vLat;
      c.vz = cs * c.vLong + sn * c.vLat;
    }
    return out;
  }
}
