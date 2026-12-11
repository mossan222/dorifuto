// Player-car effects (SPEC 6.5 / 6.6): owns the particle pool, drift / contact sparks and the
// afterfire, subscribes to the EventBus (bursts, pops, retry) and reads the game state once per
// frame (read-only). Everything advances with game time.
import * as THREE from 'three';
import type { BoostSourceId } from '../../config/boost';
import type { EventBus } from '../../core/EventBus';
import type { CarState } from '../../physics/CarPhysics';
import type { CarModel } from '../car/CarMesh';
import type { RenderPose } from '../CarView';
import { Afterfire } from './Afterfire';
import { ContactSparks, type ScrapeInfo } from './ContactSparks';
import { DriftSparks } from './DriftSparks';
import { Particles } from './Particles';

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
}

export class FxLayer {
  /** World-space effects (add to the scene). The afterfire lives under the car's exhausts. */
  readonly root = new THREE.Group();
  readonly particles = new Particles();
  readonly driftSparks: DriftSparks;
  readonly contactSparks: ContactSparks;
  readonly afterfire: Afterfire;

  constructor(bus: EventBus, car: CarModel) {
    this.driftSparks = new DriftSparks(this.particles);
    this.contactSparks = new ContactSparks(this.particles);
    this.afterfire = new Afterfire(car.exhausts);
    this.root.add(this.particles.mesh, this.driftSparks.root);

    bus.on('driftLevel', (e) => this.driftSparks.levelUp(e.level));
    bus.on('contact', (e) => {
      if (e.kind === 'traffic') this.contactSparks.traffic(e.x, e.y, e.z);
    });
    bus.on('boost', (e) => this.afterfire.fire(e.source));
    bus.on('retry', () => this.reset());
  }

  reset(): void {
    this.particles.clear();
    this.driftSparks.reset();
    this.contactSparks.reset();
    this.afterfire.reset();
  }

  update(f: FxFrame): void {
    this.driftSparks.update(f.pose, f.car, f.mtLevel, f.dt);
    this.contactSparks.update(f.pose, f.car, f.scrape, f.dt);
    this.particles.update(f.dt);
    this.afterfire.update(f.boostEnv, f.boostSource, f.dt);
  }
}
