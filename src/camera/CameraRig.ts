// Chase camera (SPEC 6.1 / 6.2): exponential follow in x/y/z, velocity-blended yaw that lags while
// drifting, sideways shift and roll during slides, part of the road bank, speed / boost FOV and a
// minimum clearance above the road surface under the camera (touge: the terrain around it and under the
// sight line to the car too), FOV kick on boosts, boost dolly and
// trauma shake (SPEC 6.3). v1.1: damage / crash / landing shake, a floaty height follow and +FOV in the
// air (SPEC 11.2); v1.3: a pull-back / rise / +FOV over a gap jump, no slow motion (SPEC 13.4). Snap on
// retry (also clears kick / dolly / shake).
import * as THREE from 'three';
import { CAMERA } from '../config/camera';
import { SHAKE } from '../config/fx';
import { GAP, JUMP, JUMP_VIEW } from '../config/jump';
import type { EventBus } from '../core/EventBus';
import type { CarState } from '../physics/CarPhysics';
import { clamp, clamp01, DEG, lerp, lerpAngle } from '../physics/math2d';
import type { RenderPose } from '../render/CarView';
import { clearCamera } from './cameraClearance';
import { Shake } from './Shake';

const tmpTarget = new THREE.Vector3();
const tmpLook = new THREE.Vector3();

/** Road surface height under (x, z), or null when off the deck. */
export type SurfaceFn = (x: number, z: number) => number | null;

export interface CameraFx {
  boostEnv: number;
  /** Scraping a wall (shake floor). */
  scraping?: boolean;
  /** In the air (SPEC 11.2): slower height follow, +FOV. */
  airborne?: boolean;
  /** Flying a gap jump (SPEC 13.4): pull back, rise and widen the FOV. */
  gap?: boolean;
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
  /** FOV kick (deg) added by boost events, decays with kickTau. */
  private kickFov = 0;
  /** Boost envelope used for the dolly (0..1). */
  private dolly = 0;
  /** Gap-flight envelope 0..1 (in over GAP_CAM_IN, out over GAP_CAM_OUT). */
  private gapEnv = 0;
  readonly shake = new Shake();
  /** User settings (SPEC 5.6): shake amount 0..1 and the speed / boost / drift FOV effects. */
  private shakeK = 1;
  private fovOn = true;
  /** Scale of the speed rumble / scrape shake floors (lowered while the cockpit view is shown; 1 = chase). */
  floorScale = 1;

  /** Shake amount 0..1 (0 = the camera never shakes; trauma is still tracked for the debug view). */
  get shakeScale(): number {
    return this.shakeK;
  }

  set shakeScale(v: number) {
    this.shakeK = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  }

  /**
   * FOV effects on / off (SPEC 5.6 / 13.10): off = FOV fixed at base and no camera pull either (boost
   * dolly, gap-flight pull-back / rise). Turning it off takes effect at once (no ease back).
   */
  get fovFx(): boolean {
    return this.fovOn;
  }

  set fovFx(on: boolean) {
    if (on === this.fovOn) return;
    this.fovOn = on;
    if (!on) {
      this.fov = CAMERA.fov.base;
      this.kickFov = 0;
      this.dolly = 0;
      this.gapEnv = 0;
      if (Math.abs(this.camera.fov - this.fov) > 1e-3) {
        this.camera.fov = this.fov;
        this.camera.updateProjectionMatrix();
      }
    }
  }
  /** v1.1 course-out (SPEC 11.3): the camera stops where it is and watches the car. */
  private frozen = false;
  private frozenTime = 0;
  private readonly frozenLook = new THREE.Vector3();

  constructor(private camera: THREE.PerspectiveCamera) {}

  private computeTarget(pose: RenderPose, out: THREE.Vector3): void {
    const o = CAMERA.chase.offset;
    const dl = CAMERA.dolly;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const x = o.x + this.lateral;
    const z = o.z - dl.back * this.dolly - GAP.GAP_CAM_PULLBACK * this.gapEnv;
    const y = o.y - dl.drop * this.dolly + GAP.GAP_CAM_RISE * this.gapEnv;
    out.set(pose.x + x * c + z * s, pose.y + y, pose.z - x * s + z * c);
  }

