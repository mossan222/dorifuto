// Chase camera (SPEC 5.2 / 5.3): exponential follow, velocity-blended yaw that lags while drifting,
// speed-dependent FOV, sideways shift and slight roll during slides. Snap on retry.
import * as THREE from 'three';
import { CAMERA } from '../config/camera';
import { TUNING } from '../config/tuning';
import type { CarPose } from '../gameplay/ParkingJudge';
import type { CarState } from '../physics/CarPhysics';
import { clamp, DEG, lerp, lerpAngle } from '../physics/math2d';

const tmpTarget = new THREE.Vector3();
const tmpLook = new THREE.Vector3();

export class CameraRig {
  private yaw = 0;
  private pos = new THREE.Vector3();
  private fov: number = CAMERA.chase.fov;
  private roll = 0;
  private lateral = 0;

  constructor(private camera: THREE.PerspectiveCamera) {}

  private computeTarget(pose: CarPose, out: THREE.Vector3): void {
    const o = CAMERA.chase.offset;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const x = o.x + this.lateral;
    out.set(pose.x + x * c + o.z * s, o.y, pose.z - x * s + o.z * c);
  }

  private apply(pose: CarPose): void {
    const ch = CAMERA.chase;
    tmpLook.set(
      pose.x + Math.sin(pose.heading) * ch.lookAhead,
      ch.lookHeight,
      pose.z + Math.cos(pose.heading) * ch.lookAhead,
    );
    this.camera.position.copy(this.pos);
    this.camera.lookAt(tmpLook);
    if (this.roll !== 0) this.camera.rotateZ(this.roll);
    if (Math.abs(this.camera.fov - this.fov) > 1e-3) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Jump to the chase position without interpolation. */
  snap(pose: CarPose): void {
    this.yaw = pose.heading;
    this.roll = 0;
    this.lateral = 0;
    this.fov = CAMERA.chase.fov;
    this.computeTarget(pose, this.pos);
    this.apply(pose);
  }

  update(pose: CarPose, car: CarState, realDt: number): void {
    const ch = CAMERA.chase;
    const speed = Math.hypot(car.vx, car.vz);
    const vF = car.vx * Math.sin(car.heading) + car.vz * Math.cos(car.heading);
    const grip = car.gripBlend;

    // yaw: blend heading with the travel direction (only when clearly moving forward)
    let yawTarget = pose.heading;
    if (vF > 2) {
      const velDir = Math.atan2(car.vx, car.vz);
      yawTarget = lerpAngle(pose.heading, velDir, ch.velocityBlend);
    }
    const yawRate = lerp(ch.yawRateDrift, ch.yawRate, grip);
    this.yaw = lerpAngle(this.yaw, yawTarget, 1 - Math.exp(-yawRate * realDt));

    // sideways shift toward the outside of the slide, roll and FOV
    const k = 1 - Math.exp(-ch.rollRate * realDt);
    const slip = car.drifting ? car.slip : 0;
    this.lateral += (-Math.sin(slip) * ch.lateralDrift - this.lateral) * k;
    const rollT = clamp(slip * ch.rollPerSlip, -ch.rollMax * DEG, ch.rollMax * DEG);
    this.roll += (rollT - this.roll) * k;
    const fovT = ch.fov + ch.fovSpeed * clamp(speed / TUNING.MAX_SPEED_FWD, 0, 1) + (car.drifting ? ch.fovDrift : 0);
    this.fov += (fovT - this.fov) * (1 - Math.exp(-ch.fovRate * realDt));

    this.computeTarget(pose, tmpTarget);
    this.pos.lerp(tmpTarget, 1 - Math.exp(-ch.posRate * realDt));
    this.apply(pose);
  }
}
