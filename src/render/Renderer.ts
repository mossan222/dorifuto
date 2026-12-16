// WebGL renderer (ACES Filmic), scene, lighting (sun with stable follow shadows + hemisphere),
// gradient sky dome with sun glow, distance fog matching the horizon, and full-screen overlay passes after
// the scene (speed lines, SPEC 6.4; the view-switch crossfade, v1.6: autoClear off, one extra draw each).
// v1.7 (docs/SPEC_WEATHER_AND_REAR_VIEW.md): the weather look (shared fog-resist uniforms, wet road tint) and an
// optional pass before the scene (the rear mirror's render target).
import * as THREE from 'three';
import { CAMERA } from '../config/camera';
import { ENVIRONMENTS, type EnvPreset } from '../config/environment';
import { LIGHTING } from '../config/lighting';
import { PALETTE } from '../config/palette';
import { DISPLAY } from '../config/touch';
import { CLEAR_LOOK, type WeatherLook } from '../config/weather';
import { applyWeatherMaterials } from './weather/fogResist';
import { cullFarOf } from './weather/weatherEnv';
import { clamp } from '../physics/math2d';

const SUN_DIR = new THREE.Vector3(...LIGHTING.sunDirection).normalize(); // towards the sun
const tmp = new THREE.Vector3();

/** Full-screen overlay drawn after the scene when visible. */
export interface OverlayPass {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  readonly visible: boolean;
}

export interface RendererOptions {
  /** devicePixelRatio cap (DISPLAY.PIXEL_RATIO_MAX on desktop, lower on mobile). */
  maxPixelRatio?: number;
}

/** Recolour the sky dome for an environment (horizon → zenith gradient plus the sun / moon glow). */
function paintSky(geo: THREE.BufferGeometry, env: EnvPreset): void {
  const top = new THREE.Color(env.skyTop);
  const horizon = new THREE.Color(env.skyHorizon);
  const glow = new THREE.Color(env.skyGlow);
  const glowDir = new THREE.Vector3(...env.glowDirection).normalize();
  const pos = geo.attributes.position;
  const col = geo.attributes.color as THREE.BufferAttribute;
  const c = new THREE.Color();
  const dir = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i).normalize();
    c.lerpColors(horizon, top, Math.pow(clamp(dir.y, 0, 1), LIGHTING.skyGradientPower));
    const g = Math.pow(Math.max(0, dir.dot(glowDir)), env.glowPower) * env.glowStrength;
    c.lerp(glow, g * clamp(dir.y * 4, 0, 1)); // no glow below the horizon (keeps the fog match)
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

