// Contact sparks (SPEC 6.6): a 30-particle burst at the contact point of a traffic hit, and a
// steady stream from the two car corners on the wall side while scraping. Yellow → orange.
import * as THREE from 'three';
import { CONTACT_SPARKS } from '../../config/fx';
import { TUNING } from '../../config/tuning';
import type { CarState } from '../../physics/CarPhysics';
import type { RenderPose } from '../CarView';
import type { Particles } from './Particles';

const C0 = new THREE.Color(CONTACT_SPARKS.COLOR_START);
const C1 = new THREE.Color(CONTACT_SPARKS.COLOR_END);
const MAX_PENDING = 8;
const CORNERS_X = [1, 1, -1, -1];
const CORNERS_Z = [1, -1, 1, -1];

const rand = (a: number, b: number) => a + (b - a) * Math.random();

/** Wall scraping state for this frame. */
export interface ScrapeInfo {
  on: boolean;
  /** Unit vector (world x / z) pointing from the car toward the wall. */
  nx: number;
  nz: number;
}

export class ContactSparks {
  private pending = new Float32Array(MAX_PENDING * 3);
  private pendingCount = 0;
  private acc = 0;
  private cornerIdx = [0, 0];

  constructor(private particles: Particles) {}

  /** Traffic contact at world (x, y = road height, z): burst on the next update. */
  traffic(x: number, y: number, z: number): void {
    if (this.pendingCount >= MAX_PENDING) return;
    const k = this.pendingCount++ * 3;
    this.pending[k] = x;
    this.pending[k + 1] = y;
    this.pending[k + 2] = z;
  }

  reset(): void {
    this.pendingCount = 0;
    this.acc = 0;
  }

  /** @param dt game time of this frame (0 while frozen) */
  update(pose: RenderPose, car: CarState, scrape: ScrapeInfo, dt: number): void {
    const c = CONTACT_SPARKS;
    for (let p = 0; p < this.pendingCount; p++) {
      const k = p * 3;
      for (let i = 0; i < c.TRAFFIC_BURST; i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(0.3, 1) * c.TRAFFIC_SPEED;
        this.particles.emit(
          this.pending[k],
          this.pending[k + 1] + c.TRAFFIC_Y,
          this.pending[k + 2],
          car.vx * c.TRAFFIC_CAR_VEL + Math.cos(a) * sp,
          rand(1, 5),
          car.vz * c.TRAFFIC_CAR_VEL + Math.sin(a) * sp,
          rand(c.LIFE_MIN, c.LIFE_MAX),
          c.GRAVITY,
          C0,
          C1,
        );
      }
    }
    this.pendingCount = 0;

    if (!scrape.on || dt <= 0) {
      this.acc = 0;
      return;
    }
    // the two body corners furthest toward the wall
    const sin = Math.sin(pose.heading);
    const cos = Math.cos(pose.heading);
    const hw = TUNING.CAR_WIDTH / 2;
    const hl = TUNING.CAR_LENGTH / 2;
    let best = -Infinity;
    let second = -Infinity;
    for (let i = 0; i < 4; i++) {
      const x = CORNERS_X[i] * hw;
      const z = CORNERS_Z[i] * hl;
      const toward = (x * cos + z * sin) * scrape.nx + (-x * sin + z * cos) * scrape.nz;
      if (toward > best) {
        second = best;
        this.cornerIdx[1] = this.cornerIdx[0];
        best = toward;
        this.cornerIdx[0] = i;
      } else if (toward > second) {
        second = toward;
        this.cornerIdx[1] = i;
      }
    }
    this.acc += c.SCRAPE_RATE * dt;
    let n = 0;
    while (this.acc >= 1) {
      this.acc -= 1;
      const i = this.cornerIdx[n++ & 1];
      const x = CORNERS_X[i] * hw;
      const z = CORNERS_Z[i] * hl;
      const back = rand(0, dt);
      const out = rand(0, c.SCRAPE_OUT);
      const j = c.SCRAPE_JITTER;
      this.particles.emit(
        pose.x + x * cos + z * sin - car.vx * back,
        pose.y + c.SCRAPE_Y,
        pose.z - x * sin + z * cos - car.vz * back,
        car.vx * c.SCRAPE_TANGENT + scrape.nx * out + rand(-j, j),
        rand(c.SCRAPE_UP_MIN, c.SCRAPE_UP_MAX),
        car.vz * c.SCRAPE_TANGENT + scrape.nz * out + rand(-j, j),
        rand(c.LIFE_MIN, c.LIFE_MAX),
        c.GRAVITY,
        C0,
        C1,
      );
    }
  }
}
