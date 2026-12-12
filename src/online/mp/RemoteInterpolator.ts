// Receive buffer and interpolation of one remote car (SPEC 16.7). Pure TS.
//   - keeps the newest MP_BUFFER frames in t order; a frame with an old sequence number is dropped
//   - draws at tr = render time − MP_INTERP_DELAY: between two frames s / d / h are cubic Hermite with
//     the sent velocities as tangents (exact for constant speed), yaw the shortest-angle lerp, flags
//     from the earlier frame
//   - past the newest frame: extrapolated (second order from the last two frames) up to MP_EXTRAP_MAX
//     (running cars only), then stopped and flagged `waiting` (⏳)
//   - a frame further than MP_SNAP_DIST from where the car would be drops the older frames (snap); a
//     smaller jump (a late frame after extrapolating) is absorbed over MP_SMOOTH instead of popping
//   - nothing received for MP_STALE_HIDE → hidden
// Times are the race clock (s since GO): frames carry it, and the receiver's own render time uses the
// same base (everyone shares startAt), so they compare directly.
import { JUMP } from '../../config/jump';
import { MP } from '../../config/mp';
import { copyFrameState, createFrameState, type FrameState, type MpOutcome } from './StateCodec';

export interface RemotePose {
  visible: boolean;
  sU: number;
  d: number;
  h: number;
  yaw: number;
  drifting: boolean;
  driftDir: -1 | 1;
  brake: boolean;
  mtLevel: number;
  boost: boolean;
  airborne: boolean;
  outcome: MpOutcome;
  hp: number | null;
  /** Past the newest frame (extrapolated). */
  extrapolating: boolean;
  /** Extrapolation ran out: the car stands still waiting for data (⏳). */
  waiting: boolean;
  /** s of the newest frame. */
  newestT: number;
  /** s since the newest frame arrived (receiver clock). */
  sinceRecv: number;
}

export function createRemotePose(): RemotePose {
  return {
    visible: false,
    sU: 0,
    d: 0,
    h: 0,
    yaw: 0,
    drifting: false,
    driftDir: 1,
    brake: false,
    mtLevel: 0,
    boost: false,
    airborne: false,
    outcome: 'running',
    hp: null,
    extrapolating: false,
    waiting: false,
    newestT: 0,
    sinceRecv: 0,
  };
}

export interface InterpConfig {
  buffer: number;
  extrapMax: number;
  staleHide: number;
  snapDist: number;
  smooth: number;
  accelMax: number;
  gravity: number;
}

const DEFAULT_CFG: InterpConfig = {
  buffer: MP.MP_BUFFER,
  extrapMax: MP.MP_EXTRAP_MAX,
  staleHide: MP.MP_STALE_HIDE,
  snapDist: MP.MP_SNAP_DIST,
  smooth: MP.MP_SMOOTH,
  accelMax: MP.MP_EXTRAP_ACCEL_MAX,
  gravity: JUMP.JUMP_GRAVITY,
};

const TAU = Math.PI * 2;
const clampAbs = (v: number, m: number) => (v > m ? m : v < -m ? -m : v);

function lerpAngle(a: number, b: number, u: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return a + d * u;
}

/** Cubic Hermite of p0 → p1 over a span of `span` s with tangents m0 / m1 (per s), at u ∈ [0, 1]. */
export function hermite(p0: number, m0: number, p1: number, m1: number, span: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * span * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * span * m1;
}

export class RemoteInterpolator {
  /** t ascending, at most cfg.buffer. */
  readonly frames: FrameState[] = [];
  private lastSeq = -1;
  private lastRecv = Number.NEGATIVE_INFINITY;
  /** Frames dropped (old sequence) / snaps, for the debug view. */
  dropped = 0;
  snaps = 0;
  private readonly cfg: InterpConfig;
  private readonly tmp = createRemotePose();
  /** Visual correction still to absorb (drawn = raw + offset), and the last drawn time. */
  private offS = 0;
  private offD = 0;
  private offH = 0;
  private lastTr = Number.NaN;

  constructor(cfg: Partial<InterpConfig> = {}) {
    this.cfg = { ...DEFAULT_CFG, ...cfg };
  }

  get newest(): FrameState | null {
    return this.frames.length ? this.frames[this.frames.length - 1] : null;
  }

  /** Forget everything (a new round). */
  clear(): void {
    this.frames.length = 0;
    this.lastSeq = -1;
    this.lastRecv = Number.NEGATIVE_INFINITY;
    this.offS = this.offD = this.offH = 0;
    this.lastTr = Number.NaN;
  }

