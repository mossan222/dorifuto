// Pseudo headlights (SPEC_TOUGE_COURSE 3.5): no SpotLight (that would change the light set → every material
// recompiles, and costs every pixel). Instead an additive light pool lies on the road ahead of the car: a
// ROWS × COLS grid from NEAR to FAR metres, widening like a beam, each vertex dropped onto the road surface
// (track projection; the terrain off the road) every frame. It turns with the car body, so the beam swings
// with a drift. Vertex colours carry the falloff (bright a little ahead, fading to the sides and the far
// end). One draw call; shown only in the night environment.
import * as THREE from 'three';
import { HEADLIGHT } from '../../config/touge';
import { clamp } from '../../physics/math2d';
import { createTrackFrame, type Track } from '../../physics/track/Track';

export interface HeadlightPose {
  x: number;
  y: number;
  z: number;
  heading: number;
}

const frame = createTrackFrame();

export class HeadlightPool {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly cfg = HEADLIGHT;

  constructor() {
    const c = this.cfg;
    const vx = c.COLS + 1;
    const vz = c.ROWS + 1;
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(vx * vz * 3), 3);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    const col = new Float32Array(vx * vz * 3);
    const tint = new THREE.Color(c.COLOR);
    for (let j = 0; j < vz; j++) {
      const u = j / c.ROWS; // 0 near … 1 far
      const along = u < c.PEAK ? u / c.PEAK : 1 - (u - c.PEAK) / (1 - c.PEAK);
      for (let i = 0; i < vx; i++) {
        const w = (i / c.COLS) * 2 - 1; // −1 … 1 across
        const k = c.INTENSITY * Math.max(0, along) ** 0.8 * (1 - w * w);
        col.set([tint.r * k, tint.g * k, tint.b * k], (i + j * vx) * 3);
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const idx: number[] = [];
    for (let j = 0; j < c.ROWS; j++) {
      for (let i = 0; i < c.COLS; i++) {
        const a = i + j * vx;
        idx.push(a, a + vx, a + 1, a + 1, a + vx, a + vx + 1);
      }
    }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    );
    this.mesh.name = 'headlights';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /**
   * Lay the pool ahead of the car. sHint: the car's track position (projection hint); groundAt: terrain
   * height off the road (null = clamp to the road edge height).
   */
  update(pose: HeadlightPose, track: Track, sHint: number, groundAt: ((x: number, z: number) => number) | null): void {
    const c = this.cfg;
    const sh = Math.sin(pose.heading);
    const ch = Math.cos(pose.heading);
    const arr = this.pos.array as Float32Array;
    for (let j = 0; j <= c.ROWS; j++) {
      const u = j / c.ROWS;
      const f = c.NEAR + (c.FAR - c.NEAR) * u;
      const half = c.HALF_W_NEAR + (c.HALF_W_FAR - c.HALF_W_NEAR) * u;
      for (let i = 0; i <= c.COLS; i++) {
        const l = ((i / c.COLS) * 2 - 1) * half; // + = right
        const x = pose.x + sh * f - ch * l;
        const z = pose.z + ch * f + sh * l;
        const fr = track.project(x, z, sHint + f, frame);
        const wl = track.wallLeft(fr.s);
        const wr = track.wallRight(fr.s);
        let y = fr.y - clamp(fr.d, wl, wr) * Math.sin(fr.bank);
        if ((fr.d < wl || fr.d > wr) && groundAt) y = Math.min(y, groundAt(x, z));
        const v = (i + j * (c.COLS + 1)) * 3;
        arr[v] = x;
        arr[v + 1] = y + c.LIFT;
        arr[v + 2] = z;
      }
    }
    this.pos.needsUpdate = true;
  }
}
