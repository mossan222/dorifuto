// Skid marks (SPEC 6.7): two dark strips behind the rear wheels while drifting. A ring buffer of
// SKID.SEGMENTS quads (both wheels share it); the oldest marks are overwritten. Cleared on retry.
import * as THREE from 'three';
import { SKID } from '../../config/fx';

export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly cap = SKID.SEGMENTS;
  private readonly pos: Float32Array;
  private readonly attr: THREE.BufferAttribute;
  private readonly geo: THREE.BufferGeometry;
  private next = 0; // ring write index (segment)
  private used = 0; // segments written (≤ cap)
  /** Per wheel: last strip point (left edge xyz, right edge xyz, centre xz) and whether it is valid. */
  private readonly last = new Float32Array(2 * 8);
  private readonly valid = [false, false];
  private dirtyFrom = -1;
  private dirtyTo = -1;
  private wrapped = false;

  constructor() {
    this.pos = new Float32Array(this.cap * 4 * 3);
    const idx = new Uint32Array(this.cap * 6);
    for (let i = 0; i < this.cap; i++) {
      const v = i * 4;
      idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    this.geo = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.attr);
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(
      this.geo,
      new THREE.MeshBasicMaterial({
        color: SKID.COLOR,
        transparent: true,
        opacity: SKID.OPACITY,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
  }

  /** Segments currently drawn. */
  get count(): number {
    return this.used;
  }

  clear(): void {
    this.next = this.used = 0;
    this.valid[0] = this.valid[1] = false;
    this.geo.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  /**
   * @param on drifting this frame (false breaks the strips)
   * @param wheels rear wheel contact points [x, y, z] × 2 (world)
   * @param dirX / dirZ unit travel direction (marks are WIDTH wide across it)
   */
  update(on: boolean, wheels: Float32Array, dirX: number, dirZ: number): void {
    this.dirtyFrom = this.dirtyTo = -1;
    this.wrapped = false;
    if (!on) {
      this.valid[0] = this.valid[1] = false;
      return;
    }
    const hw = SKID.WIDTH / 2;
    // left of the travel direction (car-local +X convention): (dirZ, −dirX)
    const lx = dirZ * hw;
    const lz = -dirX * hw;
    for (let w = 0; w < 2; w++) {
      const x = wheels[w * 3];
      const y = wheels[w * 3 + 1] + SKID.Y;
      const z = wheels[w * 3 + 2];
      const L = this.last;
      const o = w * 8;
      if (this.valid[w]) {
        if (Math.hypot(x - L[o + 6], z - L[o + 7]) < SKID.MIN_STEP) continue;
        this.writeQuad(L, o, x + lx, y, z + lz, x - lx, y, z - lz);
      }
      L[o] = x + lx;
      L[o + 1] = y;
      L[o + 2] = z + lz;
      L[o + 3] = x - lx;
      L[o + 4] = y;
      L[o + 5] = z - lz;
      L[o + 6] = x;
      L[o + 7] = z;
      this.valid[w] = true;
    }
    if (this.dirtyFrom >= 0) {
      this.attr.clearUpdateRanges();
      if (this.wrapped) this.attr.needsUpdate = true;
      else {
        this.attr.addUpdateRange(this.dirtyFrom * 12, (this.dirtyTo - this.dirtyFrom + 1) * 12);
        this.attr.needsUpdate = true;
      }
      this.geo.setDrawRange(0, this.used * 6);
      this.mesh.visible = true;
    }
  }

  private writeQuad(L: Float32Array, o: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const i = this.next;
    const p = this.pos;
    const k = i * 12;
    p[k] = L[o];
    p[k + 1] = L[o + 1];
    p[k + 2] = L[o + 2];
    p[k + 3] = L[o + 3];
    p[k + 4] = L[o + 4];
    p[k + 5] = L[o + 5];
    p[k + 6] = ax;
    p[k + 7] = ay;
    p[k + 8] = az;
    p[k + 9] = bx;
    p[k + 10] = by;
    p[k + 11] = bz;
    if (this.dirtyFrom < 0) this.dirtyFrom = this.dirtyTo = i;
    else if (i < this.dirtyFrom) this.wrapped = true;
    else this.dirtyTo = i;
    this.next = (i + 1) % this.cap;
    this.used = Math.min(this.cap, this.used + 1);
  }
}
