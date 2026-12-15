// Player car view: places the CarModel from the interpolated pose on the track surface (y, grade
// pitch, bank roll, SPEC 6.8) and adds steering, wheel spin, body roll/pitch, brake/reverse lights,
// the drift-button hop and a soft drop shadow; v1.1 jumps: nose-up take-off, pitch following the flight
// path and a suspension sink on landing (SPEC 11.2). Sparks / afterfire: render/fx (SPEC 6.5 / 6.6).
// v1.5: the body follows the selected skin (setSkin, looks only — the footprint never changes).
// v1.6: first-person view mode (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.7): the interior on the body, the parts
// never seen from the seat hidden.
import * as THREE from 'three';
import { JUMP, JUMP_VIEW } from '../config/jump';
import { PALETTE } from '../config/palette';
import { getSkin, type SkinDef } from '../config/skins';
import { TUNING } from '../config/tuning';
import type { CarState } from '../physics/CarPhysics';
import { clamp, DEG, type Pose2 } from '../physics/math2d';
import { createCarModel, type CarLights, type CarModel } from './car/CarMesh';
import { disposeCarModelMaterials } from './car/proceduralCar';
import { CockpitView } from './CockpitView';
import { blobShadowTexture } from './textures';

/** Interpolated draw pose: physics pose + track height, grade pitch and bank (visual only). */
export interface RenderPose extends Pose2 {
  y: number;
  pitch: number; // rotation.x (= −atan(grade))
  bank: number; // rotation.z (right side down +)
}

export const CAR_VIEW = {
  rollPerLatAccel: 0.006, // rad per m/s²
  rollPerSlip: 0.07, // rad per rad of slip while drifting
  rollMax: 0.1,
  pitchPerAccel: 0.0035, // rad per m/s²
  pitchMin: -0.04,
  pitchMax: 0.06,
  suspensionRate: 8, // 1/s
  hopTime: 0.14, // s (SPEC 6.8)
  hopHeight: 0.22, // m
};

export type CarViewMode = 'chase' | 'cockpit';

/**
 * Drift-button hop height (m) `pressAge` s after the press. 0 in the cockpit view: the first-person eye rides
 * the body, so a hop would bounce the whole picture (and taking it back from the eye alone would make the
 * dash / bonnet jump against the camera instead). The chase view keeps the full hop.
 */
export function driftHopY(pressAge: number, mode: CarViewMode): number {
  const c = CAR_VIEW;
  if (mode === 'cockpit' || !(pressAge < c.hopTime)) return 0;
  return c.hopHeight * Math.sin((Math.PI * pressAge) / c.hopTime);
}

export class CarView {
  readonly root = new THREE.Group();
  /** First-person interior (shown in the cockpit view only). */
  readonly cockpit = new CockpitView();
  private _model: CarModel;
  private skinKey = '';
  private skin: SkinDef;
  private mode: CarViewMode = 'chase';
  private hopY = 0;
  private roll = 0;
  private pitch = 0;
  private lastVF = 0;
  private smoothAccel = 0;
  /** Jump pitch (rotation.x, added to the track pitch) and the landing sink timer. */
  private airPitch = 0;
  private sinkLeft = 0;
  private sinkDepth = 0;

