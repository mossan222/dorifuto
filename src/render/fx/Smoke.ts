// Tyre smoke (SPEC 6.7): soft round puffs from the rear wheels while drifting. One THREE.Points
// draw with per-point size / alpha; game-time update, preallocated buffers, cleared on retry.
import * as THREE from 'three';
import { SMOKE } from '../../config/fx';

/** Puff parameters (tyre smoke: SMOKE; damage smoke: DAMAGE_SMOKE). RATE is per emitter point (two). */
export type SmokeConfig = Pick<typeof SMOKE, 'POOL' | 'RATE' | 'COLOR' | 'OPACITY' | 'LIFE' | 'SIZE_START' | 'SIZE_END' | 'RISE' | 'CAR_VEL' | 'JITTER'>;

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
uniform float uViewportH;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * projectionMatrix[1][1] * 0.5 * uViewportH / max(0.1, -mv.z);
  vAlpha = aAlpha;
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.35, 1.0, d)) * vAlpha;
  if (a <= 0.003) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const rand = (a: number, b: number) => a + (b - a) * Math.random();

export class Smoke {
  readonly points: THREE.Points;
  private readonly cap: number;
  private n = 0;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private acc = 0;

  constructor(private readonly cfg: SmokeConfig = SMOKE) {
    this.cap = cfg.POOL;
    this.pos = new Float32Array(this.cap * 3);
    this.vel = new Float32Array(this.cap * 3);
    this.age = new Float32Array(this.cap);
    this.size = new Float32Array(this.cap);
    this.alpha = new Float32Array(this.cap);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uColor: { value: new THREE.Color(cfg.COLOR) }, uViewportH: { value: 720 } },
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.points.visible = false;
  }

  get count(): number {
    return this.n;
  }

  clear(): void {
    this.n = 0;
    this.acc = 0;
    this.geo.setDrawRange(0, 0);
    this.points.visible = false;
  }

  /**
   * @param wheels world positions of the rear wheels ([x, y, z] × 2), emitting while `on`
   * @param dt game time; viewportH = drawing buffer height (px); rateMul: emission rate multiplier (v1.7 spray)
   */
  update(on: boolean, wheels: Float32Array, vx: number, vz: number, dt: number, viewportH: number, rateMul = 1): void {
    const c = this.cfg;
    if (on && dt > 0) {
      this.acc += c.RATE * 2 * dt * rateMul;
      let w = 0;
      while (this.acc >= 1) {
        this.acc -= 1;
        const k = (w++ & 1) * 3;
        this.spawn(wheels[k], wheels[k + 1], wheels[k + 2], vx, vz, dt);
      }
    } else {
      this.acc = 0;
    }
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      if (this.age[i] >= c.LIFE) {
        this.kill(i);
        continue;
      }
      const i3 = i * 3;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const u = this.age[i] / c.LIFE;
      this.size[i] = c.SIZE_START + (c.SIZE_END - c.SIZE_START) * u;
      this.alpha[i] = c.OPACITY * (1 - u) * Math.min(1, u * 8);
      i++;
    }
    this.geo.setDrawRange(0, this.n);
    this.points.visible = this.n > 0;
    if (this.n > 0) {
      this.mat.uniforms.uViewportH.value = viewportH;
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.aSize.needsUpdate = true;
      this.geo.attributes.aAlpha.needsUpdate = true;
    }
  }

  /** n puffs at once around (x, y, z) (course-out dust, SPEC 11.3). */
  burst(x: number, y: number, z: number, n: number): void {
    for (let k = 0; k < n; k++) this.spawn(x, y, z, 0, 0, 0);
  }

  private spawn(x: number, y: number, z: number, vx: number, vz: number, dt: number): void {
    if (this.n >= this.cap) return;
    const c = this.cfg;
    const i = this.n++;
    const i3 = i * 3;
    const back = rand(0, dt);
    this.pos[i3] = x - vx * back;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z - vz * back;
    this.vel[i3] = vx * c.CAR_VEL + rand(-c.JITTER, c.JITTER);
    this.vel[i3 + 1] = c.RISE;
    this.vel[i3 + 2] = vz * c.CAR_VEL + rand(-c.JITTER, c.JITTER);
    this.age[i] = 0;
    this.size[i] = c.SIZE_START;
    this.alpha[i] = 0;
  }

  private kill(i: number): void {
    const last = --this.n;
    if (i === last) return;
    for (let k = 0; k < 3; k++) {
      this.pos[i * 3 + k] = this.pos[last * 3 + k];
      this.vel[i * 3 + k] = this.vel[last * 3 + k];
    }
    this.age[i] = this.age[last];
    this.size[i] = this.size[last];
    this.alpha[i] = this.alpha[last];
  }
}
