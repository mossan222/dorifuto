// v1.7 rain streaks (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.3 R-1): one LineSegments (1 draw call) animated on the
// GPU — the CPU writes uniforms only, never the buffers. Each streak has a fixed seed position in a box
// that wraps around the camera (ahead of it by FORWARD), falls with the rain and drifts with the wind; it
// is drawn along the rain's velocity relative to the car, so it slants and stretches with speed. Streaks
// within NEAR_CLIP of the camera are dropped (no rain inside the cabin); fog fades them like the scene; at
// night those inside the own headlight cone are brighter. Created visible (compiled in the warm-up).
import * as THREE from 'three';
import { RAIN, type WeatherLook } from '../../config/weather';
import { DEG } from '../../physics/math2d';

const VERT = /* glsl */ `
attribute vec3 aSeed;
attribute float aEnd;
uniform vec3 uCam;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uShift;
uniform vec3 uRel;
uniform float uLen;
uniform float uNearClip;
uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform vec3 uHead; // near, far, cos(half angle)
uniform float uHeadLit;
varying float vA;
varying float vLit;
varying float vFogDepth;
void main() {
  vec3 base = aSeed * uBox + uShift;
  vec3 lo = uCenter - 0.5 * uBox;
  vec3 p = lo + mod(base - lo, uBox);
  float relLen = length(uRel);
  vec3 dir = relLen > 0.001 ? uRel / relLen : vec3(0.0, -1.0, 0.0);
  vec3 q = p - dir * uLen * (1.0 - aEnd);
  float a = mix(0.15, 1.0, aEnd);
  // edges of the box fade (the wrap is invisible)
  vec3 e = abs(p - uCenter) / (0.5 * uBox);
  a *= 1.0 - smoothstep(0.8, 1.0, max(e.x, max(e.y, e.z)));
  if (distance(p, uCam) < uNearClip) a = 0.0;
  vLit = 1.0;
  if (uHeadLit > 1.0) {
    vec3 h = p - uHeadPos;
    float hd = dot(h, uHeadDir);
    float lit = step(uHead.x, hd) * step(hd, uHead.y) * step(uHead.z * length(h), hd);
    vLit = mix(1.0, uHeadLit, lit);
  }
  vA = a;
  vec4 mv = modelViewMatrix * vec4(q, 1.0);
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform vec3 uFog; // near, far, on
varying float vA;
varying float vLit;
varying float vFogDepth;
void main() {
  float f = uFog.z > 0.5 ? smoothstep(uFog.x, uFog.y, vFogDepth) : 0.0;
  float a = min(1.0, vA * uOpacity * vLit) * (1.0 - f);
  if (a <= 0.002) discard;
  gl_FragColor = vec4(uColor * vLit, a);
}`;

export interface RainFrame {
  camera: THREE.Camera;
  /** Car velocity (world m/s). */
  vx: number;
  vz: number;
  /** Visual time (s). */
  time: number;
  fog: THREE.Fog | null;
  /** Own headlights at night: their position / forward (null = none). */
  head: { x: number; y: number; z: number; dx: number; dz: number } | null;
}

const camPos = new THREE.Vector3();
const camDir = new THREE.Vector3();

export class RainStreaks {
  readonly mesh: THREE.LineSegments;
  private readonly mat: THREE.ShaderMaterial;
  private density = 0;

  constructor(count: number = RAIN.COUNT) {
    const geo = new THREE.BufferGeometry();
    const seed = new Float32Array(count * 6);
    const end = new Float32Array(count * 2);
    let s = 0x9e3779b9;
    const rnd = () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 4294967296;
    };
    for (let i = 0; i < count; i++) {
      const x = rnd();
      const y = rnd();
      const z = rnd();
      seed.set([x, y, z, x, y, z], i * 6);
      end[i * 2] = 0;
      end[i * 2 + 1] = 1;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 6), 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uCenter: { value: new THREE.Vector3() },
        uBox: { value: new THREE.Vector3(...RAIN.BOX) },
        uShift: { value: new THREE.Vector3() },
        uRel: { value: new THREE.Vector3(0, -RAIN.FALL, 0) },
        uLen: { value: RAIN.LEN },
        uNearClip: { value: RAIN.NEAR_CLIP },
        uHeadPos: { value: new THREE.Vector3() },
        uHeadDir: { value: new THREE.Vector3(0, 0, 1) },
        uHead: { value: new THREE.Vector3(RAIN.HEAD_NEAR, RAIN.HEAD_FAR, Math.cos(RAIN.HEAD_HALF_ANGLE * DEG)) },
        uHeadLit: { value: 1 },
        uColor: { value: new THREE.Color(RAIN.COLOR) },
        uOpacity: { value: RAIN.OPACITY },
        uFog: { value: new THREE.Vector3(0, 1, 0) },
      },
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.LineSegments(geo, this.mat);
    this.mesh.name = 'rain';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  setWeather(look: WeatherLook): void {
    this.density = look.rain ? look.rainDensity : 0;
    const u = this.mat.uniforms;
    (u.uColor.value as THREE.Color).set(look.night ? RAIN.COLOR_NIGHT : RAIN.COLOR);
    u.uOpacity.value = (look.night ? RAIN.OPACITY_NIGHT : RAIN.OPACITY) * this.density;
    this.mesh.visible = this.density > 0;
  }

  update(f: RainFrame): void {
    if (!this.mesh.visible) return;
    const u = this.mat.uniforms;
    f.camera.getWorldPosition(camPos);
    f.camera.getWorldDirection(camDir);
    (u.uCam.value as THREE.Vector3).copy(camPos);
    camDir.y = 0;
    if (camDir.lengthSq() > 1e-6) camDir.normalize();
    (u.uCenter.value as THREE.Vector3).copy(camPos).addScaledVector(camDir, RAIN.FORWARD);
    // the fall / wind offset, wrapped on the CPU in double precision (no float drift on long sessions)
    const [bx, by, bz] = RAIN.BOX;
    const wrap = (v: number, n: number) => ((v % n) + n) % n;
    (u.uShift.value as THREE.Vector3).set(wrap(RAIN.WIND[0] * f.time, bx), wrap(-RAIN.FALL * f.time, by), wrap(RAIN.WIND[1] * f.time, bz));
    const rx = RAIN.WIND[0] - f.vx;
    const rz = RAIN.WIND[1] - f.vz;
    (u.uRel.value as THREE.Vector3).set(rx, -RAIN.FALL, rz);
    u.uLen.value = RAIN.LEN + RAIN.LEN_PER_SPEED * Math.hypot(f.vx, f.vz);
    const fog = f.fog;
    (u.uFog.value as THREE.Vector3).set(fog ? fog.near : 0, fog ? fog.far : 1, fog ? 1 : 0);
    if (f.head) {
      (u.uHeadPos.value as THREE.Vector3).set(f.head.x, f.head.y, f.head.z);
      (u.uHeadDir.value as THREE.Vector3).set(f.head.dx, 0, f.head.dz).normalize();
      u.uHeadLit.value = RAIN.HEADLIT;
    } else u.uHeadLit.value = 1;
  }
}
