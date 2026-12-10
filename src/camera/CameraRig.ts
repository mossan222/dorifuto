// Chase camera (SPEC 5.2, Phase 1 subset: fixed offset + exponential follow, snap on retry).
import * as THREE from 'three';
import { CAMERA } from '../config/camera';
import type { CarPose } from '../gameplay/ParkingJudge';
import { lerpAngle } from '../physics/math2d';

const tmpTarget = new THREE.Vector3();
const tmpLook = new THREE.Vector3();

export class CameraRig {
  private yaw = 0;
  private pos = new THREE.Vector3();

  constructor(private camera: THREE.PerspectiveCamera) {}

  private computeTarget(pose: CarPose, yaw: number, out: THREE.Vector3): void {
    const o = CAMERA.chase.offset;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    out.set(pose.x + o.x * c + o.z * s, o.y, pose.z - o.x * s + o.z * c);
  }

  private look(pose: CarPose): void {
    const ch = CAMERA.chase;
    tmpLook.set(
      pose.x + Math.sin(pose.heading) * ch.lookAhead,
      ch.lookHeight,
      pose.z + Math.cos(pose.heading) * ch.lookAhead,
    );
    this.camera.position.copy(this.pos);
    this.camera.lookAt(tmpLook);
  }

  /** Jump to the chase position without interpolation. */
  snap(pose: CarPose): void {
    this.yaw = pose.heading;
    this.computeTarget(pose, this.yaw, this.pos);
    if (this.camera.fov !== CAMERA.chase.fov) {
      this.camera.fov = CAMERA.chase.fov;
      this.camera.updateProjectionMatrix();
    }
    this.look(pose);
  }

  update(pose: CarPose, realDt: number): void {
    const ch = CAMERA.chase;
    this.yaw = lerpAngle(this.yaw, pose.heading, 1 - Math.exp(-ch.yawRate * realDt));
    this.computeTarget(pose, this.yaw, tmpTarget);
    this.pos.lerp(tmpTarget, 1 - Math.exp(-ch.posRate * realDt));
    this.look(pose);
  }
}
