// Main loop: rAF + fixed timestep + interpolation (SPEC 1.1), instant retry (SPEC 1.3),
// course loading and the READY → PLAYING → FINISH → RESULT flow (SPEC 1.2).
import { CameraRig, type SurfaceFn } from '../camera/CameraRig';
import { AP_CRUISE_FINISH } from '../config/autopilot';
import { BOOST } from '../config/boost';
import { DECK } from '../config/highwayCity';
import { RACE } from '../config/race';
import { FIXED_DT, MAX_FRAME_DT, MAX_SUBSTEPS } from '../config/tuning';
import { COURSES } from '../courses';
import type { CourseDef } from '../courses/CourseTypes';
import { autopilot } from '../gameplay/Autopilot';
import { RaceSim } from '../gameplay/RaceSim';
import { toMs } from '../gameplay/Timing';
import { carSpeed, forwardSpeed, type DriveInput } from '../physics/CarPhysics';
import { DEG, lerp, lerpAngle, wrapPi } from '../physics/math2d';
import { createTrackFrame, createTrackPoint } from '../physics/track/Track';
import type { CarLights } from '../render/car/CarMesh';
import { CarView, type RenderPose } from '../render/CarView';
import { getCourseView, type CourseView } from '../render/CourseBuilder';
import { Renderer } from '../render/Renderer';
import { FinishState } from '../states/FinishState';
import { PlayingState } from '../states/PlayingState';
import { ReadyState } from '../states/ReadyState';
import { ResultState } from '../states/ResultState';
import { Hud } from '../ui/Hud';
import { ResultScreen } from '../ui/ResultScreen';
import { Input } from './Input';
import { StateMachine } from './StateMachine';
import { TimeFx } from './TimeFx';

export type StateName = 'ready' | 'playing' | 'finish' | 'result';

export interface GameOptions {
  /** 1-based course number. */
  courseNumber: number;
  debug: boolean;
  /** Drive with the autopilot (?bot=1). */
  bot: boolean;
  /** Build the course without the city (?city=0, draw-call checks). */
  noCity: boolean;
}

/** Outcome of the last run (FINISH / RESULT). */
export interface RunResult {
  timeS: number;
  dnf: boolean;
  newRecord: boolean;
  deltaS: number | null;
  bestS: number | null;
}

interface PrevPose {
  x: number;
  z: number;
  heading: number;
  s: number;
  d: number;
}

const tmpPoint = createTrackPoint();
const camFrame = createTrackFrame();

export class Game {
  readonly input = new Input();
  readonly timeFx = new TimeFx();
  readonly renderer: Renderer;
  readonly cameraRig: CameraRig;
  readonly carView: CarView;
  readonly hud: Hud;
  readonly resultScreen: ResultScreen;
  readonly fsm: StateMachine<Game, StateName>;
  readonly debug: boolean;
  readonly bot: boolean;
  readonly noCity: boolean;

  courseIndex = 0;
  course: CourseDef = COURSES[0];
  sim!: RaceSim;
  courseView: CourseView | null = null;
  /** Input actually fed to the car (keyboard or autopilot). */
  readonly autoInput: DriveInput = { throttle: 0, brake: 0, steer: 0, drift: false };
  /** Session best per course id (ms). Saved PBs arrive in Phase 2. */
  readonly bestMs = new Map<string, number>();
  result: RunResult = { timeS: 0, dnf: false, newRecord: false, deltaS: null, bestS: null };

  private sims = new Map<string, RaceSim>();
  private prev: PrevPose = { x: 0, z: 0, heading: 0, s: 0, d: 0 };
  private pose: RenderPose = { x: 0, z: 0, heading: 0, y: 0, pitch: 0, bank: 0 };
  private lightState: CarLights = { brake: false, reverse: false };
  private lastDrive: DriveInput | null = null;
  private acc = 0;
  private lastNow = 0;
  private visualTime = 0;
  private readonly surface: SurfaceFn;
  // debug stats
  private fpsFrames = 0;
  private fpsSteps = 0;
  private fpsTimer = 0;
  private fps = 0;
  private stepsPerSec = 0;

  constructor(container: HTMLElement, ui: HTMLElement, opts: GameOptions) {
    this.debug = opts.debug;
    this.bot = opts.bot;
    this.noCity = opts.noCity;
    this.renderer = new Renderer(container);
    this.cameraRig = new CameraRig(this.renderer.camera);
    this.carView = new CarView(opts.debug);
    this.renderer.scene.add(this.carView.root);
    this.hud = new Hud(ui);
    this.resultScreen = new ResultScreen(ui);
    this.surface = (x, z) => this.surfaceY(x, z);

    this.fsm = new StateMachine<Game, StateName>(this).add(ReadyState).add(PlayingState).add(FinishState).add(ResultState);
    this.loadCourse(opts.courseNumber - 1);
  }

  get car() {
    return this.sim.car;
  }

  get track() {
    return this.sim.track;
  }