  /** Road clearance under the camera; touge: also the ground around it and under the sight line to the car. */
  private clearance(pose: RenderPose, surface: SurfaceFn | null, ground: SurfaceFn | null): void {
    clearCamera(this.pos, pose, surface, ground, CAMERA.chase.minClearance);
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
    const sh = this.shake;
    const k = this.shakeScale;
    if (sh.trauma > 0 && k > 0) {
      this.camera.translateX(sh.offset.x * k).translateY(sh.offset.y * k).translateZ(sh.offset.z * k);
      this.camera.rotateX(sh.rot.x * k).rotateY(sh.rot.y * k).rotateZ(sh.rot.z * k);
    }
    if (Math.abs(this.camera.fov - this.fov) > 1e-3) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Course-out: stop following, keep looking at the car for FREEZE_LOOK_TIME (then hold). Cleared by snap. */
  freeze(): void {
    this.frozen = true;
    this.frozenTime = 0;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  /** Jump to the chase position without interpolation. */
  snap(pose: RenderPose, surface: SurfaceFn | null = null, ground: SurfaceFn | null = null): void {
    this.frozen = false;
    this.yaw = pose.heading;
    this.roll = -pose.bank * CAMERA.chase.bankFollow;
    this.lateral = 0;
    this.slide = 0;
    this.travelYaw = pose.heading;
    this.fov = CAMERA.fov.base;
    this.lookAhead = CAMERA.chase.lookAheadBase;
    this.kickFov = 0;
    this.dolly = 0;
    this.gapEnv = 0;
    this.shake.reset();
    this.computeTarget(pose, this.pos);
    this.clearance(pose, surface, ground);
    this.apply(pose);
  }

  /** React to game events: shake on contacts / boosts, FOV kick on boosts (SPEC 6.2 / 6.3). */
  subscribe(bus: EventBus): void {
    const sh = this.shake;
    bus.on('contact', (e) => {
      if (e.kind === 'traffic') sh.add(SHAKE.TRAFFIC_BASE + SHAKE.TRAFFIC_SEV * e.sev);
      else sh.add(SHAKE.WALL_BASE + SHAKE.WALL_SEV * e.sev);
    });
    bus.on('damage', () => sh.add(SHAKE.DAMAGE));
    bus.on('crash', () => sh.add(SHAKE.CRASH));
    bus.on('courseOut', (e) => sh.add(e.kind === 'breach' ? SHAKE.BREACH : SHAKE.COURSE_OUT));
    bus.on('land', (e) => sh.add(SHAKE.LAND_BASE + SHAKE.LAND_SEV * e.sev));
    bus.on('boost', (e) => {
      this.kick(e.source);
      if (e.source === 'gate') sh.add(SHAKE.GATE);
      else if (e.source === 'mt3') sh.add(SHAKE.MT3);
      else if (e.source === 'mt2') sh.add(SHAKE.MT2);
    });
  }

  /** FOV kick for a boost event (SPEC 6.2 KICK[source]). */
  kick(source: string): void {
    this.kickFov += CAMERA.fov.kick[source] ?? 0;
  }

  /** Current FOV (deg) and kick (deg), for the debug overlay / tests. */
  get fovNow(): number {
    return this.fov;
  }

  get fovKick(): number {
    return this.kickFov;
  }

  update(pose: RenderPose, car: CarState, realDt: number, fx: CameraFx, surface: SurfaceFn | null = null, ground: SurfaceFn | null = null): void {
    const ch = CAMERA.chase;
    if (this.frozen) {
      this.frozenTime += realDt;
      if (this.frozenTime <= CAMERA.FREEZE_LOOK_TIME) this.frozenLook.set(pose.x, pose.y + 0.5, pose.z);
      this.shake.update(realDt);
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.frozenLook);
      const sh = this.shake;
      const k = this.shakeScale;
      if (sh.trauma > 0 && k > 0) {
        this.camera.translateX(sh.offset.x * k).translateY(sh.offset.y * k).translateZ(sh.offset.z * k);
        this.camera.rotateX(sh.rot.x * k).rotateY(sh.rot.y * k).rotateZ(sh.rot.z * k);
      }
      return;
    }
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

    // FOV: speed, boost, drift, kick (SPEC 6.2); the dolly follows the boost envelope
    const f = CAMERA.fov;
    this.kickFov *= Math.exp(-realDt / f.kickTau);
    this.gapEnv = fx.gap && this.fovOn ? Math.min(1, this.gapEnv + realDt / GAP.GAP_CAM_IN) : Math.max(0, this.gapEnv - realDt / GAP.GAP_CAM_OUT);
    if (!this.fovOn) this.kickFov = 0;
    const fovT = !this.fovOn
      ? f.base
      : f.base +
      f.speed * clamp01((speed - f.speedFrom) / (f.speedTo - f.speedFrom)) +
      f.boost * fx.boostEnv +
      (car.drifting ? f.drift : 0) +
      (fx.airborne ? JUMP_VIEW.CAM_FOV : 0) +
      GAP.GAP_CAM_FOV * this.gapEnv +
      this.kickFov;
    this.dolly = this.fovOn ? fx.boostEnv : 0;
    this.fov += (Math.min(fovT, f.max) - this.fov) * (1 - Math.exp(-f.rate * realDt));
    this.lookAhead = ch.lookAheadBase + ch.lookAheadPerSpeed * speed;

    this.computeTarget(pose, tmpTarget);
    const y0 = this.pos.y;
    this.pos.lerp(tmpTarget, 1 - Math.exp(-ch.posRate * realDt));
    if (fx.airborne) this.pos.y = y0 + (tmpTarget.y - y0) * (1 - Math.exp(-JUMP.JUMP_CAM_Y_RATE * realDt));
    this.clearance(pose, surface, ground);
    this.shake.floor(this.shake.speedFloor(speed) * this.floorScale);
    if (fx.scraping) this.shake.floor(SHAKE.SCRAPE_FLOOR * this.floorScale);
    this.shake.update(realDt);
    this.apply(pose);
  }
}
