// v1.7 windshield drops and wiper in the cockpit view (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.3 R-4): one quad on
// the inside of the windshield (1 draw call, cockpit view + rain only). One shader draws both: the drops from
// a data texture (render/textures.ts raindropTexture) — each shows again once the time since the blade last
// passed its spot exceeds its phase × REGROW — and the blade as a dark line. The wiper timing is the GLSL port
// of render/weather/wiper.ts (tested there). Highlights and a faint darkening only, no refraction: the
// road ahead stays readable. The glass is measured in metres (x to the driver's right, y up the glass).
import * as THREE from 'three';
import { glassCorners } from '../../camera/cockpitLook';
import type { CockpitStyle } from '../../config/cockpit';
import { WINDSHIELD, WIPER, type WeatherLook } from '../../config/weather';
import { raindropTexture } from '../textures';
import { wiperAngle } from '../weather/wiper';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec2 uTile;
uniform float uScroll;
uniform float uTime;
uniform float uBlade;
uniform vec3 uGlass; // bottom width, top width, slant height (m)
uniform vec2 uPivot;
uniform vec4 uWiper; // period, out, back, sweep (deg)
uniform vec4 uBladeDims; // rest (deg), in, out, half width (m)
uniform float uRegrow;
uniform float uOpacity;
uniform float uBright;
varying vec2 vUv;
float easeInv(float y) {
  y = clamp(y, 0.0, 1.0);
  return 0.5 - sin(asin(1.0 - 2.0 * y) / 3.0);
}
float wipeAge(float th, float t) {
  if (th < 0.0 || th > uWiper.w) return 1e3;
  float k = th / uWiper.w;
  float t1 = uWiper.y * easeInv(k);
  float t2 = uWiper.y + uWiper.z * easeInv(1.0 - k);
  float p = mod(t, uWiper.x);
  if (p >= t2) return p - t2;
  if (p >= t1) return p - t1;
  return p + (uWiper.x - t2);
}
void main() {
  float w = mix(uGlass.x, uGlass.y, vUv.y);
  vec2 m = vec2((vUv.x - 0.5) * w, vUv.y * uGlass.z);
  vec2 rel = m - uPivot;
  float r = length(rel);
  float th = degrees(atan(rel.y, rel.x)) - uBladeDims.x;
  float swept = step(uBladeDims.y, r) * step(r, uBladeDims.z);
  float age = swept > 0.5 ? wipeAge(th, uTime) : 1e3;
  vec4 d = texture2D(uTex, vUv * uTile + vec2(0.0, uScroll));
  float show = d.r > 0.03 ? step(d.g * uRegrow, age) : 0.0;
  vec3 col = vec3(0.78, 0.85, 0.94) * d.r * uBright;
  float alpha = show * mix(0.2, 1.0, d.r) * uOpacity;
  float ba = radians(uBlade + uBladeDims.x);
  vec2 bd = vec2(cos(ba), sin(ba));
  float along = dot(rel, bd);
  float perp = abs(rel.x * bd.y - rel.y * bd.x);
  float blade = step(uBladeDims.y, along) * step(along, uBladeDims.z) * (1.0 - smoothstep(uBladeDims.w * 0.5, uBladeDims.w, perp));
  col = mix(col, vec3(0.02), blade);
  alpha = max(alpha, blade * 0.92);
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col, alpha);
}`;

let material: THREE.ShaderMaterial | null = null;
function windshieldMaterial(): THREE.ShaderMaterial {
  if (!material) {
    material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTex: { value: null as THREE.Texture | null }, // made on first show (no canvas before: tests)
        uTile: { value: new THREE.Vector2(...WINDSHIELD.TILE) },
        uScroll: { value: 0 },
        uTime: { value: 0 },
        uBlade: { value: 0 },
        uGlass: { value: new THREE.Vector3(1.5, 1.3, 0.55) },
        uPivot: { value: new THREE.Vector2(...WIPER.PIVOT) },
        uWiper: { value: new THREE.Vector4(WIPER.PERIOD, WIPER.OUT, WIPER.BACK, WIPER.SWEEP_DEG) },
        uBladeDims: { value: new THREE.Vector4(WIPER.REST_DEG, WIPER.BLADE_IN, WIPER.BLADE_OUT, WIPER.BLADE_W) },
        uRegrow: { value: WINDSHIELD.REGROW },
        uOpacity: { value: WINDSHIELD.MAX_OPACITY },
        uBright: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }
  return material;
}

export class Windshield {
  readonly mesh: THREE.Mesh;
  private rain = false;
  private shown = false;
  private scroll = 0;
  /** Warm-up: drawn whatever the weather / view (shader compile). */
  force = false;

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), windshieldMaterial());
    this.mesh.name = 'windshield';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  /** The glass of a body style (on a skin change). */
  setStyle(st: CockpitStyle): void {
    const [bl, br, tr, tl] = glassCorners(st, WINDSHIELD.INSET);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([...bl, ...br, ...tr, ...tl], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geo;
    const slant = Math.hypot(st.cabin.topY - st.cabin.baseY, st.cabin.topZ - st.cabin.baseZ);
    (windshieldMaterial().uniforms.uGlass.value as THREE.Vector3).set(2 * st.cabin.hwB, 2 * st.cabin.hwT, slant);
  }

  setWeather(look: WeatherLook): void {
    this.rain = look.rain;
    const u = windshieldMaterial().uniforms;
    u.uOpacity.value = WINDSHIELD.MAX_OPACITY * Math.min(1, 0.4 + 0.6 * look.rainDensity);
    u.uBright.value = look.night ? WINDSHIELD.NIGHT : 1;
    this.sync();
  }

  /** Cockpit interior shown or not. */
  setShown(on: boolean): void {
    this.shown = on;
    this.sync();
  }

  /** On while it rains in the cockpit view. */
  get active(): boolean {
    return this.rain && this.shown;
  }

  private sync(): void {
    this.mesh.visible = this.force || this.active;
    const u = windshieldMaterial().uniforms;
    if (this.mesh.visible && !u.uTex.value) u.uTex.value = raindropTexture(WINDSHIELD.DROP_TEX, WINDSHIELD.DROPS);
  }

  setForce(on: boolean): void {
    this.force = on;
    this.sync();
  }

  /** time: visual time (s); speed m/s; dt real s. */
  update(time: number, speed: number, dt: number): void {
    if (!this.mesh.visible) return;
    const u = windshieldMaterial().uniforms;
    this.scroll = (this.scroll - speed * WINDSHIELD.SCROLL_PER_SPEED * dt) % 1;
    u.uScroll.value = this.scroll;
    const t = time % (WIPER.PERIOD * 1000);
    u.uTime.value = t;
    u.uBlade.value = wiperAngle(t);
  }
}
