// First-person cockpit camera (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2): the eye rides on the sprung body
// (suspension, landing sink) with the head spring on top; the view turns toward the slide / steer / road
// ahead (cockpitLook.ts), keeps the horizon mostly level, takes a fraction of the shared shake and half of
// the chase FOV effects. The math is in cockpitLook.ts (pure, tested).
import * as THREE from 'three';
import { CAMERA } from '../config/camera';
import { COCKPIT, type CockpitStyleId } from '../config/cockpit';
import { INTRO } from '../config/introCam';
import { JUMP_VIEW } from '../config/jump';
import type { EventBus } from '../core/EventBus';
import type { CarState } from '../physics/CarPhysics';
import { clamp, clamp01, DEG } from '../physics/math2d';
import type { RenderPose } from '../render/CarView';
import type { CameraFx } from './CameraRig';
import { cockpitGaze, cockpitLayout, cockpitPitch, cockpitRoll, cockpitStyle, createGazeState, HeadSpring, resetGaze, type CockpitLayout, type GazeInput } from './cockpitLook';
import type { Shake } from './Shake';

export interface CockpitFrame {
  /** The sprung body of the car model (the eye is body-local). */
  body: THREE.Object3D;
  style: CockpitStyleId;
  pose: RenderPose;
  car: CarState;
  realDt: number;
  fx: CameraFx;
  /** Track direction ahead (gaze look-ahead), or null. */
  roadPsi: number | null;
  aspect: number;
  /** CSS px. */
  viewportH: number;
  /** CarView suspension pitch / roll and jump pitch (rad). */
  bodyPitch: number;
  bodyRoll: number;
  airPitch: number;
  /** World y of the drift-button hop (partly taken back from the eye). */
  hop: number;
  /** The chase rig's shake (shared trauma) and the user shake scale. */
  shake: Shake;
  shakeScale: number;
  /** Chase FOV kick (deg), applied at half. */
  kickFov: number;
  /** Intro arrival offset share (1 → 0), 0 when seated. */
  arrive: number;
}


const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const eye = new THREE.Vector3();
const gazeIn: GazeInput = { heading: 0, vx: 0, vz: 0, steer: 0, gripBlend: 1, reverse: false, roadPsi: null };

export class CockpitCam {
  readonly gaze = createGazeState();
  readonly head = new HeadSpring();
  private fov = NaN;
  fovOn = true;
  /** Layout of the last frame (debug / HUD). */
  layout: CockpitLayout | null = null;

  constructor(private camera: THREE.PerspectiveCamera) {}

  reset(): void {
    resetGaze(this.gaze);
    this.head.reset();
    this.fov = NaN;
  }

  subscribe(bus: EventBus): void {
    bus.on('land', (e) => this.head.land(e.sev));
    bus.on('contact', (e) => this.head.contact(e.sev));
    bus.on('boost', (e) => this.head.boost(e.source));
  }

  get fovNow(): number {
    return this.fov;
  }

  update(f: CockpitFrame): void {
    const cam = this.camera;
    const st = cockpitStyle(f.style);
    const lay = cockpitLayout(st, f.aspect, f.viewportH);
    this.layout = lay;
    const car = f.car;
    const dt = f.realDt;

    // gaze (yaw relative to the heading)
    gazeIn.heading = f.pose.heading;
    gazeIn.vx = car.vx;
    gazeIn.vz = car.vz;
    gazeIn.steer = car.steer;
    gazeIn.gripBlend = car.gripBlend;
    gazeIn.reverse = car.reverseEngaged;
    gazeIn.roadPsi = f.roadPsi;
    const delta = cockpitGaze(gazeIn, this.gaze, dt);

    // head spring from the car-local velocity
    const sh = Math.sin(car.heading);
    const ch = Math.cos(car.heading);
    this.head.update(dt, car.vx * ch - car.vz * sh, car.vx * sh + car.vz * ch);

    // eye: body-local point → world (suspension, landing sink and the hop come with the body)
    const ho = this.head.offset;
    const a = clamp01(f.arrive);
    const ar = INTRO.ARRIVE;
    eye.set(st.eye.x + ho.x + ar.x * a, st.eye.y + ho.y + ar.y * a, st.eye.z + ho.z + ar.z * a);
    f.body.updateWorldMatrix(true, false);
    eye.applyMatrix4(f.body.matrixWorld);
    eye.y -= f.hop * (1 - COCKPIT.HOP_KEEP);
    cam.position.copy(eye);

    // attitude: road pitch followed, body pitch / roll and bank mostly held level
    euler.set(cockpitPitch(f.pose.pitch, f.bodyPitch, f.airPitch, lay.pitchDeg), f.pose.heading + delta, cockpitRoll(f.pose.bank, f.bodyRoll));
    cam.quaternion.setFromEuler(euler).multiply(flip);

    // shake: the shared trauma, scaled down
    const s = f.shake;
    const k = f.shakeScale;
    if (s.trauma > 0 && k > 0) {
      const c = COCKPIT.shake;
      const rmax = c.ROT_MAX * DEG;
      cam.translateX(s.offset.x * k * c.POS).translateY(s.offset.y * k * c.POS).translateZ(s.offset.z * k * c.POS);
      cam.rotateX(clamp(s.rot.x * k * c.ROT, -rmax, rmax)).rotateY(clamp(s.rot.y * k * c.ROT, -rmax, rmax)).rotateZ(clamp(s.rot.z * k * c.ROT, -rmax, rmax));
    }

    // FOV: layout base + half of the chase effects (capped), + the arrival widening
    const fc = COCKPIT.fov;
    const cf = CAMERA.fov;
    const speed = Math.hypot(car.vx, car.vz);
    let target = lay.vFov;
    if (this.fovOn) {
      const fx =
        cf.speed * clamp01((speed - cf.speedFrom) / (cf.speedTo - cf.speedFrom)) +
        cf.boost * f.fx.boostEnv +
        (car.drifting ? cf.drift : 0) +
        (f.fx.airborne ? JUMP_VIEW.CAM_FOV : 0) +
        f.kickFov;
      target = Math.min(lay.vFov + fx * fc.FX_SCALE, lay.vFov + fc.MAX_EXTRA);
    }
    if (Number.isNaN(this.fov)) this.fov = target;
    else this.fov += (target - this.fov) * (1 - Math.exp(-fc.RATE * dt));
    const fov = this.fov + INTRO.ARRIVE_FOV * a;
    if (Math.abs(cam.fov - fov) > 1e-3) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }
}
