// Player car view: places the CarModel from the interpolated pose on the track surface (y, grade
// pitch, bank roll, SPEC 6.8) and adds steering, wheel spin, body roll/pitch, brake/reverse lights,
// the drift-button hop, a soft drop shadow and simple mini-turbo sparks at the rear wheels
// (stage colour, additive; replaced by the particle sparks in Phase 3).
import * as THREE from 'three';
import { PALETTE } from '../config/palette';
import { TUNING } from '../config/tuning';
import type { CarState } from '../physics/CarPhysics';
import { clamp, DEG, type Pose2 } from '../physics/math2d';
import { createCarModel, type CarLights, type CarModel } from './car/CarMesh';
import { blobShadowTexture, glowTexture } from './textures';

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
  sparkY: 0.18, // m
  sparkInset: 0.15, // m from the body side
  sparkSize: [0.55, 0.7, 0.8, 0.95], // m per level 0..3
  sparkFlicker: 0.45,
  dustOpacity: 0.5,
};

const SPARK_COLORS = [PALETTE.sparkDust, PALETTE.mt1, PALETTE.mt2, PALETTE.mt3];

export interface CarFx {
  /** Mini-turbo level 0..3 (sparks colour while drifting). */
  mtLevel: number;
}

export class CarView {
  readonly root = new THREE.Group();
  readonly model: CarModel;
  private roll = 0;
  private pitch = 0;
  private lastVF = 0;
  private smoothAccel = 0;
  private sparks: THREE.Sprite[] = [];
  private sparkMat: THREE.SpriteMaterial;
  private seed = 1;

  constructor(debug: boolean) {
    const L = TUNING.CAR_LENGTH;
    const W = TUNING.CAR_WIDTH;
    this.model = createCarModel({ length: L, width: W, wheelbase: TUNING.WHEELBASE, paint: PALETTE.carPaint });
    this.root.add(this.model.root);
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

    this.sparkMat = new THREE.SpriteMaterial({
      map: glowTexture(),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    for (const side of [-1, 1]) {
      const sp = new THREE.Sprite(this.sparkMat);
      sp.position.set(side * (W / 2 - CAR_VIEW.sparkInset), CAR_VIEW.sparkY, -TUNING.WHEELBASE / 2);
      sp.visible = false;
      sp.renderOrder = 2;
      this.sparks.push(sp);
      this.root.add(sp);
    }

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

  /** Clear suspension / spark state (instant retry). */
  reset(forwardSpeed: number): void {
    this.roll = this.pitch = 0;
    this.lastVF = forwardSpeed;
    this.smoothAccel = 0;
    this.model.body.rotation.set(0, 0, 0);
    for (const s of this.sparks) s.visible = false;
  }

  private rand(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /**
   * @param pose interpolated draw pose
   * @param car current physics state (for speed / slip / yaw)
   * @param dt simulation dt of this frame (0 while frozen)
   */
  sync(pose: RenderPose, car: CarState, lights: CarLights, dt: number, fx: CarFx): void {
    const c = CAR_VIEW;
    const hop = car.pressAge < c.hopTime ? c.hopHeight * Math.sin((Math.PI * car.pressAge) / c.hopTime) : 0;
    this.root.position.set(pose.x, pose.y + hop, pose.z);
    this.root.rotation.set(pose.pitch, pose.heading, pose.bank);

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

    // mini-turbo sparks (simple: one flickering additive sprite per rear wheel)
    const on = car.drifting;
    const lv = Math.max(0, Math.min(3, Math.floor(fx.mtLevel)));
    if (on) {
      this.sparkMat.color.set(SPARK_COLORS[lv]);
      this.sparkMat.opacity = lv === 0 ? c.dustOpacity : 1;
    }
    for (const s of this.sparks) {
      s.visible = on;
      if (on && dt > 0) s.scale.setScalar(c.sparkSize[lv] * (1 - c.sparkFlicker / 2 + c.sparkFlicker * this.rand()));
    }
  }
}