  /**
   * A received frame at receiver time `now` (s, race clock). Returns false when it was dropped
   * (sequence not newer than the last accepted one).
   */
  push(f: FrameState, now: number): boolean {
    if (f.seq <= this.lastSeq) {
      this.dropped++;
      return false;
    }
    this.lastSeq = f.seq;
    this.lastRecv = now;
    let snapped = false;
    if (this.frames.length) {
      // where the car would be drawn at the new frame's time, from what we had
      const p = this.sampleAt(f.t, this.tmp);
      if (Math.hypot(p.sU - f.sU, p.d - f.d) > this.cfg.snapDist) {
        this.frames.length = 0;
        this.offS = this.offD = this.offH = 0;
        this.snaps++;
        snapped = true;
      }
    }
    // the pose last drawn, before the new frame changes the curve
    const keep = !snapped && this.frames.length > 0 && Number.isFinite(this.lastTr);
    let s0 = 0;
    let d0 = 0;
    let h0 = 0;
    if (keep) {
      const p = this.sampleAt(this.lastTr, this.tmp);
      s0 = p.sU;
      d0 = p.d;
      h0 = p.h;
    }
    const copy = copyFrameState(f, createFrameState());
    let i = this.frames.length;
    while (i > 0 && this.frames[i - 1].t > copy.t) i--;
    if (i > 0 && this.frames[i - 1].t === copy.t) this.frames[i - 1] = copy;
    else this.frames.splice(i, 0, copy);
    while (this.frames.length > this.cfg.buffer) this.frames.shift();
    if (keep) {
      const p = this.sampleAt(this.lastTr, this.tmp);
      this.offS += s0 - p.sU;
      this.offD += d0 - p.d;
      this.offH += h0 - p.h;
    }
    return true;
  }

  /** Pose to draw at race time `tr`; `now` is the receiver's current race time (staleness). */
  sample(tr: number, now: number, out: RemotePose = createRemotePose()): RemotePose {
    this.sampleAt(tr, out);
    if (Number.isFinite(this.lastTr) && tr >= this.lastTr) {
      const k = this.cfg.smooth > 0 ? Math.exp(-(tr - this.lastTr) / this.cfg.smooth) : 0;
      this.offS *= k;
      this.offD *= k;
      this.offH *= k;
    }
    this.lastTr = tr;
    out.sU += this.offS;
    out.d += this.offD;
    out.h = Math.max(0, out.h + this.offH);
    out.sinceRecv = now - this.lastRecv;
    if (out.visible && out.sinceRecv > this.cfg.staleHide) out.visible = false;
    return out;
  }

  private sampleAt(tr: number, out: RemotePose): RemotePose {
    const fs = this.frames;
    const n = fs.length;
    out.extrapolating = false;
    out.waiting = false;
    if (n === 0) {
      out.visible = false;
      return out;
    }
    out.visible = true;
    const last = fs[n - 1];
    out.newestT = last.t;
    if (tr <= fs[0].t) {
      setFlags(out, fs[0]);
      out.sU = fs[0].sU;
      out.d = fs[0].d;
      out.h = fs[0].h;
      out.yaw = fs[0].yaw;
      return out;
    }
    if (tr >= last.t) {
      setFlags(out, last);
      out.yaw = last.yaw;
      if (last.outcome !== 'running') {
        // a finished car is not pushed forward: it stays where the last frame put it
        out.sU = last.sU;
        out.d = last.d;
        out.h = last.h;
        return out;
      }
      let dt = tr - last.t;
      out.extrapolating = dt > 0;
      if (dt > this.cfg.extrapMax) {
        dt = this.cfg.extrapMax;
        out.waiting = true;
      }
      // second order when two frames give the acceleration (capped)
      const prev = n > 1 ? fs[n - 2] : null;
      const span = prev ? last.t - prev.t : 0;
      const as = prev && span > 0 ? clampAbs((last.vs - prev.vs) / span, this.cfg.accelMax) : 0;
      const ad = prev && span > 0 ? clampAbs((last.vd - prev.vd) / span, this.cfg.accelMax) : 0;
      out.sU = last.sU + last.vs * dt + (as * dt * dt) / 2;
      out.d = last.d + last.vd * dt + (ad * dt * dt) / 2;
      out.h = last.airborne ? Math.max(0, last.h + last.vy * dt - (this.cfg.gravity * dt * dt) / 2) : last.h;
      return out;
    }
    let i = n - 2;
    while (i > 0 && fs[i].t > tr) i--;
    const a = fs[i];
    const b = fs[i + 1];
    const span = b.t - a.t;
    const u = span > 0 ? (tr - a.t) / span : 1;
    setFlags(out, a);
    out.sU = hermite(a.sU, a.vs, b.sU, b.vs, span, u);
    out.d = hermite(a.d, a.vd, b.d, b.vd, span, u);
    out.h = a.airborne || b.airborne ? hermite(a.h, a.vy, b.h, b.vy, span, u) : a.h + (b.h - a.h) * u;
    out.yaw = lerpAngle(a.yaw, b.yaw, u);
    return out;
  }
}

function setFlags(out: RemotePose, f: FrameState): void {
  out.drifting = f.drifting;
  out.driftDir = f.driftDir;
  out.brake = f.brake;
  out.mtLevel = f.mtLevel;
  out.boost = f.boost;
  out.airborne = f.airborne;
  out.outcome = f.outcome;
  out.hp = f.hp;
}
