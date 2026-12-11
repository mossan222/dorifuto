// Crash and landing effects (SPEC 11.1 / 11.2): a 60-spark burst at the contact point and 16 dark debris
// boxes that fly, tumble and come to rest on the road; landing sparks from the four wheels. One
// InstancedMesh for the debris, game time, cleared on retry.
import * as THREE from 'three';
import { CONTACT_SPARKS, WRECK_FX } from '../../config/fx';
import { JUMP_VIEW } from '../../config/jump';
import { TUNING } from '../../config/tuning';
import type { RenderPose } from '../CarView';
import type { Particles } from './Particles';

const C0 = new THREE.Color(CONTACT_SPARKS.COLOR_START);
const C1 = new THREE.Color(CONTACT_SPARKS.COLOR_END);
const rand = (a: number, b: number) => a + (b - a) * Math.random();
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const WHEEL_X = [1, -1, 1, -1];
const WHEEL_Z = [1, 1, -1, -1];

export class WreckFx {
  readonly mesh: THREE.InstancedMesh;
  private readonly n = WRECK_FX.DEBRIS;
  private readonly pos = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly vel = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly rot = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly spin = new Float32Array(WRECK_FX.DEBRIS * 3);
  private readonly size = new Float32Array(WRECK_FX.DEBRIS);
  private ground = 0;
  private age = -1;
  /** Pending crash burst (x, y, z, vx, vz) for the next update. */
  private pending: number[] | null = null;
  private pendingLand = -1;

  constructor(private particles: Particles) {
    const geo = new THREE.BoxGeometry(1, 0.5, 1);
    const mat = new THREE.MeshLambertMaterial({ color: WRECK_FX.DEBRIS_COLOR });
    this.mesh = new THREE.InstancedMesh(geo, mat, WRECK_FX.DEBRIS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.visible = false;
  }

  /** Crash at world (x, y = road, z) with the car velocity: sparks + debris on the next update. */
  crash(x: number, y: number, z: number, vx: number, vz: number): void {
    this.pending = [x, y, z, vx, vz];
  }

  /** Landing with severity 0..1: sparks from the four wheels on the next update. */
  land(sev: number): void {
    this.pendingLand = sev;
  }

  reset(): void {
    this.pending = null;
    this.pendingLand = -1;
    this.age = -1;
    this.mesh.visible = false;
  }

  update(pose: RenderPose, vx: number, vz: number, dt: number): void {
    const c = WRECK_FX;
    if (this.pending) {
      const [x, y, z, cvx, cvz] = this.pending;
      this.pending = null;
      for (let i = 0; i < c.SPARKS; i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(0.3, 1) * c.SPARK_SPEED;
        this.particles.emit(x, y + c.SPARK_Y, z, cvx * 0.4 + Math.cos(a) * sp, rand(1, 6), cvz * 0.4 + Math.sin(a) * sp, rand(0.25, 0.6), CONTACT_SPARKS.GRAVITY, C0, C1);
      }
      this.ground = y;
      for (let i = 0; i < this.n; i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(0.2, 1) * c.DEBRIS_SPEED;
        const k = i * 3;
        this.pos[k] = x;
        this.pos[k + 1] = y + 0.6;
        this.pos[k + 2] = z;
        this.vel[k] = cvx * c.DEBRIS_CAR_VEL + Math.cos(a) * sp;
        this.vel[k + 1] = rand(c.DEBRIS_UP_MIN, c.DEBRIS_UP_MAX);
        this.vel[k + 2] = cvz * c.DEBRIS_CAR_VEL + Math.sin(a) * sp;
        for (let j = 0; j < 3; j++) {
          this.rot[k + j] = rand(0, Math.PI * 2);
          this.spin[k + j] = rand(-c.DEBRIS_SPIN, c.DEBRIS_SPIN);
        }
        this.size[i] = rand(c.DEBRIS_SIZE_MIN, c.DEBRIS_SIZE_MAX);
      }
      this.age = 0;
    }
    if (this.pendingLand >= 0) {
      const n = Math.round((JUMP_VIEW.LAND_SPARKS_BASE + JUMP_VIEW.LAND_SPARKS_SEV * this.pendingLand) / 4);
      this.pendingLand = -1;
      const sin = Math.sin(pose.heading);
      const cos = Math.cos(pose.heading);
      const hx = TUNING.CAR_WIDTH / 2 - 0.15;
      const hz = TUNING.WHEELBASE / 2;
      for (let w = 0; w < 4; w++) {
        const lx = WHEEL_X[w] * hx;
        const lz = WHEEL_Z[w] * hz;
        const px = pose.x + lx * cos + lz * sin;
        const pz = pose.z - lx * sin + lz * cos;
        for (let i = 0; i < n; i++) {
          this.particles.emit(px, pose.y + 0.05, pz, vx * 0.6 + rand(-3, 3), rand(1, 3.5), vz * 0.6 + rand(-3, 3), rand(0.18, 0.4), CONTACT_SPARKS.GRAVITY, C0, C1);
        }
      }
    }
    if (this.age < 0) return;
    this.age += dt;
    if (this.age > c.DEBRIS_LIFE) {
      this.age = -1;
      this.mesh.visible = false;
      return;
    }
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const half = this.size[i] * 0.25;
      const resting = this.pos[k + 1] <= this.ground + half && this.vel[k + 1] <= 0;
      if (!resting) {
        this.vel[k + 1] -= c.DEBRIS_GRAVITY * dt;
        this.pos[k] += this.vel[k] * dt;
        this.pos[k + 1] += this.vel[k + 1] * dt;
        this.pos[k + 2] += this.vel[k + 2] * dt;
        for (let j = 0; j < 3; j++) this.rot[k + j] += this.spin[k + j] * dt;
        if (this.pos[k + 1] < this.ground + half) this.pos[k + 1] = this.ground + half;
      }
      tmpP.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      tmpQ.setFromEuler(tmpE.set(this.rot[k], this.rot[k + 1], this.rot[k + 2]));
      tmpS.setScalar(this.size[i]);
      this.mesh.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = true;
  }
}
