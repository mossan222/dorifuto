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

/** Lateral lane of a scheduled car at time t: from-lane, to-lane, or both while changing. */
function occupies(c: TrafficCarDef, lane: number, t: number): boolean {
  const ch = c.change;
  if (!ch || t < ch.t) return c.lane === lane;
  if (t < ch.t + ch.dur) return c.lane === lane || ch.toLane === lane;
  return ch.toLane === lane;
}

interface ScheduleCtx {
  track: Track;
  closed: boolean;
  cfg: TrafficConfig;
}

/** Nominal (bump-free) s at time t (closed: wrapped). */
function sAt(x: ScheduleCtx, c: TrafficCarDef, t: number): number {
  const s = c.s0 + c.v * t;
  return x.closed ? x.track.wrapS(s) : s;
}

/** Open courses: cars leave before the end barrier. */
function activeAt(x: ScheduleCtx, s: number): boolean {
  return x.closed || (s >= 0 && s <= x.track.length - x.cfg.OPEN_END_CLEAR);
}

function dist(x: ScheduleCtx, a: number, b: number): number {
  return Math.abs(x.closed ? x.track.deltaS(a, b) : a - b);
}

/**
 * Deterministic traffic schedule for a course (same seed + course → same cars). Generated cars
 * get ids in s0 order (so "drop the max id" spreads over the lanes), hand-placed cars follow
 * (their own ids are replaced). The result is
 * validated (SPEC 4.2): conflicting lane changes are cancelled, cars that block every lane or
 * enter the start zone early are removed.
 */
export function generateTraffic(course: CourseDef, track: Track, cfg: TrafficConfig = TRAFFIC): TrafficCarDef[] {
  const def = course.traffic;
  const rnd = mulberry32(def.seed);
  const closed = course.type === 'lap';
  const goal = closed ? track.length : (course.goalS ?? track.length);
  const cars: TrafficCarDef[] = [];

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
          if (t >= 0 && (left || right)) car.change = { t, toLane, dur: cfg.LANE_CHANGE_DUR };
        }
        cars.push(car);
      }
      s += gap();
    }
  }
  cars.sort((a, b) => a.s0 - b.s0 || a.lane - b.lane);
  let id = 0;
  for (const c of cars) c.id = id++;
  for (const h of def.handPlaced ?? []) {
    cars.push({ ...h, id: id++, change: h.change ? { ...h.change } : undefined });
  }

  validateSchedule(cars, course, { track, closed, cfg });
  return cars;
}

/** In-place validation (SPEC 4.2 rules 1–3), evaluated on t ∈ [0, timeLimit] every VALIDATE_DT. */
function validateSchedule(cars: TrafficCarDef[], course: CourseDef, x: ScheduleCtx): void {
  const cfg = x.cfg;
  const steps = Math.floor(course.timeLimit / cfg.VALIDATE_DT + 1e-9);
  const lanes = x.track.lanes;

  // 1. lane changes that bring two cars of one lane closer than MIN_GAP are cancelled. A cancel
  //    keeps that car in its own lane longer, so repeat until no change is cancelled.
  for (let again = true; again; ) {
    again = false;
    for (const c of cars) {
      const ch = c.change;
      if (!ch) continue;
      let bad = false;
      for (let k = Math.max(0, Math.floor(ch.t / cfg.VALIDATE_DT)); k <= steps && !bad; k++) {
        const t = k * cfg.VALIDATE_DT;
        if (t < ch.t) continue;
        const sc = sAt(x, c, t);
        if (!activeAt(x, sc)) continue;
        for (const o of cars) {
          if (o === c || !occupies(o, ch.toLane, t)) continue;
          const so = sAt(x, o, t);
          if (activeAt(x, so) && dist(x, sc, so) < cfg.MIN_GAP) {
            bad = true;
            break;
          }
        }
      }
      if (bad) {
        c.change = undefined;
        again = true;
      }
    }
  }

  // 2. no moment where every base lane is occupied within ±WALL_WINDOW of a car (drop the max id)
  const near: TrafficCarDef[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = k * cfg.VALIDATE_DT;
    for (let again = true; again; ) {
      again = false;
      for (const c of cars) {
        const sc = sAt(x, c, t);
        if (!activeAt(x, sc)) continue;
        near.length = 0;
        for (const o of cars) {
          const so = sAt(x, o, t);
          if (activeAt(x, so) && dist(x, sc, so) <= cfg.WALL_WINDOW) near.push(o);
        }
        let all = true;
        for (let l = 0; l < lanes && all; l++) all = near.some((o) => occupies(o, l, t));
        if (all) {
          let worst = near[0];
          for (const o of near) if (o.id > worst.id) worst = o;
          cars.splice(cars.indexOf(worst), 1);
          again = true;
          break;
        }
      }
    }
  }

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

export class TrafficSim {
  readonly cars: TrafficCarState[];

  constructor(
    readonly defs: readonly TrafficCarDef[],
    readonly track: Track,
    private tuning: Tuning = TUNING,
    private cfg: TrafficConfig = TRAFFIC,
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
    let s = def.s0 + def.v * t + c.sb;
    if (tr.closed) s = tr.wrapS(s);
    const from = tr.laneCenter(def.lane);
    let dl = from;
    let ddl = 0;
    let signal: -1 | 0 | 1 = 0;
    let lane = def.lane;
    const ch = def.change;
    if (ch) {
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
    out.active = tr.closed || (s >= 0 && s <= tr.length - this.cfg.OPEN_END_CLEAR);
    out.s = s;
    out.d = d;
    // moving right (d increasing) turns the nose right, i.e. heading decreases (SPEC 0.3)
    out.heading = p.psi - Math.atan2(ddl, def.v);
    out.x = p.x - cs * d;
    out.z = p.z + sn * d;
    out.signal = signal;
    if (out === c) {
      c.lane = lane;
      c.vLong = def.v + c.vbS;
      c.vLat = ddl + c.vbD;
      c.vx = sn * c.vLong - cs * c.vLat;
      c.vz = cs * c.vLong + sn * c.vLat;
    }
    return out;
  }
}