  constructor(debug: boolean, skin: SkinDef = getSkin('default')) {
    const L = TUNING.CAR_LENGTH;
    const W = TUNING.CAR_WIDTH;
    this._model = this.build(skin, false);
    this.skinKey = `${skin.id}:0`;
    this.skin = skin;
    this.cockpit.attach(this._model.body, skin);
    this.root.add(this._model.root);
    this.root.rotation.order = 'YXZ';

    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(W + 0.9, L + 1.1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: blobShadowTexture(),
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
    );
    blob.position.y = 0.03;
    blob.renderOrder = 1;
    this.root.add(blob);

    if (debug) {
      // collision footprint outline (debug)
      const pts = [
        new THREE.Vector3(W / 2, 0.05, L / 2),
        new THREE.Vector3(-W / 2, 0.05, L / 2),
        new THREE.Vector3(-W / 2, 0.05, -L / 2),
        new THREE.Vector3(W / 2, 0.05, -L / 2),
      ];
      this.root.add(
        new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineBasicMaterial({ color: '#ff00aa' }),
        ),
      );
    }
  }

  get model(): CarModel {
    return this._model;
  }

  /** Body style of the shown skin (cockpit eye point). */
  get style(): SkinDef['style'] {
    return this.skin.style;
  }

  /** Suspension pitch / roll (rad, body rotation x / z), jump pitch and the drift-button hop applied (m). */
  get bodyPitch(): number {
    return this.pitch;
  }

  get bodyRoll(): number {
    return this.roll;
  }

  get jumpPitch(): number {
    return this.airPitch;
  }

  get hop(): number {
    return this.hopY;
  }

  get viewMode(): CarViewMode {
    return this.mode;
  }

  /** Chase: the whole car. Cockpit: the interior on, wheels / tail and reverse lamps / pipes off. */
  setViewMode(mode: CarViewMode): void {
    this.mode = mode;
    this.applyViewMode();
  }

  private applyViewMode(): void {
    const cockpit = this.mode === 'cockpit';
    for (const o of this._model.exteriorOnly ?? []) o.visible = !cockpit;
    this.cockpit.setVisible(cockpit);
  }

  private build(skin: SkinDef, silhouette: boolean): CarModel {
    const c = skin.colors;
    const dark = PALETTE.skinSilhouette;
    return createCarModel({
      style: skin.style,
      length: TUNING.CAR_LENGTH,
      width: TUNING.CAR_WIDTH,
      wheelbase: TUNING.WHEELBASE,
      paint: silhouette ? dark : c.paint,
      paint2: silhouette ? dark : c.paint2,
      chrome: silhouette ? dark : c.chrome,
    });
  }

  /**
   * Show another skin (garage preview / selection). `silhouette`: a locked skin, all dark. The afterfire
   * attached to the exhaust tips moves to the new model (every skin has the same tips), the pose is kept.
   */
  setSkin(skin: SkinDef, silhouette = false): void {
    const key = `${skin.id}:${silhouette ? 1 : 0}`;
    if (key === this.skinKey) return;
    this.skinKey = key;
    const old = this._model;
    const next = this.build(skin, silhouette);
    old.exhausts.forEach((tip, i) => {
      const to = next.exhausts[i];
      if (to) for (const ch of [...tip.children]) to.add(ch);
    });
    next.body.rotation.copy(old.body.rotation);
    next.wheels.forEach((w, i) => {
      w.pivot.rotation.copy(old.wheels[i].pivot.rotation);
      w.spin.rotation.copy(old.wheels[i].spin.rotation);
    });
    this.cockpit.attach(next.body, skin); // off the old body before its materials go
    this.root.remove(old.root);
    disposeCarModelMaterials(old.root);
    this.root.add(next.root);
    this._model = next;
    this.skin = skin;
    this.applyViewMode();
  }

  /** Clear suspension state (instant retry). */
  reset(forwardSpeed: number): void {
    this.roll = this.pitch = 0;
    this.lastVF = forwardSpeed;
    this.smoothAccel = 0;
    this.airPitch = 0;
    this.sinkLeft = 0;
    this.model.body.rotation.set(0, 0, 0);
  }

  /** Take-off: the nose snaps up to the launch angle (rad). */
  takeoff(angle: number): void {
    this.airPitch = -angle;
  }

  /** Landing: the body sinks in proportion to the severity for LAND_SINK_TIME. */
  land(sev: number): void {
    this.sinkLeft = JUMP_VIEW.LAND_SINK_TIME;
    this.sinkDepth = JUMP_VIEW.LAND_SINK * sev;
  }

  /**
   * @param pose interpolated draw pose
   * @param car current physics state (for speed / slip / yaw)
   * @param dt simulation dt of this frame (0 while frozen)
   */
  sync(pose: RenderPose, car: CarState, lights: CarLights, dt: number, air: { airborne: boolean; vy: number } | null = null): void {
    const c = CAR_VIEW;
    const hop = driftHopY(car.pressAge, this.mode);
    if (dt > 0) {
      const target = air?.airborne ? -Math.atan2(air.vy, Math.max(1, Math.hypot(car.vx, car.vz))) * JUMP.JUMP_PITCH_GAIN : 0;
      this.airPitch += (target - this.airPitch) * (1 - Math.exp(-JUMP_VIEW.PITCH_RATE * dt));
      this.sinkLeft = Math.max(0, this.sinkLeft - dt);
    }
    this.hopY = hop;
    const sink = this.sinkLeft > 0 ? this.sinkDepth * Math.sin(Math.PI * (1 - this.sinkLeft / JUMP_VIEW.LAND_SINK_TIME)) : 0;
    this.root.position.set(pose.x, pose.y + hop - sink, pose.z);
    this.root.rotation.set(pose.pitch + this.airPitch, pose.heading, pose.bank);

    const vF = car.vx * Math.sin(car.heading) + car.vz * Math.cos(car.heading);
    const steerAngle = -car.steer * TUNING.STEER_MAX_LOW * DEG;
    for (const w of this.model.wheels) {
      if (w.front) w.pivot.rotation.y = steerAngle;
      w.spin.rotation.x += (vF * dt) / w.radius;
    }

    if (dt > 0) {
      const accel = (vF - this.lastVF) / dt;
      this.lastVF = vF;
      const k = 1 - Math.exp(-c.suspensionRate * dt);
      this.smoothAccel += (accel - this.smoothAccel) * k;
      // lean to the outside of the turn (+ extra while sliding)
      let rollT = vF * car.yawRate * c.rollPerLatAccel;
      if (car.drifting) rollT += car.slip * c.rollPerSlip;
      rollT = clamp(rollT, -c.rollMax, c.rollMax);
      // nose dives under braking, lifts under throttle
      const pitchT = clamp(-this.smoothAccel * c.pitchPerAccel, c.pitchMin, c.pitchMax);
      this.roll += (rollT - this.roll) * k;
      this.pitch += (pitchT - this.pitch) * k;
      this.model.body.rotation.set(this.pitch, 0, this.roll);
    }
    this.model.setLights(lights);
  }
}
