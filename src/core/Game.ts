// Main loop: rAF + fixed timestep + interpolation (SPEC 1.1), instant retry (SPEC 1.3).
import { CameraRig } from '../camera/CameraRig';
import { FIXED_DT, MAX_FRAME_DT, MAX_SUBSTEPS, TUNING } from '../config/tuning';
import { judge, type CarPose, type JudgeResult } from '../gameplay/ParkingJudge';
import { RunSession } from '../gameplay/RunSession';
import { carSpeed, createCarState, forwardSpeed, resetCarState, type CarState } from '../physics/CarPhysics';
import { lerp, lerpAngle, type Obb } from '../physics/math2d';
import type { CarLights } from '../render/car/CarMesh';
import { CarView } from '../render/CarView';
import { Renderer } from '../render/Renderer';
import { getStageView, type StageView } from '../render/StageBuilder';
import { STAGES } from '../stages';
import type { StageDef } from '../stages/StageTypes';
import { FailState } from '../states/FailState';
import { JudgeState } from '../states/JudgeState';
import { PlayingState } from '../states/PlayingState';
import { ReadyState } from '../states/ReadyState';
import { ResultState } from '../states/ResultState';
import { Hud } from '../ui/Hud';
import { ResultScreen } from '../ui/ResultScreen';
import { Input } from './Input';
import { StateMachine } from './StateMachine';
import { TimeFx } from './TimeFx';

export type StateName = 'ready' | 'playing' | 'judge' | 'result' | 'fail';

export interface GameOptions {
  stageIndex: number;
  debug: boolean;
}

const RETRYABLE: ReadonlySet<StateName> = new Set(['ready', 'playing', 'judge', 'result', 'fail']);

export class Game {
  readonly input = new Input();
  readonly timeFx = new TimeFx();
  readonly renderer: Renderer;
  readonly cameraRig: CameraRig;
  readonly carView: CarView;
  readonly car: CarState = createCarState();
  readonly run = new RunSession();
  readonly hud: Hud;
  readonly result: ResultScreen;
  readonly fsm: StateMachine<Game, StateName>;
  readonly debug: boolean;

  stageIndex = 0;
  stage: StageDef;
  stageView: StageView | null = null;
  /** Static obstacles the car collides with (pylons are excluded until they become dynamic). */
  colliders: Obb[] = [];
  /** Live judge of the current pose (updated every physics step while playing). */
  live: JudgeResult | null = null;

  private prev: CarPose = { x: 0, z: 0, heading: 0 };
  private pose: CarPose = { x: 0, z: 0, heading: 0 };
  private lightState: CarLights = { brake: false, reverse: false };
  private acc = 0;
  private lastNow = 0;
  private visualTime = 0;
  // debug stats
  private fpsFrames = 0;
  private fpsSteps = 0;
  private fpsTimer = 0;
  private fps = 0;
  private stepsPerSec = 0;

  constructor(container: HTMLElement, ui: HTMLElement, opts: GameOptions) {
    this.debug = opts.debug;
    this.renderer = new Renderer(container);
    this.cameraRig = new CameraRig(this.renderer.camera);
    this.carView = new CarView(opts.debug);
    this.renderer.scene.add(this.carView.root);
    this.hud = new Hud(ui);
    this.result = new ResultScreen(ui);

    this.fsm = new StateMachine<Game, StateName>(this)
      .add(ReadyState)
      .add(PlayingState)
      .add(JudgeState)
      .add(ResultState)
      .add(FailState);

    this.stage = STAGES[0];
    this.loadStage(opts.stageIndex);
  }

  loadStage(index: number): void {
    this.stageIndex = ((index % STAGES.length) + STAGES.length) % STAGES.length;
    this.stage = STAGES[this.stageIndex];
    this.colliders = this.stage.obstacles.filter((o) => o.kind !== 'pylon');
    if (this.stageView) this.renderer.scene.remove(this.stageView.group);
    this.stageView = getStageView(this.stage);
    this.renderer.scene.add(this.stageView.group);
    this.renderer.fitStage(this.stage.bounds);
    this.hud.setStage(this.stageIndex, this.stage.name);
    this.retry();
  }

  nextStage(): void {
    this.loadStage(this.stageIndex + 1);
  }

