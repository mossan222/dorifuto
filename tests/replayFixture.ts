// Shared replay test driver (not a test file): drives a RaceSim the way PLAYING does — digital intents through
// rampDrive (the autopilot's analog output turned into key presses, plus drift bursts), the ghost recorder
// every timed step, the tape recorder — and ends the run like Game.finishRun / wreckRun.
import { FIXED_DT } from '../src/config/tuning';
import type { CourseDef } from '../src/courses/CourseTypes';
import { autopilot, type AutopilotTrafficCar } from '../src/gameplay/Autopilot';
import type { BosozokuMode } from '../src/gameplay/Bosozoku';
import { createDriveRamp, intentOf, rampDrive, type DriveRamp } from '../src/gameplay/DriveIntent';
import type { GameMode } from '../src/gameplay/GameMode';
import { createGhostSample, ghostFlags, GhostPlayer, GhostRecorder } from '../src/gameplay/Ghost';
import { RaceSim } from '../src/gameplay/RaceSim';
import { TapeRecorder, type ReplayTape, type TapeOutcome } from '../src/gameplay/ReplayTape';
import { mulberry32 } from '../src/render/builders/layoutUtils';
import type { DriveInput } from '../src/physics/CarPhysics';

export interface DrivenRun {
  /** The course as driven (timeLimit shortened to maxTime). */
  course: CourseDef;
  sim: RaceSim;
  tape: ReplayTape;
  record: GhostPlayer;
  /** Analog inputs fed each timed step (for comparisons). */
  inputs: DriveInput[];
}

export interface DriveOptions {
  mode?: GameMode;
  seed?: number;
  bosozoku?: BosozokuMode;
  traffic?: boolean;
  /** Time limit of the run (s; the course's when longer): reaching it is a DNF. */
  maxTime?: number;
  /** Drift bursts per second probability scale (0 = none). */
  drift?: number;
  /** Steps of READY pre-set (held right + throttle before GO). */
  readySteps?: number;
  /** Reuse this sim (a previous run on it), like the game's cached sim. */
  sim?: RaceSim;
  /** Steer hard into the wall from this time (crash / course-out runs). */
  wallFrom?: number;
  /** Side to steer into from wallFrom (default right). */
  wallSide?: -1 | 1;
  /** Full brake from this time (e.g. stall before a gap). */
  brakeFrom?: number;
  rng?: number;
  bot?: boolean;
  /**
   * lil-gui「コースアウト無効」for the run (recorded in the tape): the random drift bursts slam the rail often
   * enough to break it since v1.9 — runs that test the replay itself rather than course-outs use this.
   */
  noCourseOut?: boolean;
}

/** One run from the grid. */
export function driveRun(full: CourseDef, o: DriveOptions = {}): DrivenRun {
  const course: CourseDef = o.maxTime !== undefined && o.maxTime < full.timeLimit ? { ...full, timeLimit: o.maxTime } : full;
  const seed = o.seed ?? 7;
  const sim = o.sim ?? new RaceSim(course, undefined, { traffic: o.traffic ?? true, trafficSeed: seed, bosozoku: o.bosozoku ?? 'off' });
  if (o.sim) sim.setTrafficPlan(seed, o.bosozoku ?? 'off');
  sim.mode = o.mode ?? 'survival';
  sim.reset();
  sim.courseOut.disabled = o.noCourseOut ?? false;
  const ramp: DriveRamp = createDriveRamp();
  // READY: the analog values ramp toward the held keys, the car's steer follows (nothing moves)
  const pre = intentOf(true, false, false, true, false);
  for (let i = 0; i < (o.readySteps ?? 0); i++) {
    rampDrive(ramp, pre, FIXED_DT);
    sim.car.steer = ramp.drive.steer;
  }
  const rec = new TapeRecorder();
  rec.begin({
    courseId: course.id,
    courseVersion: course.version,
    mode: sim.mode,
    driver: o.bot ? 'bot' : 'human',
    trafficSeed: sim.trafficSeed,
    bosoMode: o.bosozoku ?? 'off',
    bosoPattern: null,
    flags: { trafficFrozen: false, contactsOff: false, noDamage: false, noCourseOut: o.noCourseOut ?? false, traffic: o.traffic ?? true },
    skin: 'default',
    ramp0: ramp,
    carSteer0: sim.car.steer,
  });
  const ghost = new GhostRecorder();
  const gs = createGhostSample();
  const capture = () => {
    gs.x = sim.car.x;
    gs.z = sim.car.z;
    gs.y = sim.tracker.frame.y;
    gs.heading = sim.car.heading;
    gs.sU = sim.tracker.sU;
    gs.flags = ghostFlags(sim.car.drifting, false, sim.miniTurbo.level, sim.boost.active, sim.air.airborne);
    return gs;
  };
  ghost.step(capture());
  const rnd = mulberry32(o.rng ?? 99);
  const ap: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  const cars: AutopilotTrafficCar[] = [];
  const inputs: DriveInput[] = [];
  let burst = 0;
  let outcome: TapeOutcome = 'dnf';
  for (let i = 0; ; i++) {
    let drive: DriveInput;
    if (o.bot) {
      drive = autopilot(sim.car, sim.tracker.frame, sim.track, sim.autopilotCars(cars), ap, undefined, undefined, undefined, sim.tracker.sU, sim.jumps);
      rec.push(0);
    } else {
      autopilot(sim.car, sim.tracker.frame, sim.track, sim.autopilotCars(cars), ap, undefined, undefined, undefined, sim.tracker.sU, sim.jumps);
      let left = ap.steer < -0.25;
      let right = ap.steer > 0.25;
      let drift = false;
      if (burst <= 0 && rnd() < 0.003 * (o.drift ?? 1)) burst = 0.4 + rnd() * 1.0;
      if (burst > 0) {
        burst -= FIXED_DT;
        drift = true;
        left = sim.tracker.frame.kappa > 0;
        right = !left;
      }
      if (o.wallFrom !== undefined && i * FIXED_DT >= o.wallFrom) {
        left = o.wallSide === -1;
        right = !left;
      }
      const stop = o.brakeFrom !== undefined && i * FIXED_DT >= o.brakeFrom;
      const intent = intentOf(ap.throttle > 0.5 && !stop, ap.brake > 0.3 || stop, left, right, drift);
      rec.push(intent);
      drive = rampDrive(ramp, intent, FIXED_DT);
    }
    inputs.push({ ...drive });
    sim.step(drive, FIXED_DT, true);
    ghost.step(capture());
    if (sim.run.wrecked) {
      outcome = sim.run.outcome === 'courseOut' ? 'courseOut' : 'crash';
      break;
    }
    if (sim.timing.finished) {
      outcome = 'goal';
      sim.run.finished = true;
      sim.run.outcome = 'goal';
      sim.run.finishTime = sim.timing.finishTime;
      ghost.finish(capture());
      break;
    }
    if (sim.run.elapsed >= course.timeLimit) {
      outcome = 'dnf';
      sim.run.finished = true;
      sim.run.dnf = true;
      sim.run.outcome = 'dnf';
      sim.run.finishTime = course.timeLimit;
      break;
    }
  }
  const timeMs = outcome === 'goal' ? sim.timing.finishTime * 1000 : sim.run.elapsed * 1000;
  const tape = rec.finish(outcome, timeMs, sim.car.x, sim.car.z)!;
  const meta = { courseId: course.id, courseVersion: course.version };
  return { course, sim, tape, record: ghost.toPlayer(meta), inputs };
}
