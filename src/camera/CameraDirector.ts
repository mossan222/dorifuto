// Camera director (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.1 / 3 / 4): the chosen view (chase / cockpit),
// the start intro and the switches between them. The chase rig runs every frame (its output is the intro's
// blend target and a ready fallback for crashes); the cockpit camera only while it is shown.
// View switches are snapshot crossfades (no frame ever shows the camera going through the body): the hook
// `capture` renders the last frame's camera before the meshes and the camera change.
import * as THREE from 'three';
import { COCKPIT, type CockpitStyleId } from '../config/cockpit';
import { INTRO } from '../config/introCam';
import type { EventBus } from '../core/EventBus';
import type { CarState } from '../physics/CarPhysics';
import type { RenderPose } from '../render/CarView';
import { CameraRig, type CameraFx, type SurfaceFn } from './CameraRig';
import { CockpitCam } from './CockpitCam';
import { arrivalLeft, chaseWeight, createIntroPoint, introPoint, introQ, localToWorld, planIntro, type IntroEnv, type IntroKind, type IntroPlan } from './introPath';

export type CameraView = 'chase' | 'cockpit';

/** What the game is doing, for the camera: menus / demo, the grid, racing, the goal, a wreck. */
export type CameraPhase = 'menu' | 'ready' | 'playing' | 'finish' | 'wrecked';

export interface DirectorHooks {
  /** Show the car for this view (cockpit: interior on, wheels / tail lamps / pipes off). */
  setMeshMode(view: CameraView): void;
  /** Freeze the current picture (last frame's camera) and fade it out over `seconds`. */
  capture(seconds: number): void;
}

export interface DirectorFrame {
  phase: CameraPhase;
  pose: RenderPose;
  car: CarState;
  realDt: number;
  fx: CameraFx;
  surface: SurfaceFn | null;
  ground: SurfaceFn | null;
  body: THREE.Object3D;
  style: CockpitStyleId;
  bodyPitch: number;
  bodyRoll: number;
  airPitch: number;
  roadPsi: number | null;
  aspect: number;
  viewportH: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const chasePos = new THREE.Vector3();
const chaseQuat = new THREE.Quaternion();
const iPos = new THREE.Vector3();
const iLook = new THREE.Vector3();
const iQuat = new THREE.Quaternion();
const m4 = new THREE.Matrix4();
const ip = createIntroPoint();

export class CameraDirector {
  readonly chase: CameraRig;
  readonly cockpit: CockpitCam;
  private viewSetting: CameraView = 'chase';
  /** Start intro on / off (setting, ?intro=0). */
  introEnabled = true;
  /**
   * v1.8 replay / photo mode (docs/SPEC_REPLAY_AND_PHOTO.md 2.6 / 3.1): the meshes / camera to show whatever
   * the setting and the phase (null = the setting). A camera written over the director's (TV / CINEMA /
   * HELI / photo orbit) calls markExternal() so the chase FOV comes back afterwards.
   */
  forced: CameraView | null = null;
  /** The view whose meshes / camera are shown now. */
  private shown: CameraView = 'chase';
  private plan: IntroPlan | null = null;
  private planEnv: IntroEnv | null = null;
  private introT = 0;
  private phase: CameraPhase = 'menu';
  /** The next mesh switch is a hard cut (after a snap / at start-up). */
  private cut = true;
  private pendingFade = 0;
  /** The intro drew the last frame (its blended FOV may sit within the rig's 1e-3 write threshold). */
  private introDrew = false;

  constructor(
    private camera: THREE.PerspectiveCamera,
    private hooks: DirectorHooks,
  ) {
    this.chase = new CameraRig(camera);
    this.cockpit = new CockpitCam(camera);
  }

  /** Chosen driving view (setting). A change while driving crossfades. */
  get view(): CameraView {
    return this.viewSetting;
  }

  set view(v: CameraView) {
    if (v === this.viewSetting) return;
    this.viewSetting = v;
    if (this.plan && this.planEnv) this.plan = planIntro(this.plan.kind, v, this.planEnv);
    if (this.phase === 'ready' || this.phase === 'playing') this.pendingFade = COCKPIT.FADE_SWITCH;
  }

  get shakeScale(): number {
    return this.chase.shakeScale;
  }

  set shakeScale(v: number) {
    this.chase.shakeScale = v;
  }

  get fovFx(): boolean {
    return this.chase.fovFx;
  }

  set fovFx(on: boolean) {
    this.chase.fovFx = on;
    this.cockpit.fovOn = on;
  }

  /** The cockpit camera / interior is on screen. */
  get cockpitShown(): boolean {
    return this.shown === 'cockpit';
  }

  /** Current intro plan (null when no intro plays). */
  get introPlan(): IntroPlan | null {
    return this.plan;
  }

  /** Intro path parameter now, or null. */
  get introQ(): number | null {
    const p = this.plan;
    return p ? introQ(p.kind, p.target, this.introT) : null;
  }

