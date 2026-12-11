// Chase camera (SPEC 6.1 / 6.2): exponential follow in x/y/z, velocity-blended yaw that lags while
// drifting, sideways shift and roll during slides, part of the road bank, speed / boost FOV and a
// minimum clearance above the road surface under the camera. Snap on retry.
import * as THREE from 'three';
import { CAMERA } from '../config/camera';
import type { CarState } from '../physics/CarPhysics';
import { clamp, clamp01, DEG, lerp, lerpAngle } from '../physics/math2d';
import type { RenderPose } from '../render/CarView';

const tmpTarget = new THREE.Vector3();
const tmpLook = new THREE.Vector3();

/** Road surface height under (x, z), or null when off the deck. */
export type SurfaceFn = (x: number, z: number) => number | null;

export interface CameraFx {
  boostEnv: number;
}

export class CameraRig {
  private yaw = 0;
  private pos = new THREE.Vector3();
  private fov: number = CAMERA.fov.base;
  private roll = 0;
  private lateral = 0;
  /** 0 = grip, 1 = full sideways slide (blends camera yaw / look direction toward travel). */
  private slide = 0;
  private travelYaw = 0;
  private lookAhead: number = CAMERA.chase.lookAheadBase;

  constructor(private camera: THREE.PerspectiveCamera) {}

  private computeTarget(pose: RenderPose, out: THREE.Vector3): void {
    const o = CAMERA.chase.offset;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const x = o.x + this.lateral;
    out.set(pose.x + x * c + o.z * s, pose.y + o.y, pose.z - x * s + o.z * c);
  }

  private clearance(surface: SurfaceFn | null): void {
    if (!surface) return;
    const y = surface(this.pos.x, this.pos.z);
    if (y !== null) this.pos.y = Math.max(this.pos.y, y + CAMERA.chase.minClearance);
  }

  private apply(pose: RenderPose): void {
    const ch = CAMERA.chase;
    // look ahead of the nose; during a big slide, ahead along the camera yaw (travel direction)
    const lookYaw = lerpAngle(pose.heading, this.yaw, this.slide);
    tmpLook.set(
      pose.x + Math.sin(lookYaw) * this.lookAhead,
      pose.y + ch.lookHeight,
      pose.z + Math.cos(lookYaw) * this.lookAhead,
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
  snap(pose: RenderPose, surface: SurfaceFn | null = null): void {
    this.yaw = pose.heading;
    this.roll = -pose.bank * CAMERA.chase.bankFollow;
    this.lateral = 0;
    this.slide = 0;
    this.travelYaw = pose.heading;
    this.fov = CAMERA.fov.base;
    this.lookAhead = CAMERA.chase.lookAheadBase;
    this.computeTarget(pose, this.pos);
    this.clearance(surface);
    this.apply(pose);
  }

  update(pose: RenderPose, car: CarState, realDt: number, fx: CameraFx, surface: SurfaceFn | null = null): void {
    const ch = CAMERA.chase;
    const speed = Math.hypot(car.vx, car.vz);
    const vF = car.vx * Math.sin(car.heading) + car.vz * Math.cos(car.heading);
    const grip = car.gripBlend;

    // yaw: blend heading with the travel direction; a big slide raises the blend. Below slideMinSpeed
    // (and when reversing) the blend and travel direction are held so the camera does not swing.
    if (speed > ch.slideMinSpeed && !car.reverseEngaged) {
      const vL = -car.vx * Math.cos(car.heading) + car.vz * Math.sin(car.heading);
      const travelAngle = Math.atan2(Math.abs(vL), vF); // 0 = straight ahead … π = backwards
      const slideT = clamp(travelAngle / (ch.slideSlip * DEG), 0, 1);
      this.slide += (slideT - this.slide) * (1 - Math.exp(-ch.rollRate * realDt));
      this.travelYaw = Math.atan2(car.vx, car.vz);
    }
    let yawTarget = pose.heading;
    if (vF > 2 || this.slide > 0.01) {
      yawTarget = lerpAngle(pose.heading, this.travelYaw, lerp(ch.velocityBlend, ch.slideVelocityBlend, this.slide));
    }
    const yawRate = lerp(ch.yawRateDrift, ch.yawRate, grip);
    this.yaw = lerpAngle(this.yaw, yawTarget, 1 - Math.exp(-yawRate * realDt));

    // sideways shift toward the outside of the slide, roll (slide + part of the road bank)
    const k = 1 - Math.exp(-ch.rollRate * realDt);
    const slip = car.drifting ? car.slip : 0;
    this.lateral += (-Math.sin(slip) * ch.lateralDrift - this.lateral) * k;
    const rollT = clamp(slip * ch.rollPerSlip, -ch.rollMax * DEG, ch.rollMax * DEG) - pose.bank * ch.bankFollow;
    this.roll += (rollT - this.roll) * k;

    // FOV: speed, boost, drift (kick / dolly: Phase 3)
    const f = CAMERA.fov;
    const fovT =
      f.base +
      f.speed * clamp01((speed - f.speedFrom) / (f.speedTo - f.speedFrom)) +
      f.boost * fx.boostEnv +
      (car.drifting ? f.drift : 0);
    this.fov += (Math.min(fovT, f.max) - this.fov) * (1 - Math.exp(-f.rate * realDt));
    this.lookAhead = ch.lookAheadBase + ch.lookAheadPerSpeed * speed;

    this.computeTarget(pose, tmpTarget);
    this.pos.lerp(tmpTarget, 1 - Math.exp(-ch.posRate * realDt));
    this.clearance(surface);
    this.apply(pose);
  }
}
