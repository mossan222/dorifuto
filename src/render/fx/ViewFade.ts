// Snapshot crossfade for camera view switches (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 3.3): the scene is drawn
// once into a half-resolution target with the camera / meshes as they were, then that picture is laid over
// the new view and faded out. The switch frame itself (camera passing through the body) is never shown.
// Full-screen overlay pass (Renderer.overlays); the target is allocated on first use (ensure) and reused.
import * as THREE from 'three';
import type { OverlayPass } from '../Renderer';

const size = new THREE.Vector2();

export class ViewFade implements OverlayPass {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private rt: THREE.WebGLRenderTarget | null = null;
  private readonly mat = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false, opacity: 0 });
  private t = 0;
  private dur = 0;

  constructor() {
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  get visible(): boolean {
    return this.dur > 0 && this.t < this.dur;
  }

  /** Current overlay opacity (debug / tests). */
  get opacity(): number {
    return this.visible ? this.mat.opacity : 0;
  }

  /** Allocate (or resize) the half-resolution target. */
  ensure(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
    gl.getDrawingBufferSize(size);
    const w = Math.max(1, Math.floor(size.x / 2));
    const h = Math.max(1, Math.floor(size.y / 2));
    if (!this.rt) {
      // half float: the picture is stored before tone mapping (the overlay maps it like the scene)
      this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true });
      this.mat.map = this.rt.texture;
      this.mat.needsUpdate = true;
    } else if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    return this.rt;
  }

  /** Draw the scene now (camera / meshes still as last frame) and fade it out over `seconds`. */
  capture(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, seconds: number): void {
    const rt = this.ensure(gl);
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(rt);
    gl.render(scene, camera);
    gl.setRenderTarget(prev);
    this.t = 0;
    this.dur = Math.max(1e-3, seconds);
    this.mat.opacity = 1;
  }

  /** Ease the overlay out (real time). */
  update(realDt: number): void {
    if (!this.visible) return;
    this.t += realDt;
    const k = Math.min(1, this.t / this.dur);
    this.mat.opacity = 1 - k * (2 - k); // ease-out quad: 1 → 0
  }

  /** Drop a running fade (retry / menus). */
  stop(): void {
    this.dur = 0;
    this.t = 0;
  }
}
