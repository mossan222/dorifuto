// Ghost car (SPEC 5.5): the player's model in translucent cyan at the recorded pose, no collision.
// Brake lamps from the flags, a simple drift glow at the rear wheels in the mini-turbo colour, and
// fainter when the player is within GHOST.NEAR_DIST. Pitch / bank follow the track at the ghost's sU.
import * as THREE from 'three';
import { GHOST } from '../config/ghost';
import { PALETTE } from '../config/palette';
import { TUNING } from '../config/tuning';
import { GHOST_FLAG, ghostMtLevel, type GhostSample } from '../gameplay/Ghost';
import { createTrackPoint, type Track } from '../physics/track/Track';
import { createCarModel, type CarLights, type CarModel } from './car/CarMesh';

const tmpPoint = createTrackPoint();
const DRIFT_COLORS = [PALETTE.sparkDust, PALETTE.mt1, PALETTE.mt2, PALETTE.mt3];

export class GhostView {
  readonly root = new THREE.Group();
  private readonly model: CarModel;
  private readonly materials: THREE.Material[] = [];
  private readonly glows: THREE.Sprite[] = [];
  private readonly glowMat: THREE.SpriteMaterial;
  private readonly lights: CarLights = { brake: false, reverse: false, boost: false };
  private opacity = -1;
  private time = 0;

  /** @param color ghost tint (the PB ghost: GHOST.COLOR; the online #1: GHOST.TOP_COLOR, SPEC 15.11) */
  constructor(color: string = GHOST.COLOR) {
    this.model = createCarModel({
      length: TUNING.CAR_LENGTH,
      width: TUNING.CAR_WIDTH,
      wheelbase: TUNING.WHEELBASE,
      paint: color,
      castShadow: false,
    });
    const tint = new THREE.Color(color);
    const seen = new Set<THREE.Material>();
    this.model.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.renderOrder = 2;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (seen.has(m)) continue;
        seen.add(m);
        m.transparent = true;
        m.depthWrite = false;
        const c = (m as THREE.MeshLambertMaterial).color;
        const emissive = (m as THREE.MeshLambertMaterial).emissive;
        // everything but the lamps takes the ghost colour
        if (c && !(emissive && emissive.getHex() !== 0)) c.lerp(tint, 0.65);
        this.materials.push(m);
      }
    });
    this.root.add(this.model.root);
    this.root.rotation.order = 'YXZ';

    this.glowMat = new THREE.SpriteMaterial({
      color: DRIFT_COLORS[0],
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    for (const x of [-1, 1]) {
      const s = new THREE.Sprite(this.glowMat);
      s.position.set((x * TUNING.CAR_WIDTH) / 2, 0.35, -TUNING.WHEELBASE / 2);
      s.scale.setScalar(0.9);
      s.visible = false;
      this.glows.push(s);
      this.root.add(s);
    }
    this.root.visible = false;
    this.setOpacity(GHOST.OPACITY);
  }

  private setOpacity(o: number): void {
    if (o === this.opacity) return;
    this.opacity = o;
    for (const m of this.materials) m.opacity = o;
  }

  hide(): void {
    this.root.visible = false;
  }

  get visible(): boolean {
    return this.root.visible;
  }

  /** World position of the ghost (name tag anchor). */
  get position(): THREE.Vector3 {
    return this.root.position;
  }

  /**
   * @param s interpolated ghost sample
   * @param px / pz player position (fades the ghost when close)
   * @param dt visual dt (glow flicker)
   */
  sync(s: GhostSample, track: Track, px: number, pz: number, dt: number): void {
    this.root.visible = true;
    track.sampleAt(track.wrapS(s.sU), tmpPoint);
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-Math.atan(tmpPoint.grade), s.heading, tmpPoint.bank);
    const near = Math.hypot(px - s.x, pz - s.z) < GHOST.NEAR_DIST;
    this.setOpacity(near ? GHOST.NEAR_OPACITY : GHOST.OPACITY);
    this.lights.brake = (s.flags & GHOST_FLAG.BRAKE) !== 0;
    this.lights.boost = (s.flags & GHOST_FLAG.BOOST) !== 0;
    this.model.setLights(this.lights);
    const drifting = (s.flags & GHOST_FLAG.DRIFT) !== 0;
    this.time += dt;
    if (drifting) this.glowMat.color.set(DRIFT_COLORS[ghostMtLevel(s.flags)]);
    const flicker = 0.75 + 0.25 * Math.sin(this.time * 40);
    for (const g of this.glows) {
      g.visible = drifting;
      g.scale.setScalar(0.9 * flicker);
    }
  }
}
