// Afterfire (SPEC 6.5): blue additive flame cones (outer + core) at each exhaust tip, stretched
// along −Z by the boost envelope and source level, flickering; three quick pops when a boost fires
// (one for near misses). Attached to CarModel.exhausts, so it follows the body.
import * as THREE from 'three';
import type { BoostSourceId } from '../../config/boost';
import { AFTERFIRE } from '../../config/fx';
import { noise1 } from '../../camera/Shake';
import type { BoostEventSource } from '../../core/EventBus';
import { glowTexture } from '../textures';

interface Flame {
  outer: THREE.Mesh;
  core: THREE.Mesh;
  pop: THREE.Sprite;
}

/** Unit cone (radius 1, length 1) with its base at the origin and the tip at −Z. */
function flameGeometry(): THREE.BufferGeometry {
  return new THREE.ConeGeometry(1, 1, 10, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2);
}

export class Afterfire {
  private flames: Flame[] = [];
  private t = 0;
  private popStart = -1;
  private popCount = 0;

  constructor(exhausts: THREE.Object3D[]) {
    const a = AFTERFIRE;
    const geo = flameGeometry();
    const mat = (color: string, opacity: number) =>
      new THREE.MeshBasicMaterial({
        color,
        opacity,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
    const outerMat = mat(a.OUTER_COLOR, a.OUTER_OPACITY);
    const coreMat = mat(a.CORE_COLOR, 1);
    const popMat = new THREE.SpriteMaterial({
      map: glowTexture(),
      color: a.POP_COLOR,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    });
    for (const tip of exhausts) {
      const outer = new THREE.Mesh(geo, outerMat);
      const core = new THREE.Mesh(geo, coreMat);
      const pop = new THREE.Sprite(popMat);
      pop.scale.setScalar(a.POP_SIZE);
      for (const o of [outer, core, pop]) {
        o.visible = false;
        o.renderOrder = 3;
        tip.add(o);
      }
      this.flames.push({ outer, core, pop });
    }
  }

  /** A boost fired (boost event): schedule the pops. */
  fire(source: BoostEventSource): void {
    this.popStart = this.t;
    this.popCount = source === 'nearMiss' ? 1 : AFTERFIRE.POP_TIMES.length;
  }

  reset(): void {
    this.t = 0;
    this.popStart = -1;
    this.popCount = 0;
    for (const f of this.flames) f.outer.visible = f.core.visible = f.pop.visible = false;
  }

  /**
   * @param env boost envelope 0..1
   * @param source last boost source (flame length level)
   * @param dt game time of this frame
   */
  update(env: number, source: BoostSourceId | null, dt: number): void {
    const a = AFTERFIRE;
    this.t += dt;
    const level = source ? a.SRC_LEVEL[source] : 1;
    const len = env * (a.LEN_BASE + a.LEN_PER_LEVEL * level) * (1 + a.NOISE * noise1(this.t * a.NOISE_FREQ, 7));
    const on = len > 0.01;

    let pop = false;
    if (this.popStart >= 0) {
      const since = this.t - this.popStart;
      for (let i = 0; i < this.popCount; i++) {
        const p = a.POP_TIMES[i];
        if (since >= p && since < p + a.POP_TIME) pop = true;
      }
      if (since >= a.POP_TIMES[this.popCount - 1] + a.POP_TIME) this.popStart = -1;
    }

    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      f.outer.visible = f.core.visible = on;
      if (on) {
        // the two pipes flicker slightly out of phase
        const k = 1 + 0.08 * noise1(this.t * a.NOISE_FREQ, 11 + i);
        f.outer.scale.set(a.OUTER_RADIUS, a.OUTER_RADIUS, len * k);
        f.core.scale.set(a.CORE_RADIUS, a.CORE_RADIUS, len * k * a.CORE_LENGTH);
      }
      f.pop.visible = pop;
    }
  }
}
