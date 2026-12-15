// Pseudo headlights (SPEC_TOUGE_COURSE 3.5): no SpotLight (that would change the light set → every material
// recompiles, and costs every pixel). Instead an additive light pool lies on the road ahead of the car: a
// ROWS × COLS grid from NEAR to FAR metres, widening like a beam, each vertex dropped onto the road surface
// (track projection; the terrain off the road) every frame. Each column is projected row by row with the
// previous row's s as the hint, so the grid follows the road through hairpins and over crests / dips
// (pitch and roll come from the vertices themselves). It turns with the car body, so the beam swings with a
// drift. Vertex colours carry the falloff (bright a little ahead, fading to the sides and the far end) and
// fade out within EDGE_FADE beyond the wall line, so no lit sheet hangs over a shoulder or a slope. One draw
// call; shown only in the night environment.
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
  private readonly col: THREE.BufferAttribute;
  /** Falloff colours (before the off-road fade). */
  private readonly base: Float32Array;
  /** Per column: s of the previous row (projection hint). */
  private readonly hint: Float64Array;
  private readonly cfg = HEADLIGHT;
  /** v1.7 weather: beam length multiplier (wet road / fog). */
  private farMul = 1;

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
    this.base = col;
    this.col = new THREE.BufferAttribute(col.slice(), 3);
    this.col.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('color', this.col);
    this.hint = new Float64Array(vx);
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

  /** v1.7 weather: brightness (material colour, a uniform × the vertex colours) and length multipliers. */
  setWeather(mul: number, farMul: number): void {
    (this.mesh.material as THREE.MeshBasicMaterial).color.setScalar(mul);
    this.farMul = farMul;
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
    const col = this.col.array as Float32Array;
    this.hint.fill(sHint + c.NEAR);
    for (let j = 0; j <= c.ROWS; j++) {
      const u = j / c.ROWS;
      const f = c.NEAR + (c.FAR * this.farMul - c.NEAR) * u;
      const half = c.HALF_W_NEAR + (c.HALF_W_FAR - c.HALF_W_NEAR) * u;
      for (let i = 0; i <= c.COLS; i++) {
        const l = ((i / c.COLS) * 2 - 1) * half; // + = right
        const x = pose.x + sh * f - ch * l;
        const z = pose.z + ch * f + sh * l;
        const fr = track.project(x, z, this.hint[i], frame);
        this.hint[i] = fr.s;
        const wl = track.wallLeft(fr.s);
        const wr = track.wallRight(fr.s);
        let y = fr.y - clamp(fr.d, wl, wr) * Math.sin(fr.bank);
        const out = Math.max(0, wl - fr.d, fr.d - wr); // m beyond the wall line
        if (out > 0 && groundAt) y = Math.min(y, groundAt(x, z));
        const k = clamp(1 - out / c.EDGE_FADE, 0, 1);
        const v = (i + j * (c.COLS + 1)) * 3;
        arr[v] = x;
        arr[v + 1] = y + c.LIFT;
        arr[v + 2] = z;
        col[v] = this.base[v] * k;
        col[v + 1] = this.base[v + 1] * k;
        col[v + 2] = this.base[v + 2] * k;
      }
    }
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
  }
}
