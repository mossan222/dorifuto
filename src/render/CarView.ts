// Car visual (Phase 1: simple primitives) with interpolation from physics state.
import * as THREE from 'three';
import { TUNING } from '../config/tuning';
import type { CarPose } from '../gameplay/ParkingJudge';
import { DEG } from '../physics/math2d';

const WHEEL_R = 0.34;

export class CarView {
  readonly root = new THREE.Group();
  private frontWheels: THREE.Object3D[] = [];
  private wheels: THREE.Mesh[] = [];
  private wheelSpin = 0;

  constructor(debug: boolean) {
    const L = TUNING.CAR_LENGTH;
    const W = TUNING.CAR_WIDTH;
    const flat = (color: string) => new THREE.MeshLambertMaterial({ color, flatShading: true });

    const body = new THREE.Mesh(new THREE.BoxGeometry(W, 0.6, L), flat('#ff5a4e'));
    body.position.y = 0.55;
    this.root.add(body);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(W * 0.86, 0.5, L * 0.48), flat('#2d3a4a'));
    cabin.position.set(0, 1.1, -0.25);
    this.root.add(cabin);

    const lightMat = new THREE.MeshBasicMaterial({ color: '#fff7c2' });
    for (const sx of [-1, 1]) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.05), lightMat);
      head.position.set(sx * (W / 2 - 0.3), 0.62, L / 2 + 0.01);
      this.root.add(head);
    }

    const wheelGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.26, 10);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = flat('#22252b');
    const axle = TUNING.WHEELBASE / 2;
    for (const [sx, sz] of [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * (W / 2 - 0.12), WHEEL_R, sz * axle);
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      pivot.add(wheel);
      this.root.add(pivot);
      this.wheels.push(wheel);
      if (sz > 0) this.frontWheels.push(pivot);
    }

    if (debug) {
      // judge footprint outline (SPEC 3.5 car polygon)
      const pts = [
        new THREE.Vector3(W / 2, 0.03, L / 2),
        new THREE.Vector3(-W / 2, 0.03, L / 2),
        new THREE.Vector3(-W / 2, 0.03, -L / 2),
        new THREE.Vector3(W / 2, 0.03, -L / 2),
      ];
      const outline = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: '#ff00aa' }),
      );
      this.root.add(outline);
    }
  }

  /** Apply interpolated pose. `forwardSpeed` and `dt` drive wheel spin. */
  sync(pose: CarPose, steer: number, forwardSpeed: number, dt: number): void {
    this.root.position.set(pose.x, 0, pose.z);
    this.root.rotation.y = pose.heading;
    const steerAngle = -steer * TUNING.STEER_MAX_LOW * DEG;
    for (const w of this.frontWheels) w.rotation.y = steerAngle;
    this.wheelSpin += (forwardSpeed * dt) / WHEEL_R;
    for (const w of this.wheels) w.rotation.x = this.wheelSpin;
  }
}
