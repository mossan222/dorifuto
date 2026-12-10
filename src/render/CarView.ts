// Player car view: places the CarModel from the interpolated physics pose and adds
// steering, wheel spin, body roll/pitch, brake/reverse lights and a soft drop shadow.
import * as THREE from 'three';
import { PALETTE } from '../config/palette';
import { TUNING } from '../config/tuning';
import type { CarPose } from '../gameplay/ParkingJudge';
import type { CarState } from '../physics/CarPhysics';
import { clamp, DEG } from '../physics/math2d';
import { createCarModel, type CarLights, type CarModel } from './car/CarMesh';
import { blobShadowTexture } from './textures';

export const CAR_VIEW = {
  rollPerLatAccel: 0.006, // rad per m/s²
  rollPerSlip: 0.07, // rad per rad of slip while drifting
  rollMax: 0.1,
  pitchPerAccel: 0.0035, // rad per m/s²
  pitchMin: -0.04,
  pitchMax: 0.06,
  suspensionRate: 8, // 1/s
};

export class CarView {
  readonly root = new THREE.Group();
  readonly model: CarModel;
  private roll = 0;
  private pitch = 0;
  private lastVF = 0;
  private smoothAccel = 0;

  constructor(debug: boolean) {
    const L = TUNING.CAR_LENGTH;
    const W = TUNING.CAR_WIDTH;
    this.model = createCarModel({ length: L, width: W, wheelbase: TUNING.WHEELBASE, paint: PALETTE.carPaint });
    this.root.add(this.model.root);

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
      // judge footprint outline (SPEC 3.5 car polygon)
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
    this.model.body.rotation.set(0, 0, 0);
  }

  /**
   * @param pose interpolated pose
   * @param car current physics state (for speed / slip / yaw)
   * @param dt simulation dt of this frame (0 while frozen)
   */
  sync(pose: CarPose, car: CarState, lights: CarLights, dt: number): void {
    this.root.position.set(pose.x, 0, pose.z);
    this.root.rotation.y = pose.heading;

    const vF = car.vx * Math.sin(car.heading) + car.vz * Math.cos(car.heading);
    const steerAngle = -car.steer * TUNING.STEER_MAX_LOW * DEG;
    for (const w of this.model.wheels) {
      if (w.front) w.pivot.rotation.y = steerAngle;
      w.spin.rotation.x += (vF * dt) / w.radius;
    }

    if (dt > 0) {
      const c = CAR_VIEW;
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
