// Sending side of the state frames (SPEC 16.6): after each fixed step of a room race, decide whether this
// step sends (every MP_SEND_EVERY steps of game time, plus once on the step the outcome changes) and
// fill the reused frame from the RaceSim. After the own end the frames go on for MP_SEND_AFTER_END, then
// stop (the last one stays in the database). Used by the player and the mock bots. Pure TS.
import { MP } from '../../config/mp';
import { FIXED_DT } from '../../config/tuning';
import { modeHasDamage } from '../../gameplay/GameMode';
import type { RaceSim } from '../../gameplay/RaceSim';
import { createFrame, createFrameState, encodeFrame, type FrameState, type MpFrame, type MpOutcome } from './StateCodec';

/** The MP outcome of a sim (+ the session's own retire). */
export function simOutcome(sim: RaceSim, retired = false): MpOutcome {
  if (retired) return 'retired';
  const o = sim.run.outcome;
  if (o === 'running' && sim.timing.finished) return 'goal';
  return o;
}

/** Fill a FrameState from the sim (game units). `t`: race time of the frame (s since GO). */
export function captureFrame(sim: RaceSim, brake: boolean, outcome: MpOutcome, t: number, out: FrameState): FrameState {
  const c = sim.car;
  const tr = sim.tracker;
  const psi = tr.frame.psi;
  const air = sim.air;
  out.t = t;
  out.sU = tr.sU;
  out.d = tr.d;
  // flight height over the visual road (ramp + lowered deck), 0 on the ground (SPEC 16.6)
  out.h = air.airborne ? air.h - sim.jumps.surface(tr.s) : 0;
  out.yaw = c.heading;
  out.vs = (tr.sU - sim.sUPrev) / FIXED_DT;
  // +d (right) = (−cos ψ, sin ψ)
  out.vd = -c.vx * Math.cos(psi) + c.vz * Math.sin(psi);
  out.vy = air.airborne ? air.vy : 0;
  out.drifting = c.drifting;
  out.driftDir = c.driftDir < 0 ? -1 : 1;
  out.brake = brake;
  out.mtLevel = sim.miniTurbo.level;
  out.boost = sim.boost.active;
  out.airborne = air.airborne;
  out.wrongWay = sim.run.wrongWay;
  out.outcome = outcome;
  out.hp = modeHasDamage(sim.mode) ? sim.damage.hp : null;
  return out;
}

export class FrameSender {
  readonly state = createFrameState();
  readonly wire: MpFrame = createFrame();
  private seq = 0;
  private lastOutcome: MpOutcome = 'running';
  /** Race time of the own end (null while running). */
  private endT: number | null = null;
  stopped = false;
  /** Frames handed out (debug: send rate). */
  sent = 0;

  constructor(private readonly every: number = MP.MP_SEND_EVERY, private readonly afterEnd: number = MP.MP_SEND_AFTER_END) {}

  reset(): void {
    this.seq = 0;
    this.lastOutcome = 'running';
    this.endT = null;
    this.stopped = false;
    this.sent = 0;
  }

  /**
   * After a fixed step: the frame to send now, or null. `raceT` is the shared race clock (s): it stamps the
   * frames after the own end, when the sim's own time may run slow (slow-mo) or stop.
   */
  step(sim: RaceSim, brake: boolean, outcome: MpOutcome, raceT: number): MpFrame | null {
    if (this.stopped) return null;
    const changed = outcome !== this.lastOutcome;
    this.lastOutcome = outcome;
    const running = outcome === 'running';
    if (!running && this.endT === null) this.endT = raceT;
    const stepIndex = Math.round(sim.tw / FIXED_DT);
    let send = changed || stepIndex % this.every === 0;
    if (!running && this.endT !== null && raceT - this.endT >= this.afterEnd) {
      this.stopped = true;
      send = true; // the last one
    }
    if (!send) return null;
    // the step's own time while racing and on the end step; the shared clock afterwards
    const t = running || changed ? sim.tw : Math.max(raceT, sim.tw);
    captureFrame(sim, brake, outcome, t, this.state);
    this.state.seq = ++this.seq;
    this.sent++;
    return encodeFrame(this.state, this.wire);
  }
}
