// Replay session (docs/SPEC_REPLAY_AND_PHOTO.md 2.3 / 2.4): the playback clock, speed, pause, seeking and the
// two ways to play a run. Pure TS.
//   live: the input tape re-simulated on a real RaceSim (its own instance) — traffic, contacts, sparks,
//         damage and crashes all come back by themselves. Every recorded position of the same run is checked
//         on the way (DIVERGE_TOL); a mismatch (tuning changed, another version) switches to pose mode.
//   pose: positions only (old PBs, the online #1, the fallback) through GhostKinematics on a traffic-free
//         RaceSim that is never stepped.
// Seeking: while dragging, the position record previews at once; on release the live sim catches up in
// FF_BUDGET_MS slices (backwards: from the grid), silently (no events).
import { AP_CRUISE_FINISH } from '../config/autopilot';
import { GHOST } from '../config/ghost';
import { REPLAY } from '../config/replay';
import type { SkinId } from '../config/skins';
import { FIXED_DT } from '../config/tuning';
import type { CourseDef } from '../courses/CourseTypes';
import type { DriveInput } from '../physics/CarPhysics';
import { clamp } from '../physics/math2d';
import { autopilot, type AutopilotTrafficCar } from './Autopilot';
import { copyDriveRamp, createDriveRamp, rampDrive, type DriveRamp } from './DriveIntent';
import type { GameMode } from './GameMode';
import type { GhostPlayer } from './Ghost';
import { createKinSample, GhostKinematics, type KinSample } from './GhostKinematics';
import { RaceSim } from './RaceSim';
import type { ReplayTape, TapeOutcome } from './ReplayTape';

/** v1.9 'rank': a ranking row's run (docs/SPEC_RANKING_REPLAYS.md). */
export type ReplayOrigin = 'last' | 'pb' | 'top' | 'rank';
export type ReplayPlayMode = 'live' | 'pose';

export interface ReplaySource {
  origin: ReplayOrigin;
  course: CourseDef;
  mode: GameMode;
  /** Input tape (null: positions only). */
  tape: ReplayTape | null;
  /** Position record of the same run (preview, fallback, pose mode). */
  record: GhostPlayer | null;
  /** Shown time of the run (ms; null = none, e.g. a crash). */
  timeMs: number | null;
  outcome: TapeOutcome;
  /** The online #1's name (origin 'top') / the ranking row's player (origin 'rank'). */
  name?: string;
  /** v1.9: the ranking row's rank (origin 'rank'). */
  rank?: number;
  /** v1.9: the skin the car is drawn with (origin 'top' / 'rank'; absent: default). */
  skin?: SkinId;
}

/** Origins that show another player's car (their skin, not the equipped one). */
export const isOnlineOrigin = (o: ReplayOrigin): boolean => o === 'top' || o === 'rank';

export interface ReplaySessionOptions {
  /** ms clock for the catch-up budget (performance.now). */
  now?: () => number;
  config?: typeof REPLAY;
}

const IDLE: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };

export class ReplaySession {
  /** Re-simulation (live); also exists in pose-only sessions (never stepped there). */
  readonly sim: RaceSim;
  /** Traffic-free sim the pose mode writes into (rendering only). */
  readonly poseSim: RaceSim;
  readonly kin: GhostKinematics | null;
  readonly tapeSteps: number;
  readonly totalSteps: number;
  /** Length of the timeline (s). */
  readonly duration: number;
  mode: ReplayPlayMode;
  /** The live re-simulation drifted from the record and pose mode took over. */
  fellBack = false;
  /** Live steps done (timed + tail). */
  step = 0;
  /** Pose clock (s). */
  poseT = 0;
  paused = false;
  speedIndex: number;
  /** Drag preview time (s), null when not dragging. */
  preview: number | null = null;
  /** Catch-up target step after a seek (null when caught up). */
  target: number | null = null;
  /** Divergence detected at this step (debug), null = none. */
  divergedAt: number | null = null;
  private jumped = true;
  private readonly ramp: DriveRamp = createDriveRamp();
  private readonly autoIn: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  private readonly botCars: AutopilotTrafficCar[] = [];
  private readonly now: () => number;
  private readonly cfg: typeof REPLAY;

