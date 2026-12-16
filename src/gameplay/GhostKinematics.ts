// Position playback (docs/SPEC_REPLAY_AND_PHOTO.md 2.5): a ghost (positions only, HDAG 30 Hz / HDAZ 15 Hz)
// turned into CarState-like values — Catmull-Rom (Hermite) position and heading, velocity / yaw rate from
// their derivatives, slip from the velocity vs the heading, steer from the bicycle model (grip) or the
// counter-steer (drift), the boost envelope and the brake from the flags. Pure TS.
import { BOOST } from '../config/boost';
import { REPLAY } from '../config/replay';
import { TUNING, type Tuning } from '../config/tuning';
import { steerMaxRad, type CarState, type DriveInput } from '../physics/CarPhysics';
import { clamp, wrapPi } from '../physics/math2d';
import { GHOST_FLAG, ghostMtLevel, type GhostPlayer } from './Ghost';
import type { RaceSim } from './RaceSim';

export interface KinSample {
  x: number;
  /** Draw height (track + jump lift, as recorded). */
  y: number;
  z: number;
  heading: number;
  sU: number;
  vx: number;
  vz: number;
  /** Vertical speed of the draw height (m/s). */
  vy: number;
  yawRate: number;
  /** CarState.slip convention (right drift → < 0). */
  slip: number;
  steer: number;
  drifting: boolean;
  driftDir: -1 | 0 | 1;
  brake: boolean;
  boostEnv: number;
  boost: boolean;
  mtLevel: number;
  airborne: boolean;
  flags: number;
}

export function createKinSample(): KinSample {
  return { x: 0, y: 0, z: 0, heading: 0, sU: 0, vx: 0, vz: 0, vy: 0, yawRate: 0, slip: 0, steer: 0, drifting: false, driftDir: 0, brake: false, boostEnv: 0, boost: false, mtLevel: 0, airborne: false, flags: 0 };
}

/** Catmull-Rom value and first derivative (per unit f) of p0..p3 at f. */
function cr(p0: number, p1: number, p2: number, p3: number, f: number, out: { v: number; d: number }): void {
  const a = 2 * p0 - 5 * p1 + 4 * p2 - p3;
  const b = -p0 + 3 * p1 - 3 * p2 + p3;
  out.v = 0.5 * (2 * p1 + (-p0 + p2) * f + a * f * f + b * f * f * f);
  out.d = 0.5 * (-p0 + p2 + 2 * a * f + 3 * b * f * f);
}

const r = { v: 0, d: 0 };

export type KinConfig = typeof REPLAY.KINEMATICS;

export class GhostKinematics {
  private steerLp = 0;
  private env = 0;
  private lastT: number | null = null;

  constructor(
    readonly player: GhostPlayer,
    private readonly cfg: KinConfig = REPLAY.KINEMATICS,
    private readonly tuning: Tuning = TUNING,
  ) {}

  get duration(): number {
    return this.player.duration;
  }

  /** Forget the filters (after a seek). */
  reset(): void {
    this.steerLp = 0;
    this.env = 0;
    this.lastT = null;
  }