export class Renderer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly gl: THREE.WebGLRenderer;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private sky: THREE.Mesh;
  /** Current lighting environment (SPEC_TOUGE_COURSE 3.5). */
  env: EnvPreset = ENVIRONMENTS.day;
  private shadowHalf: number = LIGHTING.shadowHalf;
  private lightRight = new THREE.Vector3();
  private lightUp = new THREE.Vector3();
  /** Drawn after the scene in order when visible (speed lines, view crossfade). */
  readonly overlays: OverlayPass[] = [];
  /** v1.7: drawn before the scene each frame (the rear mirror's render target pass), counted in gl.info. */
  prePass: ((gl: THREE.WebGLRenderer) => void) | null = null;
  /** v1.7 weather look applied last (fog-resist multipliers, road tint). */
  look: WeatherLook = { ...CLEAR_LOOK, weather: 'clear', night: false };

  constructor(container: HTMLElement, opts: RendererOptions = {}) {
    const maxRatio = opts.maxPixelRatio ?? DISPLAY.PIXEL_RATIO_MAX;
    this.gl = new THREE.WebGLRenderer({ antialias: true });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, maxRatio));
    this.gl.setSize(container.clientWidth, container.clientHeight);
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = LIGHTING.toneMappingExposure;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap; // crisp edges
    container.appendChild(this.gl.domElement);

    this.camera = new THREE.PerspectiveCamera(
      CAMERA.fov.base,
      container.clientWidth / container.clientHeight,
      CAMERA.near,
      CAMERA.far,
    );

    const horizon = new THREE.Color(PALETTE.skyHorizon);
    this.scene.background = horizon;
    this.scene.fog = new THREE.Fog(horizon, LIGHTING.fogNear, LIGHTING.fogFar);

    this.hemi = new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, LIGHTING.hemiIntensity);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(PALETTE.sun, LIGHTING.sunIntensity);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(LIGHTING.shadowMapSize, LIGHTING.shadowMapSize);
    sh.camera.near = 1;
    sh.camera.far = LIGHTING.shadowFar;
    sh.bias = LIGHTING.shadowBias;
    sh.normalBias = LIGHTING.shadowNormalBias;
    this.scene.add(this.sun, this.sun.target);
    // light-space basis for texel snapping
    this.lightRight.crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
    this.lightUp.crossVectors(SUN_DIR, this.lightRight).normalize();
    this.setShadowHalf(LIGHTING.shadowHalf);

    this.sky = this.createSky();
    this.scene.add(this.sky);

    // resize also covers rotation; the pixel ratio is re-read (moving between screens / zoom)
    this.resize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!(w > 0 && h > 0)) return;
      this.gl.setPixelRatio(Math.min(window.devicePixelRatio, maxRatio));
      this.gl.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    };
    window.addEventListener('resize', this.resize);
  }

  /** Re-measure the container: size, pixel ratio and aspect (window resize, fullscreen switch). */
  readonly resize: () => void;

  /** Vertex-coloured dome: horizon (= fog colour, so distant buildings melt into it) → zenith, plus sun glow. */
  private createSky(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(LIGHTING.skyRadius, LIGHTING.skyWidthSegments, LIGHTING.skyHeightSegments);
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
    paintSky(geo, ENVIRONMENTS.day);
    const sky = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    sky.renderOrder = -1;
    sky.frustumCulled = false;
    return sky;
  }

  /**
   * Switch the lighting environment (SPEC_TOUGE_COURSE 3.5): sky colours, fog colour / distances, light
   * colours / intensities, shadow strength and exposure. Uniforms and vertex colours only — the lights, the
   * fog type, shadowMap.enabled / castShadow and the tone mapping never change, so no program recompiles.
   */
  setEnvironment(env: EnvPreset): void {
    if (env === this.env) return;
    this.env = env;
    const sky = this.sky.geometry as THREE.BufferGeometry;
    paintSky(sky, env);
    const horizon = new THREE.Color(env.skyHorizon);
    (this.scene.background as THREE.Color).copy(horizon);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(horizon);
    fog.near = env.fogNear;
    fog.far = env.fogFar;
    this.hemi.color.set(env.hemiSky);
    this.hemi.groundColor.set(env.hemiGround);
    this.hemi.intensity = env.hemiIntensity;
    this.sun.color.set(env.sunColor);
    this.sun.intensity = env.sunIntensity;
    this.sun.shadow.intensity = env.shadowIntensity;
    this.gl.shadowMap.autoUpdate = env.shadowUpdate;
    this.gl.shadowMap.needsUpdate = true; // one refresh on the switch
    this.gl.toneMappingExposure = env.exposure;
  }

  /**
   * v1.7 weather: the fog-resist multipliers and the weather-tinted materials (uniform values only; the
   * environment itself goes through setEnvironment).
   */
  setWeatherLook(look: WeatherLook): void {
    this.look = look;
    applyWeatherMaterials(look);
  }

  /** Far end of the current fog. */
  get fogFar(): number {
    return this.env.fogFar;
  }

  /** Fog culling distance: lights / markings cut through the fog up to fogFar × their multiplier (v1.7). */
  get cullFar(): number {
    return cullFarOf(this.env, this.look);
  }

  private setShadowHalf(half: number): void {
    this.shadowHalf = half;
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();
  }


  /** Move sun shadow box (texel-snapped to avoid shimmering) and sky dome. */
  follow(x: number, y: number, z: number, heading: number): void {
    const lead = this.shadowHalf * LIGHTING.shadowLead;
    tmp.set(x + Math.sin(heading) * lead, y, z + Math.cos(heading) * lead);
    const texel = (this.shadowHalf * 2) / LIGHTING.shadowMapSize;
    const a = Math.round(tmp.dot(this.lightRight) / texel) * texel;
    const b = Math.round(tmp.dot(this.lightUp) / texel) * texel;
    const c = tmp.dot(SUN_DIR);
    tmp.copy(this.lightRight).multiplyScalar(a).addScaledVector(this.lightUp, b).addScaledVector(SUN_DIR, c);
    this.sun.target.position.copy(tmp);
    this.sun.position.copy(tmp).addScaledVector(SUN_DIR, LIGHTING.sunDistance);
    this.sky.position.copy(this.camera.position);
  }

  /**
   * Start-up warm-up (behind the loading screen): compile every material of the scene, the overlay and
   * the given off-scene groups (other courses) — in parallel where KHR_parallel_shader_compile exists —
   * and upload their textures, so the first frames of the title do not stall. Never rejects.
   */
  async warmup(extra: readonly THREE.Object3D[] = []): Promise<void> {
    const gl = this.gl;
    const compile = async (o: THREE.Object3D, cam: THREE.Camera, target: THREE.Scene) => {
      try {
        if (typeof gl.compileAsync === 'function') await gl.compileAsync(o, cam, target);
        else gl.compile(o, cam, target);
      } catch (e) {
        console.warn('[render] warm-up compile failed', e);
      }
    };
    const jobs: Promise<void>[] = [compile(this.scene, this.camera, this.scene)];
    for (const o of this.overlays) jobs.push(compile(o.scene, o.camera, o.scene as THREE.Scene));
    for (const g of extra) if (g.parent !== this.scene) jobs.push(compile(g, this.camera, this.scene));
    await Promise.all(jobs);
    const seen = new Set<THREE.Texture>();
    const upload = (root: THREE.Object3D) =>
      root.traverse((obj) => {
        const m = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m) return;
        for (const mat of Array.isArray(m) ? m : [m]) {
          for (const v of Object.values(mat)) {
            if (v instanceof THREE.Texture && !seen.has(v)) {
              seen.add(v);
              gl.initTexture(v);
            }
          }
        }
      });
    upload(this.scene);
    for (const g of extra) upload(g);
  }

  /**
   * v1.8 photo mode (docs/SPEC_REPLAY_AND_PHOTO.md 3.4): draw the scene only — no pre-pass (mirror) and no
   * overlays (speed lines, mirror quad, view crossfade).
   */
  clean = false;

  render(opts: { overlays?: boolean; prePass?: boolean } = {}): void {
    // info counts both passes (debug draw calls)
    this.gl.info.autoReset = false;
    this.gl.info.reset();
    if (opts.prePass ?? !this.clean) this.prePass?.(this.gl);
    this.gl.render(this.scene, this.camera);
    if (!(opts.overlays ?? !this.clean)) return;
    for (const o of this.overlays) {
      if (!o.visible) continue;
      this.gl.autoClear = false;
      this.gl.render(o.scene, o.camera);
      this.gl.autoClear = true;
    }
  }

  /**
   * A copy of the current frame (share image background): renders now and copies the drawing buffer in the
   * same task, so preserveDrawingBuffer is not needed. Null when the canvas cannot be read.
   */
  snapshot(opts: { overlays?: boolean; prePass?: boolean } = {}): HTMLCanvasElement | null {
    try {
      this.render(opts);
      const src = this.gl.domElement;
      const out = document.createElement('canvas');
      out.width = src.width;
      out.height = src.height;
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0);
      return out;
    } catch {
      return null;
    }
  }
}
