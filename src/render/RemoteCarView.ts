// Remote cars of a room race (SPEC 16.7): the player's hatchback (same shape as proceduralCar) in the
// slot colour, see-through (no collision, no shadow). Kept cheap: the body is one merged vertex-coloured
// mesh and the tail lamps a second one, so a remote costs 2 draw calls (3 remotes: +6); a glow sprite
// (drift sparks in the mini-turbo colour / afterfire while boosting) and a smoke puff (crash) only show
// when needed. Wheels do not turn. v1.5: the racer's skin (synced skinId; unknown → the default hatchback in
// the slot colour); a skin body keeps its own colours (the slot colour stays on the name tag / HUD).
import * as THREE from 'three';
import { AFTERFIRE } from '../config/fx';
import { PALETTE } from '../config/palette';
import { getSkin, type SkinId } from '../config/skins';
import { TUNING } from '../config/tuning';
import { getCarGeometries, carWheelPositions } from './car/proceduralCar';
import type { CarModelOptions } from './car/CarMesh';
import { merge, painted } from './geometry';
import { glowTexture } from './textures';
import { fogResist } from './weather/fogResist';

const OPTS: CarModelOptions = { length: TUNING.CAR_LENGTH, width: TUNING.CAR_WIDTH, wheelbase: TUNING.WHEELBASE, castShadow: false };
const DRIFT_COLORS = [PALETTE.sparkDust, PALETTE.mt1, PALETTE.mt2, PALETTE.mt3];
const TAIL_IDLE = '#5a0a0d';
const TAIL_BRAKE = '#ff3030';
const TAIL_BOOST = '#ff7a7a';
const SMOKE_COLOR = '#d8d8d8';

const bodyCache = new Map<string, THREE.BufferGeometry>();

/** Body + wheels of the car, merged, painted with `paint` (cached per skin × colour). */
function bodyGeometry(paint: string, skinId: SkinId): THREE.BufferGeometry {
  const skin = getSkin(skinId);
  const key = `${skin.id}:${paint}`;
  let g = bodyCache.get(key);
  if (g) return g;
  const geo = getCarGeometries({ ...OPTS, style: skin.style });
  const own = skin.id !== 'default';
  const c = skin.colors;
  const parts = [
    painted(geo.paint.clone(), own ? c.paint : paint),
    painted(geo.trim.clone(), PALETTE.carTrim),
    painted(geo.glass.clone(), PALETTE.glass),
    painted(geo.head.clone(), PALETTE.headlight),
    painted(geo.reverse.clone(), '#8a8f96'),
  ];
  if (geo.paint2) parts.push(painted(geo.paint2.clone(), c.paint2 ?? PALETTE.carTrim));
  if (geo.chrome) parts.push(painted(geo.chrome.clone(), c.chrome ?? PALETTE.rim));
  for (const [x, y, z] of carWheelPositions(OPTS)) {
    parts.push(painted(geo.tire.clone().translate(x, y, z), PALETTE.tire));
    parts.push(painted(geo.rim.clone().translate(x, y, z), PALETTE.rim));
  }
  g = merge(parts);
  bodyCache.set(key, g);
  return g;
}

export class RemoteCarView {
  readonly root = new THREE.Group();
  private readonly bodyMat: THREE.MeshLambertMaterial;
  private readonly tailMat: THREE.MeshBasicMaterial;
  private readonly glow: THREE.Sprite;
  private readonly glowMat: THREE.SpriteMaterial;
  private readonly smoke: THREE.Sprite;
  private readonly smokeMat: THREE.SpriteMaterial;
  private opacity = -1;
  private tail = '';
  private time = 0;
  private smokeT = 0;

  /** @param skinId the racer's skin (sanitised by the caller; the default for unknown ids) */
  constructor(color: string, skinId: SkinId = 'default') {
    this.bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, flatShading: true });
    const body = new THREE.Mesh(bodyGeometry(color, skinId), this.bodyMat);
    body.renderOrder = 2;
    this.tailMat = fogResist(new THREE.MeshBasicMaterial({ color: TAIL_IDLE, transparent: true, depthWrite: false }));
    const tail = new THREE.Mesh(getCarGeometries({ ...OPTS, style: getSkin(skinId).style }).tail, this.tailMat);
    tail.renderOrder = 2;
    this.root.add(body, tail);
    this.glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: DRIFT_COLORS[0], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.glow = new THREE.Sprite(this.glowMat);
    this.glow.visible = false;
    this.root.add(this.glow);
    this.smokeMat = new THREE.SpriteMaterial({ map: glowTexture(), color: SMOKE_COLOR, transparent: true, depthWrite: false, opacity: 0.5 });
    this.smoke = new THREE.Sprite(this.smokeMat);
    this.smoke.visible = false;
    this.root.add(this.smoke);
    this.root.rotation.order = 'YXZ';
    this.root.visible = false;
  }

  set visible(on: boolean) {
    this.root.visible = on;
  }

  get visible(): boolean {
    return this.root.visible;
  }

  setPose(x: number, y: number, z: number, yaw: number, pitch: number, bank: number): void {
    this.root.position.set(x, y, z);
    this.root.rotation.set(pitch, yaw, bank);
  }

  setOpacity(o: number): void {
    if (o === this.opacity) return;
    this.opacity = o;
    this.bodyMat.opacity = o;
    this.tailMat.opacity = o;
    this.glowMat.opacity = Math.min(1, o + 0.1);
  }

  /** Lamps and effects from the frame flags; `dt` drives the flicker / smoke growth. */
  setEffects(f: { brake: boolean; boost: boolean; drifting: boolean; mtLevel: number; crashed: boolean }, dt: number): void {
    this.time += dt;
    const tail = f.brake ? TAIL_BRAKE : f.boost ? TAIL_BOOST : TAIL_IDLE;
    if (tail !== this.tail) {
      this.tail = tail;
      this.tailMat.color.set(tail);
    }
    const flicker = 0.75 + 0.25 * Math.sin(this.time * 40);
    if (f.drifting) {
      this.glowMat.color.set(DRIFT_COLORS[f.mtLevel & 3]);
      this.glow.position.set(0, 0.35, -TUNING.WHEELBASE / 2);
      this.glow.scale.set(TUNING.CAR_WIDTH * 1.3 * flicker, 0.9 * flicker, 1);
      this.glow.visible = true;
    } else if (f.boost) {
      this.glowMat.color.set(AFTERFIRE.OUTER_COLOR);
      this.glow.position.set(0, 0.32, -TUNING.CAR_LENGTH / 2 - 0.4);
      this.glow.scale.setScalar(1.1 * flicker);
      this.glow.visible = true;
    } else this.glow.visible = false;
    if (f.crashed) {
      this.smokeT = Math.min(this.smokeT + dt, 3);
      const k = 1 + this.smokeT;
      this.smoke.position.set(0, 1 + this.smokeT * 0.5, 0);
      this.smoke.scale.setScalar(2.2 * k);
      this.smokeMat.opacity = 0.45 * Math.max(0.2, 1 - this.smokeT / 4);
      this.smoke.visible = true;
    } else {
      this.smokeT = 0;
      this.smoke.visible = false;
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.bodyMat.dispose();
    this.tailMat.dispose();
    this.glowMat.dispose();
    this.smokeMat.dispose();
  }
}