  /**
   * The estimated state at game time t. The steer / boost filters advance by |t − last t| (a jump larger
   * than 0.25 s resets them to the raw value).
   */
  sample(t: number, out: KinSample = createKinSample()): KinSample {
    const g = this.player;
    const rate = g.sampleRate;
    const last = g.count - 1;
    const u = clamp(t * rate, 0, last);
    const i = Math.min(last - 1, Math.floor(u));
    const f = u - i;
    const i0 = Math.max(0, i - 1);
    const i2 = i + 1;
    const i3 = Math.min(last, i + 2);
    cr(g.x[i0], g.x[i], g.x[i2], g.x[i3], f, r);
    out.x = r.v;
    out.vx = r.d * rate;
    cr(g.z[i0], g.z[i], g.z[i2], g.z[i3], f, r);
    out.z = r.v;
    out.vz = r.d * rate;
    cr(g.y[i0], g.y[i], g.y[i2], g.y[i3], f, r);
    out.y = r.v;
    out.vy = r.d * rate;
    // heading unwrapped around sample i
    const h1 = g.heading[i];
    const h0 = h1 + wrapPi(g.heading[i0] - h1);
    const h2 = h1 + wrapPi(g.heading[i2] - h1);
    const h3 = h2 + wrapPi(g.heading[i3] - g.heading[i2]);
    cr(h0, h1, h2, h3, f, r);
    out.heading = wrapPi(r.v);
    out.yawRate = r.d * rate;
    out.sU = g.sU[i] + (g.sU[i2] - g.sU[i]) * f;
    // the end of the recording: standing still there
    if (t * rate >= last) {
      out.vx = out.vz = out.vy = out.yawRate = 0;
    }
    const flags = g.flags[f < 0.5 ? i : i2];
    out.flags = flags;
    out.drifting = (flags & GHOST_FLAG.DRIFT) !== 0;
    out.brake = (flags & GHOST_FLAG.BRAKE) !== 0;
    out.boost = (flags & GHOST_FLAG.BOOST) !== 0;
    out.airborne = (flags & GHOST_FLAG.AIR) !== 0;
    out.mtLevel = ghostMtLevel(flags);

    const fx = Math.sin(out.heading);
    const fz = Math.cos(out.heading);
    const vF = out.vx * fx + out.vz * fz;
    const vL = -out.vx * fz + out.vz * fx;
    const v = Math.hypot(out.vx, out.vz);
    const vMin = this.cfg.SLIP_MIN_V;
    out.slip = v < vMin ? 0 : Math.atan2(vL, Math.max(Math.abs(vF), vMin));
    out.driftDir = out.drifting ? (out.slip < 0 ? 1 : -1) : 0;

    // steer: grip = bicycle model (yaw rate + left turn → steer < 0), drift = counter-steer against the slide
    let raw: number;
    if (out.drifting) raw = clamp(this.cfg.COUNTER_K * out.slip, -1, 1);
    else {
      const sMin = this.cfg.STEER_MIN_V;
      raw = v < sMin ? 0 : clamp(-Math.atan((out.yawRate * this.tuning.WHEELBASE) / Math.max(v, sMin)) / steerMaxRad(vF, this.tuning), -1, 1);
    }
    const dt = this.lastT === null ? Infinity : Math.abs(t - this.lastT);
    this.lastT = t;
    if (dt > this.cfg.JUMP_RESET) {
      this.steerLp = raw;
      this.env = out.boost ? 1 : 0;
    } else {
      this.steerLp += (raw - this.steerLp) * (1 - Math.exp(-dt / this.cfg.STEER_TAU));
      this.env = out.boost ? 1 : Math.max(0, this.env - dt / this.cfg.BOOST_FADE);
    }
    out.steer = this.steerLp;
    out.boostEnv = this.env;
    return out;
  }
}

/**
 * Write a pose-mode sample into a RaceSim that is never stepped (the replay's view sim), so the existing
 * render / FX / camera / sound / HUD paths read it like a live run. `drive`: brake lamps / throttle sound.
 */
export function applyKinematics(sim: RaceSim, k: KinSample, t: number, drive: DriveInput, timeLimit: number, jump = false): void {
  const c: CarState = sim.car;
  c.x = k.x;
  c.z = k.z;
  c.heading = k.heading;
  c.vx = k.vx;
  c.vz = k.vz;
  c.yawRate = k.yawRate;
  c.slip = k.slip;
  c.steer = k.steer;
  c.drifting = k.drifting;
  c.driftDir = k.driftDir;
  c.reverseEngaged = false;
  const tr = sim.tracker;
  const track = sim.track;
  if (jump) tr.reset(track.closed ? track.wrapS(k.sU) : clamp(k.sU, 0, track.length), tr.d);
  tr.update(k.x, k.z);
  tr.sU = k.sU;
  sim.miniTurbo.level = k.mtLevel as 0 | 1 | 2 | 3;
  sim.boost.remaining = k.boostEnv * BOOST.BOOST_FADE;
  sim.air.airborne = k.airborne;
  sim.air.vy = k.vy;
  sim.t = sim.tPrev = sim.tw = sim.twPrev = t;
  sim.run.elapsed = Math.min(t, timeLimit);
  drive.brake = k.brake ? 1 : 0;
  drive.throttle = k.boost || (!k.brake && Math.hypot(k.vx, k.vz) > REPLAY.KINEMATICS.THROTTLE_MIN_V) ? 1 : 0;
  drive.steer = k.steer;
  drive.drift = k.drifting;
}
