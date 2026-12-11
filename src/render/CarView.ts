// Player car view: places the CarModel from the interpolated pose on the track surface (y, grade
// pitch, bank roll, SPEC 6.8) and adds steering, wheel spin, body roll/pitch, brake/reverse lights,
// the drift-button hop and a soft drop shadow; v1.1 jumps: nose-up take-off, pitch following the flight
// path and a suspension sink on landing (SPEC 11.2). Sparks / afterfire: render/fx (SPEC 6.5 / 6.6).
import * as THREE from 'three';
import { JUMP, JUMP_VIEW } from '../config/jump';
import { PALETTE } from '../config/palette';
import { TUNING } from '../config/tuning';
import type { CarState } from '../physics/CarPhysics';
import { clamp, DEG, type Pose2 } from '../physics/math2d';
import { createCarModel, type CarLights, type CarModel } from './car/CarMesh';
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

export class CarView {
  readonly root = new THREE.Group();
  readonly model: CarModel;
  private roll = 0;
  private pitch = 0;
  private lastVF = 0;
  private smoothAccel = 0;
  /** Jump pitch (rotation.x, added to the track pitch) and the landing sink timer. */
  private airPitch = 0;
  private sinkLeft = 0;
  private sinkDepth = 0;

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
    const hop = car.pressAge < c.hopTime ? c.hopHeight * Math.sin((Math.PI * car.pressAge) / c.hopTime) : 0;
    if (dt > 0) {
      const target = air?.airborne ? -Math.atan2(air.vy, Math.max(1, Math.hypot(car.vx, car.vz))) * JUMP.JUMP_PITCH_GAIN : 0;
      this.airPitch += (target - this.airPitch) * (1 - Math.exp(-JUMP_VIEW.PITCH_RATE * dt));
      this.sinkLeft = Math.max(0, this.sinkLeft - dt);
    }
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
