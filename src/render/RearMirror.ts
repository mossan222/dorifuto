// v1.7 small rear mirror in the cockpit view (docs/SPEC_WEATHER_AND_REAR_VIEW.md 2.4; an option — the radar is
// the default). A fixed MIRROR.W × MIRROR.H render target (any DPR, no MSAA) drawn every EVERY frames from
// just behind the eye point looking back, before the main pass (Renderer.prePass), with the own car, the
// headlight pool, rain, effects and the heavy scenery (CourseView.mirrorHide) hidden and the shadow map not
// redrawn. Shown as one overlay quad (1 draw call, Renderer.overlays) over the HUD slot under the progress
// bar, flipped left-right and tone-mapped there (render targets are drawn linear). Never recompiles: the
// rear pass uses the scene's own programs and the quad is compiled in the warm-up (overlay scene).
import * as THREE from 'three';
import { MIRROR } from '../config/rearView';
import { DEG } from '../physics/math2d';
import type { OverlayPass } from './Renderer';

export interface MirrorPose {
  /** Main (cockpit) camera position. */
  eye: THREE.Vector3;
  /** Car heading (rad; forward = (sin h, 0, cos h)). */
  heading: number;
  /** Current fog far end (the mirror never sees further). */
  fogFar: number;
}

const look = new THREE.Vector3();

export class RearMirror implements OverlayPass {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly target: THREE.WebGLRenderTarget;
  readonly rearCamera: THREE.PerspectiveCamera;
  private readonly quad: THREE.Mesh;
  /** Drawn this frame (cockpit view, setting 'mirror', not fallen back). */
  active = false;
  private frame = 0;
  private hasImage = false;
  private readonly saved: boolean[] = [];

  constructor(private readonly every: number = MIRROR.EVERY) {
    this.target = new THREE.WebGLRenderTarget(MIRROR.W, MIRROR.H, { samples: 0, depthBuffer: true });
    this.rearCamera = new THREE.PerspectiveCamera(MIRROR.V_FOV, MIRROR.W / MIRROR.H, MIRROR.NEAR, MIRROR.FAR);
    const tex = this.target.texture;
    tex.repeat.set(-1, 1); // mirror image
    tex.offset.set(1, 0);
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: tex, depthTest: false, depthWrite: false, toneMapped: true }),
    );
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** Overlay drawn when active and something was rendered. */
  get visible(): boolean {
    return this.active && this.hasImage;
  }

  /** Place the quad over a screen rectangle (CSS px of the slot, relative to the canvas). */
  layout(rect: { left: number; top: number; width: number; height: number }, canvasW: number, canvasH: number): void {
    if (!(canvasW > 0 && canvasH > 0)) return;
    const sx = rect.width / canvasW;
    const sy = rect.height / canvasH;
    const cx = ((rect.left + rect.width / 2) / canvasW) * 2 - 1;
    const cy = 1 - ((rect.top + rect.height / 2) / canvasH) * 2;
    this.quad.scale.set(sx, sy, 1);
    this.quad.position.set(cx, cy, 0);
  }

  /** Turn on / off (off forgets the last image so a stale frame never shows when it comes back). */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.frame = 0;
    if (!on) this.hasImage = false;
  }

  /**
   * Renderer.prePass: the rear view into the target every `every` frames.
   * @param hide objects hidden during the pass (restored after)
   */
  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, pose: MirrorPose, hide: readonly THREE.Object3D[]): boolean {
    if (!this.active) return false;
    const due = this.frame % this.every === 0;
    this.frame++;
    if (!due && this.hasImage) return false;
    const cam = this.rearCamera;
    const sh = Math.sin(pose.heading);
    const ch = Math.cos(pose.heading);
    const [ox, oy, oz] = MIRROR.EYE_OFFSET;
    // car-local +X = left = (cos h, 0, −sin h), +Z = forward = (sin h, 0, cos h)
    cam.position.set(pose.eye.x + ox * ch + oz * sh, pose.eye.y + oy, pose.eye.z - ox * sh + oz * ch);
    const far = Math.min(MIRROR.FAR, pose.fogFar);
    if (cam.far !== far) {
      cam.far = far;
      cam.updateProjectionMatrix();
    }
    look.set(cam.position.x - sh * 10, cam.position.y - Math.tan(MIRROR.PITCH_DOWN * DEG) * 10, cam.position.z - ch * 10);
    cam.lookAt(look);
    cam.updateMatrixWorld();
    this.saved.length = 0;
    for (const o of hide) {
      this.saved.push(o.visible);
      o.visible = false;
    }
    const autoShadow = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(this.target);
    gl.clear();
    gl.render(scene, cam);
    gl.setRenderTarget(prev);
    gl.shadowMap.autoUpdate = autoShadow;
    for (let i = 0; i < hide.length; i++) hide[i].visible = this.saved[i];
    this.hasImage = true;
    return true;
  }

  dispose(): void {
    this.target.dispose();
    this.quad.geometry.dispose();
    (this.quad.material as THREE.Material).dispose();
  }
}