  loadCourse(index: number): void {
    this.courseIndex = ((index % COURSES.length) + COURSES.length) % COURSES.length;
    this.course = COURSES[this.courseIndex];
    let sim = this.sims.get(this.course.id);
    if (!sim) {
      sim = new RaceSim(this.course);
      this.sims.set(this.course.id, sim);
    }
    this.sim = sim;
    if (this.courseView) this.renderer.scene.remove(this.courseView.group);
    this.courseView = getCourseView(this.course, sim.track, { noCity: this.noCity });
    this.renderer.scene.add(this.courseView.group);
    const span = sim.goal - this.course.startS;
    this.hud.setCourse(
      this.course.name,
      this.course.checkpoints.map((s) => (s - this.course.startS) / span),
    );
    this.retry();
  }

  nextCourse(): void {
    this.loadCourse(this.courseIndex + 1);
  }

  /** Instant retry (SPEC 1.3): reset everything in place and enter READY within this frame. */
  retry(): void {
    const sim = this.sim;
    sim.reset();
    const c = sim.car;
    const tr = sim.tracker;
    this.prev.x = c.x;
    this.prev.z = c.z;
    this.prev.heading = c.heading;
    this.prev.s = tr.s;
    this.prev.d = tr.d;
    this.input.resetAnalog();
    this.timeFx.reset();
    this.acc = 0;
    this.lastDrive = null;
    this.computePose(0);
    this.cameraRig.snap(this.pose, this.surface);
    this.carView.reset(0);
    this.carView.sync(this.pose, c, this.lights(), 0, { mtLevel: 0 });
    this.renderer.follow(this.pose.x, this.pose.y, this.pose.z, this.pose.heading);
    this.hud.showCenter(null);
    this.hud.hideFinish();
    this.hud.setWrongWay(false);
    this.resultScreen.hide();
    this.updateHud();
    this.fsm.change('ready');
  }

  /** One fixed step of the race with the given input (states call this). */
  stepRace(inp: DriveInput, timed: boolean): void {
    this.lastDrive = inp;
    this.sim.step(inp, FIXED_DT, timed);
    if (this.sim.wrongWayChanged) this.hud.setWrongWay(this.sim.run.wrongWay);
  }

  /** Autopilot input for the current state (FINISH / RESULT cruise, or the ?bot=1 race pace). */
  autoDrive(cruise?: number): DriveInput {
    const s = this.sim;
    return autopilot(s.car, s.tracker.frame, s.track, null, this.autoInput, cruise);
  }

  finishCruise(): DriveInput {
    return this.autoDrive(AP_CRUISE_FINISH);
  }

  /** Goal (or time limit) reached: stop the clock, compare with the session best, enter FINISH. */
  finishRun(dnf: boolean): void {
    const run = this.sim.run;
    const timeS = dnf ? this.course.timeLimit : this.sim.timing.finishTime;
    run.finished = true;
    run.dnf = dnf;
    run.finishTime = timeS;
    const prevBest = this.bestMs.get(this.course.id);
    const ms = toMs(timeS);
    const newRecord = !dnf && (prevBest === undefined || ms < prevBest);
    if (newRecord) this.bestMs.set(this.course.id, ms);
    const best = this.bestMs.get(this.course.id);
    this.result = {
      timeS,
      dnf,
      newRecord,
      deltaS: !dnf && prevBest !== undefined ? (ms - prevBest) / 1000 : null,
      bestS: best === undefined ? null : best / 1000,
    };
    if (newRecord && prevBest !== undefined) {
      this.timeFx.slowMo(RACE.NEW_RECORD_SLOW_SCALE, RACE.NEW_RECORD_SLOW_TIME, RACE.NEW_RECORD_SLOW_EASE);
    }
    this.hud.setWrongWay(false);
    this.fsm.change('finish');
  }

  /** Brake / reverse lamp state from the input that drives the car. */
  private lights(): CarLights {
    const d = this.lastDrive ?? this.input.drive;
    this.lightState.reverse = this.car.reverseEngaged && forwardSpeed(this.car) < -0.05;
    this.lightState.brake = d.brake > 0 && !this.car.reverseEngaged;
    return this.lightState;
  }

  /** Road surface height under (x, z) for the camera clearance (null when off the deck). */
  private surfaceY(x: number, z: number): number | null {
    const t = this.track;
    const f = t.project(x, z, this.sim.tracker.s, camFrame);
    const pw = DECK.PARAPET_WIDTH;
    if (f.d < t.wallLeft(f.s) - pw || f.d > t.wallRight(f.s) + pw) return null;
    return f.y - f.d * Math.sin(f.bank);
  }

  /** Interpolated draw pose: x/z/heading lerped, y / pitch / bank from the interpolated (s, d). */
  private computePose(alpha: number): void {
    const c = this.car;
    const t = this.track;
    const tr = this.sim.tracker;
    const p = this.prev;
    this.pose.x = lerp(p.x, c.x, alpha);
    this.pose.z = lerp(p.z, c.z, alpha);
    this.pose.heading = lerpAngle(p.heading, c.heading, alpha);
    const s = t.wrapS(p.s + alpha * t.deltaS(tr.s, p.s));
    const d = lerp(p.d, tr.d, alpha);
    t.sampleAt(s, tmpPoint);
    this.pose.y = tmpPoint.y - d * Math.sin(tmpPoint.bank);
    this.pose.pitch = -Math.atan(tmpPoint.grade);
    this.pose.bank = tmpPoint.bank;
  }

