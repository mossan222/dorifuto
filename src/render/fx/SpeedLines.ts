// Speed lines (SPEC 6.4): full-screen additive overlay drawn in one extra pass after the scene.
// Polar pattern around the screen centre: a hashed subset of SL_BINS angular bins carries bands
// that stream outward; an inner mask keeps the middle clear. White, cyan while boosting.
import * as THREE from 'three';
import { SPEED_LINES } from '../../config/fx';
import { clamp01, lerp } from '../../physics/math2d';

/** Intensity I = max(clamp01((v − FROM)/(TO − FROM)), BOOST_I·boostEnv) + pulse, ≤ 1. */
export function speedLineIntensity(v: number, boostEnv: number, pulse: number, c = SPEED_LINES): number {
  return Math.min(1, Math.max(clamp01((v - c.FROM) / (c.TO - c.FROM)), c.BOOST_I * boostEnv) + pulse);
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uI;
uniform float uTime;
uniform float uAspect;
uniform float uBins;
uniform float uSpeed;
uniform float uLen;
uniform float uInner;
uniform float uSoft;
uniform float uDensity;
uniform float uOpacity;
uniform vec3 uColor;
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  p.x *= uAspect;
  float r = length(p) / length(vec2(uAspect, 1.0));
  float a = atan(p.y, p.x) / 6.2831853 + 0.5;
  float bin = floor(a * uBins);
  float h = hash(bin);
  if (h < 1.0 - uDensity) discard;
  float band = fract(r * 3.0 - uTime * uSpeed + h * 10.0);
  float line = step(band, uLen) * smoothstep(0.0, 0.04, band);
  float w = 1.0 - abs(fract(a * uBins) - 0.5) * 2.0;
  w = smoothstep(0.0, 0.7, w);
  float mask = smoothstep(uInner, uInner + uSoft, r);
  float alpha = line * w * mask * uOpacity * uI;
  if (alpha <= 0.0) discard;
  gl_FragColor = vec4(uColor, alpha);
}`;

export class SpeedLines {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly white = new THREE.Color(SPEED_LINES.COLOR);
  private readonly cyan = new THREE.Color(SPEED_LINES.BOOST_COLOR);
  private pulse = 0;
  private time = 0;
  /** Current intensity (debug). */
  intensity = 0;
  private on = true;

  /** User setting (SPEC 5.6, 4-9): false hides the overlay at once (and keeps it hidden). */
  get enabled(): boolean {
    return this.on;
  }

  set enabled(v: boolean) {
    this.on = v;
    if (!v) {
      this.pulse = 0;
      this.intensity = 0;
      this.mesh.visible = false;
    }
  }

  constructor() {
    const c = SPEED_LINES;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uI: { value: 0 },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uBins: { value: c.BINS },
        uSpeed: { value: c.SPEED },
        uLen: { value: c.LEN_MIN },
        uInner: { value: c.INNER_MAX },
        uSoft: { value: c.INNER_SOFT },
        uDensity: { value: c.DENSITY_BASE },
        uOpacity: { value: c.OPACITY },
        uColor: { value: new THREE.Color(c.COLOR) },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  /** Boost event: short burst. */
  kick(): void {
    this.pulse += SPEED_LINES.PULSE;
  }

  reset(): void {
    this.pulse = 0;
    this.intensity = 0;
    this.mesh.visible = false;
  }

  /** Whether the overlay pass is needed this frame. */
  get visible(): boolean {
    return this.mesh.visible;
  }

  /** @param realDt wall-clock seconds; aspect = width / height */
  update(speed: number, boostEnv: number, realDt: number, aspect: number): void {
    const c = SPEED_LINES;
    this.pulse *= Math.exp(-realDt / c.PULSE_TAU);
    this.time += realDt;
    const I = this.on ? speedLineIntensity(speed, boostEnv, this.pulse) : 0;
    this.intensity = I;
    this.mesh.visible = I > 0.005;
    if (!this.mesh.visible) return;
    const u = this.mat.uniforms;
    u.uI.value = I;
    u.uTime.value = this.time;
    u.uAspect.value = aspect;
    u.uLen.value = lerp(c.LEN_MIN, c.LEN_MAX, I);
    u.uInner.value = lerp(c.INNER_MAX, c.INNER_MIN, I);
    u.uDensity.value = c.DENSITY_BASE + c.DENSITY_I * I;
    (u.uColor.value as THREE.Color).copy(this.white).lerp(this.cyan, clamp01(boostEnv));
  }
}
