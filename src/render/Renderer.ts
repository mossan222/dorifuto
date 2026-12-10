// WebGL renderer, scene, lighting (sun with stable follow shadows + hemisphere), sky dome, fog.
import * as THREE from 'three';
import { CAMERA } from '../config/camera';
import { PALETTE } from '../config/palette';
import { clamp } from '../physics/math2d';

export const LIGHTING = {
  hemiIntensity: 1.35,
  sunIntensity: 2.1,
  sunDirection: new THREE.Vector3(-0.45, 1, 0.35).normalize(), // towards the sun
  sunDistance: 120,
  shadowMapSize: 2048,
  shadowHalfMin: 26, // m
  shadowHalfMax: 42,
  shadowLead: 0.45, // shift the shadow box ahead of the car by this fraction of its half size
  fogNear: 70,
  fogFar: 240,
  skyRadius: 320,
};

const tmp = new THREE.Vector3();

export class Renderer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly gl: THREE.WebGLRenderer;
  private sun: THREE.DirectionalLight;
  private sky: THREE.Mesh;
  private shadowHalf = 32;
  private lightRight = new THREE.Vector3();
  private lightUp = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ antialias: true });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.setSize(container.clientWidth, container.clientHeight);
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap; // crisp edges
    container.appendChild(this.gl.domElement);

    this.camera = new THREE.PerspectiveCamera(
      CAMERA.chase.fov,
      container.clientWidth / container.clientHeight,
      CAMERA.near,
      CAMERA.far,
    );

    const horizon = new THREE.Color(PALETTE.skyHorizon);
    this.scene.background = horizon;
    this.scene.fog = new THREE.Fog(horizon, LIGHTING.fogNear, LIGHTING.fogFar);

    this.scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, LIGHTING.hemiIntensity));

    this.sun = new THREE.DirectionalLight(PALETTE.sun, LIGHTING.sunIntensity);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(LIGHTING.shadowMapSize, LIGHTING.shadowMapSize);
    sh.camera.near = 1;
    sh.camera.far = LIGHTING.sunDistance * 2;
    sh.bias = -0.0004;
    sh.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    // light-space basis for texel snapping
    this.lightRight.crossVectors(new THREE.Vector3(0, 1, 0), LIGHTING.sunDirection).normalize();
    this.lightUp.crossVectors(LIGHTING.sunDirection, this.lightRight).normalize();
    this.setShadowHalf(32);

    this.sky = this.createSky();
    this.scene.add(this.sky);

    window.addEventListener('resize', () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      this.gl.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    });
  }

  private createSky(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(LIGHTING.skyRadius, 24, 12);
    const top = new THREE.Color(PALETTE.skyTop);
    const horizon = new THREE.Color(PALETTE.skyHorizon);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = clamp(pos.getY(i) / LIGHTING.skyRadius, 0, 1);
      c.lerpColors(horizon, top, Math.pow(t, 0.6));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const sky = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    sky.renderOrder = -1;
    sky.frustumCulled = false;
    return sky;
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

  /** Fit the shadow box to the stage size (smaller stages → sharper shadows). */
  fitStage(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
    const diag = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    this.setShadowHalf(clamp(diag / 4, LIGHTING.shadowHalfMin, LIGHTING.shadowHalfMax));
  }

  /** Move sun shadow box (texel-snapped to avoid shimmering) and sky dome. */
  follow(x: number, z: number, heading: number): void {
    const lead = this.shadowHalf * LIGHTING.shadowLead;
    tmp.set(x + Math.sin(heading) * lead, 0, z + Math.cos(heading) * lead);
    const texel = (this.shadowHalf * 2) / LIGHTING.shadowMapSize;
    const a = Math.round(tmp.dot(this.lightRight) / texel) * texel;
    const b = Math.round(tmp.dot(this.lightUp) / texel) * texel;
    const c = tmp.dot(LIGHTING.sunDirection);
    tmp
      .copy(this.lightRight)
      .multiplyScalar(a)
      .addScaledVector(this.lightUp, b)
      .addScaledVector(LIGHTING.sunDirection, c);
    this.sun.target.position.copy(tmp);
    this.sun.position.copy(tmp).addScaledVector(LIGHTING.sunDirection, LIGHTING.sunDistance);
    this.sky.position.copy(this.camera.position);
  }

  render(): void {
    this.gl.render(this.scene, this.camera);
  }
}