  constructor(
    readonly src: ReplaySource,
    opts: ReplaySessionOptions = {},
  ) {
    this.cfg = opts.config ?? REPLAY;
    this.now = opts.now ?? (() => performance.now());
    this.speedIndex = this.cfg.SPEED_DEFAULT;
    const tape = src.tape;
    this.kin = src.record ? new GhostKinematics(src.record) : null;
    if (tape) {
      this.sim = new RaceSim(src.course, undefined, {
        traffic: tape.flags.traffic,
        trafficSeed: tape.trafficSeed,
        bosozoku: tape.bosoMode,
        bosozokuPattern: tape.bosoPattern ?? undefined,
      });
      this.sim.mode = tape.mode;
      this.sim.trafficFrozen = tape.flags.trafficFrozen;
      this.sim.contactsOff = tape.flags.contactsOff;
      this.sim.damage.disabled = tape.flags.noDamage;
      this.sim.courseOut.disabled = tape.flags.noCourseOut;
      this.tapeSteps = tape.steps;
      const tail = tape.outcome === 'goal' || tape.outcome === 'dnf' ? this.cfg.FINISH_TAIL : this.cfg.WRECK_TAIL;
      this.totalSteps = tape.steps + Math.round(tail / FIXED_DT);
      this.duration = this.totalSteps * FIXED_DT;
      this.mode = 'live';
    } else {
      this.sim = new RaceSim(src.course, undefined, { traffic: false });
      this.tapeSteps = 0;
      this.totalSteps = 0;
      this.duration = this.kin ? this.kin.duration : 0;
      this.mode = 'pose';
    }
    this.sim.mode = src.mode;
    this.poseSim = new RaceSim(src.course, undefined, { traffic: false });
    this.poseSim.mode = src.mode;
    this.restartLive();
  }

  /** Playback rate (0 while paused or at the end). */
  get rate(): number {
    return this.paused ? 0 : this.cfg.SPEEDS[this.speedIndex];
  }

  get speedLabel(): string {
    return `${this.cfg.SPEEDS[this.speedIndex]}x`;
  }

  /** Shown time (s). */
  get time(): number {
    if (this.preview !== null) return this.preview;
    if (this.mode === 'pose') return this.poseT;
    return (this.target ?? this.step) * FIXED_DT;
  }

  /** The picture comes from the positions now (pose mode, drag preview, catching up). */
  get showingPose(): boolean {
    return this.mode === 'pose' || this.preview !== null || (this.target !== null && this.kin !== null);
  }

  /** The sim the game should draw now. */
  get viewSim(): RaceSim {
    return this.showingPose && this.kin ? this.poseSim : this.sim;
  }

  get atEnd(): boolean {
    return this.time >= this.duration - 1e-9;
  }

  /** Re-simulation is still timed (before the goal / crash). */
  get inRace(): boolean {
    return this.mode === 'live' && this.step < this.tapeSteps;
  }

  /** A seek / mode switch happened since the last call (the view should snap, the FX reset). */
  consumeJump(): boolean {
    const j = this.jumped;
    this.jumped = false;
    return j;
  }

  private restartLive(): void {
    const tape = this.src.tape;
    this.step = 0;
    if (!tape) return;
    const sim = this.sim;
    sim.reset();
    sim.car.steer = tape.carSteer0;
    copyDriveRamp(tape.ramp0, this.ramp);
  }

  /** Back to the start and play. */
  restart(): void {
    this.preview = null;
    this.target = null;
    this.poseT = 0;
    this.kin?.reset();
    if (this.mode === 'live') this.restartLive();
    this.paused = false;
    this.jumped = true;
  }

  togglePause(): void {
    if (this.paused && this.atEnd) {
      this.restart();
      return;
    }
    this.paused = !this.paused;
  }

  /** Next / previous playback speed. */
  changeSpeed(dir: 1 | -1): void {
    this.speedIndex = clamp(this.speedIndex + dir, 0, this.cfg.SPEEDS.length - 1);
  }

  setSpeedIndex(i: number): void {
    this.speedIndex = clamp(Math.round(i), 0, this.cfg.SPEEDS.length - 1);
  }

  /**
   * One live fixed step at the playback rate (the game calls it from its fixed-step loop and turns the
   * step's results into events). False when nothing was stepped (pose mode, seeking, paused, at the end).
   */
  stepLive(): boolean {
    if (this.mode !== 'live' || this.target !== null || this.preview !== null || this.paused) return false;
    if (this.step >= this.totalSteps) {
      this.paused = true;
      return false;
    }
    this.stepOnce();
    if (this.mode !== 'live') return false;
    if (this.step >= this.totalSteps) this.paused = true;
    return true;
  }

  /** The pose clock moves with the playback (pose mode). */
  advancePose(simDt: number): void {
    if (this.mode !== 'pose' || this.preview !== null || this.paused) return;
    this.poseT = Math.min(this.duration, this.poseT + simDt);
    if (this.poseT >= this.duration) this.paused = true;
  }

  /** The drive input of live step i (tape or bot). */
  private driveAt(i: number): DriveInput {
    const tape = this.src.tape!;
    const sim = this.sim;
    if (i < this.tapeSteps) {
      if (tape.driver === 'bot') {
        const cars = sim.autopilotCars(this.botCars);
        return autopilot(sim.car, sim.tracker.frame, sim.track, cars, this.autoIn, undefined, undefined, undefined, sim.tracker.sU, sim.jumps);
      }
      return rampDrive(this.ramp, tape.intents[i], FIXED_DT);
    }
    if (tape.outcome === 'goal' || tape.outcome === 'dnf') {
      return autopilot(sim.car, sim.tracker.frame, sim.track, null, this.autoIn, AP_CRUISE_FINISH, undefined, undefined, sim.tracker.sU, sim.jumps);
    }
    return IDLE;
  }