  /** Instant retry: reset everything in place and start READY within this frame. */
  retry(): void {
    const st = this.stage.start;
    resetCarState(this.car, st.x, st.z, st.heading, st.speed);
    this.prev.x = this.pose.x = st.x;
    this.prev.z = this.pose.z = st.z;
    this.prev.heading = this.pose.heading = st.heading;
    this.run.reset();
    this.live = null;
    this.input.resetAnalog();
    this.timeFx.reset();
    this.acc = 0;
    this.cameraRig.snap(this.pose);
    this.carView.reset(st.speed);
    this.carView.sync(this.pose, this.car, this.lights(), 0);
    this.renderer.follow(this.pose.x, this.pose.z, this.pose.heading);
    this.result.hide();
    this.hud.showHint(false);
    this.hud.showCenter(null);
    this.hud.setTimer(0, this.stage.timeLimit);
    this.hud.setSpeed(st.speed);
    this.hud.setDrift(0, false, 0);
    this.hud.setDriftReady(false);
    this.fsm.change('ready');
  }

  /** Recompute the live judge from the current physics pose. */
  updateLiveJudge(): JudgeResult {
    this.live = judge(this.car, this.stage.spot, { length: TUNING.CAR_LENGTH, width: TUNING.CAR_WIDTH });
    return this.live;
  }

  /** Brake / reverse lamp state from the current input. */
  private lights(): CarLights {
    const d = this.input.drive;
    this.lightState.reverse = this.car.reverseEngaged && forwardSpeed(this.car) < -0.05;
    this.lightState.brake = d.handbrake || (d.brake > 0 && !this.car.reverseEngaged);
    return this.lightState;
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

    const cur = this.fsm.current;
    if (this.input.wasPressed('KeyR') && cur && RETRYABLE.has(cur)) this.retry();

    this.timeFx.update(realDt);
    const simDt = realDt * this.timeFx.timeScale;
    this.acc += simDt;
    let steps = 0;
    while (this.acc >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this.prev.x = this.car.x;
      this.prev.z = this.car.z;
      this.prev.heading = this.car.heading;
      this.fsm.fixedUpdate(FIXED_DT);
      this.acc -= FIXED_DT;
      steps++;
    }
    if (steps >= MAX_SUBSTEPS) this.acc = Math.min(this.acc, FIXED_DT);
    const alpha = this.acc / FIXED_DT;

    this.fsm.update(realDt, simDt);

    this.pose.x = lerp(this.prev.x, this.car.x, alpha);
    this.pose.z = lerp(this.prev.z, this.car.z, alpha);
    this.pose.heading = lerpAngle(this.prev.heading, this.car.heading, alpha);
    this.carView.sync(this.pose, this.car, this.lights(), simDt);
    this.cameraRig.update(this.pose, this.car, realDt);
    this.renderer.follow(this.pose.x, this.pose.z, this.pose.heading);
    this.visualTime += realDt;
    this.stageView?.update(this.visualTime);
    this.renderer.render();

    if (this.debug) this.updateDebug(realDt, steps);
    this.input.endFrame();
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
    const d = this.input.drive;
    const c = this.car;
    const j = this.live ?? this.updateLiveJudge();
    const info = this.renderer.gl.info.render;
    this.hud.setDebug(
      [
        `FPS ${this.fps.toFixed(0)}  steps/s ${this.stepsPerSec.toFixed(0)}  draw ${info.calls}  tri ${info.triangles}`,
        `state ${this.fsm.current}  timeScale ${this.timeFx.timeScale.toFixed(2)}  driftReady ${this.run.drift.ready ? 1 : 0}  contacts ${this.run.contacts}`,
        `in  thr ${d.throttle.toFixed(2)} brk ${d.brake.toFixed(2)} str ${d.steer.toFixed(2)} hb ${d.handbrake ? 1 : 0}`,
        `car x ${c.x.toFixed(3)} z ${c.z.toFixed(3)} hd ${((c.heading * 180) / Math.PI).toFixed(2)}°`,
        `    v ${carSpeed(c).toFixed(3)} vF ${forwardSpeed(c).toFixed(3)} ω ${((c.yawRate * 180) / Math.PI).toFixed(2)}°/s`,
        `    slip ${((c.slip * 180) / Math.PI).toFixed(1)}° drift ${c.drifting ? 1 : 0} grip ${c.gripBlend.toFixed(2)} rev ${c.reverseEngaged ? 1 : 0}`,
        `judge pos ${j.posErrMm.toFixed(1)}mm (L ${j.dLongMm.toFixed(1)} / R ${j.dLatMm.toFixed(1)})`,
        `      ang ${j.angleErrDeg.toFixed(2)}°  in ${(j.insideRatio * 100).toFixed(2)}%  dist ${j.distToSpot.toFixed(2)}m`,
      ].join('\n'),
    );
  }
}
