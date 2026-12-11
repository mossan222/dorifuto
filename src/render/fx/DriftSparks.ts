// Drift sparks at the rear wheels (SPEC 6.6): Lv0 dust → blue → orange → purple, emitted into the
// shared particle pool while drifting; a level up adds a 40-particle burst and a ring flash at each
// rear wheel. Replaces the simple sprite sparks of 1-14.
import * as THREE from 'three';
import { DRIFT_SPARKS } from '../../config/fx';
import { PALETTE } from '../../config/palette';
import { TUNING } from '../../config/tuning';
import type { CarState } from '../../physics/CarPhysics';
import type { RenderPose } from '../CarView';
import type { Particles } from './Particles';

const LEVEL_COLORS = [PALETTE.sparkDust, PALETTE.mt1, PALETTE.mt2, PALETTE.mt3].map((c) => new THREE.Color(c));
const SIDES = [1, -1] as const; // car-local +X = left
const RINGS = 4;

interface Ring {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  side: number;
  age: number;
}

const rand = (a: number, b: number) => a + (b - a) * Math.random();

export class DriftSparks {
  /** Ring flashes (add to the scene). */
  readonly root = new THREE.Group();
  private acc = [0, 0];
  private pendingBurst = 0;
  private rings: Ring[] = [];
  private nextRing = 0;

  constructor(private particles: Particles) {
    const c = DRIFT_SPARKS;
    const geo = new THREE.RingGeometry(1 - c.RING_WIDTH, 1, 40).rotateX(-Math.PI / 2);
    for (let i = 0; i < RINGS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.root.add(mesh);
      this.rings.push({ mesh, mat, side: 1, age: c.RING_TIME });
    }
  }

  /** Level up (driftLevel event): burst + ring flash on the next update. */
  levelUp(level: number): void {
    this.pendingBurst = Math.max(this.pendingBurst, level);
  }

  reset(): void {
    this.acc[0] = this.acc[1] = 0;
    this.pendingBurst = 0;
    for (const r of this.rings) {
      r.age = DRIFT_SPARKS.RING_TIME;
      r.mesh.visible = false;
    }
  }

  /**
   * @param mtLevel mini-turbo level 0..3
   * @param dt game time of this frame (0 while frozen)
   */
  update(pose: RenderPose, car: CarState, mtLevel: number, dt: number): void {
    const c = DRIFT_SPARKS;
    const sin = Math.sin(pose.heading);
    const cos = Math.cos(pose.heading);
    const lx = TUNING.CAR_WIDTH / 2 - c.INSET;
    const lz = -TUNING.WHEELBASE / 2;
    const y = pose.y + c.Y;

    if (this.pendingBurst > 0) {
      const lv = this.pendingBurst;
      this.pendingBurst = 0;
      const color = LEVEL_COLORS[lv];
      for (let k = 0; k < c.BURST; k++) {
        const side = SIDES[k & 1];
        this.spawn(pose, car, side * lx, lz, y, sin, cos, color, lv, c.BURST_SPEED);
      }
      for (const side of SIDES) this.startRing(side, color);
    }

    if (car.drifting && dt > 0) {
      const lv = Math.max(0, Math.min(3, Math.floor(mtLevel)));
      const color = LEVEL_COLORS[lv];
      for (let w = 0; w < 2; w++) {
        this.acc[w] += c.RATE[lv] * dt;
        while (this.acc[w] >= 1) {
          this.acc[w] -= 1;
          this.spawn(pose, car, SIDES[w] * lx, lz, y, sin, cos, color, lv, 0, dt);
        }
      }
    } else {
      this.acc[0] = this.acc[1] = 0;
    }

    // ring flashes follow the rear wheels
    for (const r of this.rings) {
      if (r.age >= c.RING_TIME) continue;
      r.age += dt;
      const u = Math.min(1, r.age / c.RING_TIME);
      if (u >= 1) {
        r.mesh.visible = false;
        continue;
      }
      const x = r.side * lx;
      r.mesh.position.set(pose.x + x * cos + lz * sin, y, pose.z - x * sin + lz * cos);
      r.mesh.scale.setScalar(Math.max(1e-3, c.RING_RADIUS * u));
      r.mat.opacity = c.RING_OPACITY * (1 - u);
    }
  }

  private startRing(side: number, color: THREE.Color): void {
    const r = this.rings[this.nextRing];
    this.nextRing = (this.nextRing + 1) % this.rings.length;
    r.side = side;
    r.age = 0;
    r.mat.color.copy(color);
    r.mat.opacity = DRIFT_SPARKS.RING_OPACITY;
    r.mesh.scale.setScalar(1e-3);
    r.mesh.visible = true;
  }

  /**
   * One spark at car-local (x, z). Velocity: car velocity × CAR_VEL + sideways ±SIDE_VEL + up
   * UP_MIN..UP_MAX + backwards 0..BACK_VEL (+ a random spread for bursts). `dt` spreads the spawn
   * point back along this frame's travel so a stream does not clump.
   */
  private spawn(
    pose: RenderPose,
    car: CarState,
    x: number,
    z: number,
    y: number,
    sin: number,
    cos: number,
    color: THREE.Color,
    lv: number,
    spread: number,
    dt = 0,
  ): void {
    const c = DRIFT_SPARKS;
    const dust = lv === 0;
    const side = rand(-c.SIDE_VEL, c.SIDE_VEL) + rand(-spread, spread);
    const back = -rand(0, c.BACK_VEL) + rand(-spread, spread);
    const up = rand(c.UP_MIN, c.UP_MAX) * (dust ? c.DUST_UP_SCALE : 1) + rand(0, spread);
    const vx = car.vx * c.CAR_VEL + side * cos + back * sin;
    const vz = car.vz * c.CAR_VEL - side * sin + back * cos;
    const back0 = rand(0, dt);
    const px = pose.x + x * cos + z * sin - car.vx * back0;
    const pz = pose.z - x * sin + z * cos - car.vz * back0;
    this.particles.emit(
      px,
      y,
      pz,
      vx,
      up,
      vz,
      rand(c.LIFE_MIN, c.LIFE_MAX),
      c.GRAVITY,
      color,
      color,
      dust ? c.DUST_WIDTH : 1,
      dust ? c.DUST_LENGTH : 1,
    );
  }
}