  /** The drive input fed to the last live step (lamps, sound). */
  lastDrive: DriveInput = IDLE;

  private stepOnce(): void {
    const sim = this.sim;
    const i = this.step;
    const timed = i < this.tapeSteps;
    const inp = this.driveAt(i);
    this.lastDrive = inp;
    sim.step(inp, FIXED_DT, timed);
    this.step = i + 1;
    if (timed) this.check(this.step);
  }

  /** Divergence check after timed step n (record positions, early end, end state). */
  private check(n: number): void {
    const sim = this.sim;
    const tape = this.src.tape!;
    const tol = this.cfg.DIVERGE_TOL;
    const rec = this.src.record;
    const every = GHOST.SAMPLE_EVERY;
    if (rec && rec.sampleRate === Math.round(1 / (FIXED_DT * every)) && n % every === 0) {
      const k = n / every;
      if (k < rec.count && Math.hypot(rec.x[k] - sim.car.x, rec.z[k] - sim.car.z) > tol) {
        this.diverge(n);
        return;
      }
    }
    const ended = sim.timing.finished || sim.run.wrecked;
    if (n < this.tapeSteps) {
      if (ended) this.diverge(n);
      return;
    }
    // the last timed step: the same ending, the same place
    let ok = Math.hypot(sim.car.x - tape.endX, sim.car.z - tape.endZ) <= tol;
    const run = sim.run;
    switch (tape.outcome) {
      case 'goal':
        ok = ok && sim.timing.finished && !run.wrecked;
        if (ok) {
          run.finished = true;
          run.dnf = false;
          run.outcome = 'goal';
          run.finishTime = sim.timing.finishTime;
        }
        break;
      case 'dnf':
        ok = ok && !ended && run.elapsed >= this.src.course.timeLimit - 1e-9;
        if (ok) {
          run.finished = true;
          run.dnf = true;
          run.outcome = 'dnf';
          run.finishTime = this.src.course.timeLimit;
        }
        break;
      default:
        ok = ok && run.outcome === tape.outcome;
    }
    if (!ok) this.diverge(n);
  }

  private diverge(n: number): void {
    this.divergedAt = n;
    if (!this.kin) return; // nothing to fall back to: keep the (approximate) re-simulation
    this.mode = 'pose';
    this.fellBack = true;
    this.poseT = (this.target ?? n) * FIXED_DT;
    this.target = null;
    this.kin.reset();
    this.jumped = true;
  }

  /** Dragging the seek bar: preview at t (positions), nothing re-simulated yet. */
  drag(t: number): void {
    this.preview = clamp(t, 0, this.duration);
    this.kin?.reset();
  }

  /** Released the seek bar. */
  endDrag(): void {
    const t = this.preview;
    this.preview = null;
    if (t !== null) this.seek(t);
  }

  /** Go to t: pose mode at once, live by a (budgeted) catch-up — backwards from the grid. */
  seek(t: number): void {
    const tt = clamp(t, 0, this.duration);
    this.jumped = true;
    this.kin?.reset();
    if (this.mode === 'pose') {
      this.poseT = tt;
      return;
    }
    const goal = Math.round(tt / FIXED_DT);
    if (goal < this.step) this.restartLive();
    this.target = goal === this.step ? null : goal;
    if (!this.kin && this.target !== null) this.catchUp(Infinity); // no preview possible: catch up now
  }

  /** ±seconds from the shown time. */
  seekBy(dt: number): void {
    this.seek(this.time + dt);
  }

  /** While paused: one frame (FRAME_STEP) forward / back. */
  frameStep(dir: 1 | -1): void {
    if (!this.paused) return;
    this.seek(this.time + dir * this.cfg.FRAME_STEP);
  }

  /**
   * Catch up toward the seek target within `budgetMs` (silent steps). True when there is nothing left
   * (caught up, or pose mode took over).
   */
  catchUp(budgetMs: number = this.cfg.FF_BUDGET_MS): boolean {
    if (this.target === null || this.mode !== 'live') return true;
    const t0 = this.now();
    let n = 0;
    while (this.step < this.target && this.mode === 'live') {
      this.stepOnce();
      if ((++n & 15) === 0 && this.now() - t0 >= budgetMs) break;
    }
    if (this.mode !== 'live') return true;
    if (this.step >= this.target) {
      this.target = null;
      this.jumped = true;
      return true;
    }
    return false;
  }

  /** Pose-mode sample at the shown time (null without a record). */
  poseSample(out: KinSample = createKinSample()): KinSample | null {
    return this.kin ? this.kin.sample(this.time, out) : null;
  }
}
