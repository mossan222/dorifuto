// Shared spark particle pool (SPEC 6.6): one InstancedMesh of thin additive boxes stretched along
// their velocity. Updated with game time (frozen when the sim is), cleared on retry. All state lives
// in preallocated typed arrays: emit / update never allocate.
import * as THREE from 'three';
import { PARTICLES } from '../../config/fx';

const WHITE = new THREE.Color(1, 1, 1);

export class Particles {
  readonly mesh: THREE.InstancedMesh;
  readonly capacity: number;
  private n = 0;
  // state (SoA)
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly dir: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly grav: Float32Array;
  private readonly col0: Float32Array; // colour after the white flash
  private readonly col1: Float32Array; // colour at the end of the life
  private readonly scale: Float32Array; // width, length
  private readonly mat: Float32Array;
  private readonly rgb: Float32Array;

  constructor(capacity = PARTICLES.POOL) {
    this.capacity = capacity;
    const p = PARTICLES;
    const geo = new THREE.BoxGeometry(p.SIZE_X, p.SIZE_Y, p.SIZE_Z);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.dir = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.col0 = new Float32Array(capacity * 3);
    this.col1 = new Float32Array(capacity * 3);
    this.scale = new Float32Array(capacity * 2);
    this.mat = this.mesh.instanceMatrix.array as Float32Array;
    this.rgb = this.mesh.instanceColor.array as Float32Array;
  }

  /** Alive particles. */
  get count(): number {
    return this.n;
  }

  /**
   * Spawn one particle (dropped when the pool is full).
   * @param color colour after the white flash; `colorEnd` (default = color) at the end of the life
   * @param width / length scale of the box
   */
  emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    gravity: number,
    color: THREE.Color,
    colorEnd: THREE.Color = color,
    width = 1,
    length = 1,
  ): void {
    if (this.n >= this.capacity || life <= 0) return;
    const i = this.n++;
    const i3 = i * 3;
    this.pos[i3] = x;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    this.dir[i3] = 0;
    this.dir[i3 + 1] = 0;
    this.dir[i3 + 2] = 1;
    this.age[i] = 0;
    this.life[i] = life;
    this.grav[i] = gravity;
    this.col0[i3] = color.r;
    this.col0[i3 + 1] = color.g;
    this.col0[i3 + 2] = color.b;
    this.col1[i3] = colorEnd.r;
    this.col1[i3 + 1] = colorEnd.g;
    this.col1[i3 + 2] = colorEnd.b;
    this.scale[i * 2] = width;
    this.scale[i * 2 + 1] = length;
  }

  /** Remove every particle (retry). */
  clear(): void {
    this.n = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** Move by game time dt (0 = frozen: matrices are still rebuilt for newly emitted particles). */
  update(dt: number): void {
    const p = PARTICLES;
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.kill(i);
        continue;
      }
      const i3 = i * 3;
      this.vel[i3 + 1] -= this.grav[i] * dt;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.write(i, p.WHITE_TIME, p.FADE_TIME, p.MIN_SPEED_ALIGN);
      i++;
    }
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
  }

  /** Swap-remove particle i (the last one takes its slot). */
  private kill(i: number): void {
    const last = --this.n;
    if (i === last) return;
    const a = i * 3;
    const b = last * 3;
    for (let k = 0; k < 3; k++) {
      this.pos[a + k] = this.pos[b + k];
      this.vel[a + k] = this.vel[b + k];
      this.dir[a + k] = this.dir[b + k];
      this.col0[a + k] = this.col0[b + k];
      this.col1[a + k] = this.col1[b + k];
    }
    this.age[i] = this.age[last];
    this.life[i] = this.life[last];
    this.grav[i] = this.grav[last];
    this.scale[i * 2] = this.scale[last * 2];
    this.scale[i * 2 + 1] = this.scale[last * 2 + 1];
  }

  /** Instance matrix (box z along the velocity) and colour of particle i. */
  private write(i: number, whiteTime: number, fadeTime: number, minSpeed: number): void {
    const i3 = i * 3;
    let dx = this.vel[i3];
    let dy = this.vel[i3 + 1];
    let dz = this.vel[i3 + 2];
    const sp = Math.hypot(dx, dy, dz);
    if (sp > minSpeed) {
      dx /= sp;
      dy /= sp;
      dz /= sp;
      this.dir[i3] = dx;
      this.dir[i3 + 1] = dy;
      this.dir[i3 + 2] = dz;
    } else {
      dx = this.dir[i3];
      dy = this.dir[i3 + 1];
      dz = this.dir[i3 + 2];
    }
    // x = up × dir (horizontal), y = dir × x
    let xx = dz;
    let xz = -dx;
    const xl = Math.hypot(xx, xz);
    if (xl < 1e-4) {
      xx = 1;
      xz = 0;
    } else {
      xx /= xl;
      xz /= xl;
    }
    const yx = dy * xz;
    const yy = dz * xx - dx * xz;
    const yz = -dy * xx;
    const w = this.scale[i * 2];
    const l = this.scale[i * 2 + 1];
    const m = this.mat;
    const o = i * 16;
    m[o] = xx * w;
    m[o + 1] = 0;
    m[o + 2] = xz * w;
    m[o + 3] = 0;
    m[o + 4] = yx * w;
    m[o + 5] = yy * w;
    m[o + 6] = yz * w;
    m[o + 7] = 0;
    m[o + 8] = dx * l;
    m[o + 9] = dy * l;
    m[o + 10] = dz * l;
    m[o + 11] = 0;
    m[o + 12] = this.pos[i3];
    m[o + 13] = this.pos[i3 + 1];
    m[o + 14] = this.pos[i3 + 2];
    m[o + 15] = 1;

    // colour: white → col0 (whiteTime), col0 → col1, fade to black (additive = invisible) at the end
    const u = this.age[i] / this.life[i];
    const fade = u > 1 - fadeTime ? (1 - u) / fadeTime : 1;
    let r: number;
    let g: number;
    let b: number;
    if (u < whiteTime) {
      const t = u / whiteTime;
      r = WHITE.r + (this.col0[i3] - WHITE.r) * t;
      g = WHITE.g + (this.col0[i3 + 1] - WHITE.g) * t;
      b = WHITE.b + (this.col0[i3 + 2] - WHITE.b) * t;
    } else {
      const t = (u - whiteTime) / (1 - whiteTime);
      r = this.col0[i3] + (this.col1[i3] - this.col0[i3]) * t;
      g = this.col0[i3 + 1] + (this.col1[i3 + 1] - this.col0[i3 + 1]) * t;
      b = this.col0[i3 + 2] + (this.col1[i3 + 2] - this.col0[i3 + 2]) * t;
    }
    this.rgb[i3] = r * fade;
    this.rgb[i3 + 1] = g * fade;
    this.rgb[i3 + 2] = b * fade;
  }
}
