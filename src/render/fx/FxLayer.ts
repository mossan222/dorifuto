// Player-car effects (SPEC 6.4 – 6.7): owns the particle pool, drift / contact sparks, afterfire,
// tyre smoke, skid marks and the speed-line overlay; subscribes to the EventBus (bursts, pops,
// retry) and reads the game state once per frame (read-only). Everything but the speed lines
// advances with game time.
import * as THREE from 'three';
import type { BoostSourceId } from '../../config/boost';
import type { EventBus } from '../../core/EventBus';
import type { CarState } from '../../physics/CarPhysics';
import type { CarModel } from '../car/CarMesh';
import type { RenderPose } from '../CarView';
import { Afterfire } from './Afterfire';
import { ContactSparks, type ScrapeInfo } from './ContactSparks';
import { TUNING } from '../../config/tuning';
import { DriftSparks } from './DriftSparks';
import { Particles } from './Particles';
import { SkidMarks } from './SkidMarks';
import { Smoke } from './Smoke';
import { SpeedLines } from './SpeedLines';

export interface FxFrame {
  pose: RenderPose;
  car: CarState;
  /** Mini-turbo level 0..3. */
  mtLevel: number;
  boostEnv: number;
  boostSource: BoostSourceId | null;
  scrape: ScrapeInfo;
  /** Game time of this frame (0 while frozen). */
  dt: number;
  /** Wall-clock time of this frame (speed lines). */
  realDt: number;
  /** Viewport aspect (w / h) and drawing-buffer height (px). */
  aspect: number;
  viewportH: number;
}

export class FxLayer {
  /** World-space effects (add to the scene). The afterfire lives under the car's exhausts. */
  readonly root = new THREE.Group();
  readonly particles = new Particles();
  readonly driftSparks: DriftSparks;
  readonly contactSparks: ContactSparks;
  readonly afterfire: Afterfire;
  readonly smoke = new Smoke();
  readonly skidMarks = new SkidMarks();
  /** Full-screen overlay: hand to Renderer.overlay. */
  readonly speedLines = new SpeedLines();
  /** Rear wheel contact points [x, y, z] × 2 (left, right). */
  private readonly wheels = new Float32Array(6);

  constructor(bus: EventBus, car: CarModel) {
    this.driftSparks = new DriftSparks(this.particles);
    this.contactSparks = new ContactSparks(this.particles);
    this.afterfire = new Afterfire(car.exhausts);
    this.root.add(this.skidMarks.mesh, this.smoke.points, this.particles.mesh, this.driftSparks.root);

    bus.on('driftLevel', (e) => this.driftSparks.levelUp(e.level));
    bus.on('contact', (e) => {
      if (e.kind === 'traffic') this.contactSparks.traffic(e.x, e.y, e.z);
    });
    bus.on('boost', (e) => {
      this.afterfire.fire(e.source);
      this.speedLines.kick();
    });
    bus.on('retry', () => this.reset());
  }

  reset(): void {
    this.particles.clear();
    this.driftSparks.reset();
    this.contactSparks.reset();
    this.afterfire.reset();
    this.smoke.clear();
    this.skidMarks.clear();
    this.speedLines.reset();
  }

  /** Rear wheel contact points on the road (bank / grade included). */
  private rearWheels(pose: RenderPose): Float32Array {
    const lz = -TUNING.WHEELBASE / 2;
    const sin = Math.sin(pose.heading);
    const cos = Math.cos(pose.heading);
    const lxs = TUNING.CAR_WIDTH / 2 - 0.15;
    for (let w = 0; w < 2; w++) {
      const lx = w === 0 ? lxs : -lxs; // car-local +X = left
      this.wheels[w * 3] = pose.x + lx * cos + lz * sin;
      this.wheels[w * 3 + 1] = pose.y + lx * Math.sin(pose.bank) - lz * Math.sin(pose.pitch);
      this.wheels[w * 3 + 2] = pose.z - lx * sin + lz * cos;
    }
    return this.wheels;
  }

  update(f: FxFrame): void {
    this.driftSparks.update(f.pose, f.car, f.mtLevel, f.dt);
    this.contactSparks.update(f.pose, f.car, f.scrape, f.dt);
    this.particles.update(f.dt);
    this.afterfire.update(f.boostEnv, f.boostSource, f.dt);

    const car = f.car;
    const wheels = this.rearWheels(f.pose);
    const speed = Math.hypot(car.vx, car.vz);
    const smokeOn = car.drifting;
    this.smoke.update(smokeOn, wheels, car.vx, car.vz, f.dt, f.viewportH);
    if (f.dt > 0) {
      const skid = car.drifting && speed > 1;
      this.skidMarks.update(skid, wheels, skid ? car.vx / speed : 0, skid ? car.vz / speed : 0);
    }
    this.speedLines.update(speed, f.boostEnv, f.realDt, f.aspect);
  }
}