  /** Room race: remote cars on the grid stay hidden during the intro (they would overlap the own car). */
  get hideGridRemotes(): boolean {
    const q = this.introQ;
    return q !== null && q < INTRO.REMOTE_HIDE_Q;
  }

  subscribe(bus: EventBus): void {
    this.chase.subscribe(bus);
    this.cockpit.subscribe(bus);
  }

  /** Jump to the chase position, drop the intro; the next view change is a cut (retry, teleport). */
  snap(pose: RenderPose, surface: SurfaceFn | null = null, ground: SurfaceFn | null = null): void {
    this.chase.snap(pose, surface, ground);
    this.cockpit.reset();
    this.plan = null;
    this.planEnv = null;
    this.cut = true;
    this.pendingFade = 0;
  }

  /** Course-out: the chase camera stops and watches (the cockpit cuts to it, SPEC 2.1). */
  freeze(): void {
    this.chase.freeze();
  }

  /** READY starts: check the path for this grid and play it (nothing when the intro is off). */
  beginIntro(kind: IntroKind, env: IntroEnv): void {
    this.introT = 0;
    this.planEnv = this.introEnabled ? env : null;
    this.plan = this.introEnabled ? planIntro(kind, this.viewSetting, env) : null;
  }

  /** Seconds into the intro timeline (solo: the countdown clock, room race: READY → GO on the shared clock). */
  setIntroClock(t: number): void {
    this.introT = t;
  }

  /** Another camera drew this frame: the next director-only frame restores the exact chase FOV. */
  markExternal(): void {
    this.introDrew = true;
  }

  update(f: DirectorFrame): void {
    this.phase = f.phase;
    if (f.phase !== 'ready') {
      this.plan = null;
      this.planEnv = null;
    }
    const plan = this.plan;
    const q = plan ? introQ(plan.kind, plan.target, this.introT) : 1;

    // which view is on screen
    let want: CameraView = 'chase';
    if (this.forced) want = this.forced;
    else if (f.phase === 'ready' || f.phase === 'playing') {
      want = this.viewSetting;
      if (plan && (plan.target === 'chase' || q < INTRO.C_END)) want = 'chase'; // the intro is outside the car
    }
    if (want !== this.shown || this.pendingFade > 0) {
      let fade = 0;
      if (!this.cut) {
        if (want !== this.shown) {
          if (f.phase === 'finish') fade = COCKPIT.FADE_FINISH;
          else if (f.phase === 'ready' || f.phase === 'playing') fade = plan ? INTRO.FADE : COCKPIT.FADE_SWITCH;
        }
        fade = Math.max(fade, this.pendingFade);
      }
      // the picture is taken with last frame's camera and meshes, before anything changes
      if (fade > 0) this.hooks.capture(fade);
      if (want !== this.shown) {
        this.hooks.setMeshMode(want);
        if (want === 'cockpit') this.cockpit.reset();
        this.shown = want;
      }
      this.pendingFade = 0;
    }
    this.cut = false;

    // the chase rig runs every frame
    const rig = this.chase;
    rig.floorScale = this.shown === 'cockpit' ? COCKPIT.shake.FLOOR_SCALE : 1;
    rig.update(f.pose, f.car, f.realDt, f.fx, f.surface, f.ground);
    if (this.shown === 'cockpit') {
      this.introDrew = false;
      this.cockpit.update({
        body: f.body,
        style: f.style,
        pose: f.pose,
        car: f.car,
        realDt: f.realDt,
        fx: f.fx,
        roadPsi: f.roadPsi,
        aspect: f.aspect,
        viewportH: f.viewportH,
        bodyPitch: f.bodyPitch,
        bodyRoll: f.bodyRoll,
        airPitch: f.airPitch,
        shake: rig.shake,
        shakeScale: rig.shakeScale,
        kickFov: rig.fovKick,
        arrive: plan ? arrivalLeft(q) : 0,
      });
      return;
    }
    if (!plan) {
      // first frame after the intro: the exact chase FOV (the rig skips sub-1e-3 changes)
      if (this.introDrew && this.camera.fov !== rig.fovNow) {
        this.camera.fov = rig.fovNow;
        this.camera.updateProjectionMatrix();
      }
      this.introDrew = false;
      return;
    }
    this.introDrew = true;

    // intro: the checked path, blended into the live chase camera (weight 1 at GO)
    const cam = this.camera;
    chasePos.copy(cam.position);
    chaseQuat.copy(cam.quaternion);
    const chaseFov = cam.fov;
    introPoint(plan, q, ip);
    localToWorld(f.pose, ip.x, ip.y, ip.z, iPos);
    localToWorld(f.pose, ip.lx, ip.ly, ip.lz, iLook);
    m4.lookAt(iPos, iLook, UP);
    iQuat.setFromRotationMatrix(m4);
    const w = plan.target === 'chase' ? chaseWeight(q) : 0;
    cam.position.copy(iPos).lerp(chasePos, w);
    cam.quaternion.copy(iQuat).slerp(chaseQuat, w);
    const fov = ip.fov + (chaseFov - ip.fov) * w;
    if (Math.abs(cam.fov - fov) > 1e-6) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }
}
