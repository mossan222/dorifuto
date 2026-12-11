// White smoke from the bonnet while the car is damaged (HP below max, SPEC 11.1): two emitter points
// either side of the bonnet, #e8e8e8 α0.45, 12 puffs/s, 0.8 s, rising 1.2 m/s. Game time, cleared on
// retry. Reuses the tyre-smoke Points renderer with its own parameters.
import { DAMAGE_SMOKE } from '../../config/fx';
import type { RenderPose } from '../CarView';
import { Smoke } from './Smoke';

export class DamageSmoke {
  readonly smoke = new Smoke(DAMAGE_SMOKE);
  private readonly pts = new Float32Array(6);

  get count(): number {
    return this.smoke.count;
  }

  clear(): void {
    this.smoke.clear();
  }

  /** @param on emitting (damaged); dt game time */
  update(on: boolean, pose: RenderPose, vx: number, vz: number, dt: number, viewportH: number): void {
    const c = DAMAGE_SMOKE;
    const sin = Math.sin(pose.heading);
    const cos = Math.cos(pose.heading);
    for (let k = 0; k < 2; k++) {
      const lx = k === 0 ? c.BONNET_X : -c.BONNET_X; // car-local +X = left
      this.pts[k * 3] = pose.x + lx * cos + c.BONNET_Z * sin;
      this.pts[k * 3 + 1] = pose.y + c.BONNET_Y;
      this.pts[k * 3 + 2] = pose.z - lx * sin + c.BONNET_Z * cos;
    }
    this.smoke.update(on, this.pts, vx, vz, dt, viewportH);
  }
}