  start(): void {
    this.lastNow = performance.now();
    const loop = (now: number) => {
      this.frame(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private frame(now: number): void {
    const realDt = Math.min((now - this.lastNow) / 1000, MAX_FRAME_DT);
    this.lastNow = now;

    if (this.input.wasPressed('KeyR')) this.retry();

    this.timeFx.update(realDt);
    const simDt = realDt * this.timeFx.timeScale;
    this.acc += simDt;
    let steps = 0;
    while (this.acc >= FIXED_DT && steps < MAX_SUBSTEPS) {
      const c = this.car;
      const tr = this.sim.tracker;
      this.prev.x = c.x;
      this.prev.z = c.z;
      this.prev.heading = c.heading;
      this.prev.s = tr.s;
      this.prev.d = tr.d;
      this.fsm.fixedUpdate(FIXED_DT);
      this.acc -= FIXED_DT;
      steps++;
    }
    if (steps >= MAX_SUBSTEPS) this.acc = Math.min(this.acc, FIXED_DT);
    const alpha = this.acc / FIXED_DT;

    this.fsm.update(realDt, simDt);

    this.computePose(alpha);
    const mt = this.sim.miniTurbo;
    this.carView.sync(this.pose, this.car, this.lights(), simDt, { mtLevel: mt.level });
    this.cameraRig.update(this.pose, this.car, realDt, { boostEnv: this.sim.boost.env }, this.surface);
    this.renderer.follow(this.pose.x, this.pose.y, this.pose.z, this.pose.heading);
    this.visualTime += realDt;
    this.courseView?.update(this.visualTime);
    this.updateHud();
    this.renderer.render();

    if (this.debug) this.updateDebug(realDt, steps);
    this.input.endFrame();
  }

  private updateHud(): void {
    const sim = this.sim;
    const car = sim.car;
    const run = sim.run;
    const hud = this.hud;
    const playing = this.fsm.current === 'playing';
    hud.setTimer(run.finished ? run.finishTime : run.elapsed, playing && this.course.timeLimit - run.elapsed < RACE.DNF_WARN_TIME);
    const best = this.bestMs.get(this.course.id);
    hud.setPB(best === undefined ? null : best / 1000);
    hud.setSpeed(carSpeed(car), sim.boost.active);
    hud.setBoost(sim.boost.remaining / BOOST.BOOST_MAX_TIME, sim.boost.active && sim.boost.env < 1);
    const mt = sim.miniTurbo;
    hud.setMiniTurbo(car.drifting, [mt.segmentFill(1), mt.segmentFill(2), mt.segmentFill(3)], mt.level);
    hud.setProgress((sim.tracker.sU - this.course.startS) / (sim.goal - this.course.startS));
  }

  private updateDebug(realDt: number, steps: number): void {
    this.fpsFrames++;
    this.fpsSteps += steps;
    this.fpsTimer += realDt;
    if (this.fpsTimer >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTimer;
      this.stepsPerSec = this.fpsSteps / this.fpsTimer;
      this.fpsFrames = this.fpsSteps = 0;
      this.fpsTimer = 0;
    }
    const d = this.lastDrive ?? this.input.drive;
    const c = this.car;
    const tr = this.sim.tracker;
    const info = this.renderer.gl.info.render;
    const psiRel = wrapPi(c.heading - tr.frame.psi) / DEG;
    this.hud.setDebug(
      [
        `FPS ${this.fps.toFixed(0)}  steps/s ${this.stepsPerSec.toFixed(0)}  draw ${info.calls}  tri ${info.triangles}`,
        `state ${this.fsm.current}  timeScale ${this.timeFx.timeScale.toFixed(2)}  wall ${this.sim.run.contactsWall}`,
        `in  thr ${d.throttle.toFixed(2)} brk ${d.brake.toFixed(2)} str ${d.steer.toFixed(2)} dr ${d.drift ? 1 : 0}`,
        `v ${carSpeed(c).toFixed(2)} vF ${forwardSpeed(c).toFixed(2)} slip ${(c.slip / DEG).toFixed(1)}° drift ${c.drifting ? c.driftDir : 0}`,
        `s ${tr.s.toFixed(1)} sU ${tr.sU.toFixed(1)} d ${tr.d.toFixed(2)} ψrel ${psiRel.toFixed(1)}°`,
        `charge ${this.sim.miniTurbo.charge.toFixed(2)} Lv${this.sim.miniTurbo.level}  boost ${this.sim.boost.remaining.toFixed(2)}s env ${this.sim.boost.env.toFixed(2)}`,
      ].join('\n'),
    );
  }
}
