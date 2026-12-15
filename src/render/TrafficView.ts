// Traffic drawing (SPEC 4.1 / 4.3): one InstancedMesh per vehicle type and part, so all traffic
// costs a fixed ~28 draw calls (incl. drop shadow plates and large unlit tail lamps). Each frame the cars within [sU − VIEW_BEHIND, sU + VIEW_AHEAD] are
// evaluated at t_render (time functions, no interpolation buffer), placed on the track surface
// (y, grade pitch, bank roll like the player) and packed into the instance slots ("pool").
// Blinkers flash at BLINK_HZ while a lane change is signalled.
import * as THREE from 'three';
import { BOSOZOKU, BOSOZOKU_VIEW } from '../config/bosozoku';
import { PALETTE } from '../config/palette';
import { GAP } from '../config/jump';
import { TRAFFIC, TRAFFIC_TYPES, TRAFFIC_VIEW, type TrafficType } from '../config/traffic';
import type { TrafficPose, TrafficSim } from '../gameplay/Traffic';
import { createTrackPoint } from '../physics/track/Track';
import { carWheelPositions, getCarGeometries } from './car/proceduralCar';
import { getBosozokuGeometries } from './car/proceduralBosozoku';
import { getTruckGeometries, truckBlinkerPositions } from './car/proceduralTruck';
import { merge, place } from './geometry';
import { glowTexture } from './textures';
import { fogResist } from './weather/fogResist';

type PartKind = 'shadow' | 'paint' | 'cargo' | 'trim' | 'glass' | 'head' | 'tail' | 'tire' | 'rim';

interface Batch {
  parts: { kind: PartKind; geo: THREE.BufferGeometry }[];
  blinkGeo: THREE.BufferGeometry;
  meshes: THREE.InstancedMesh[];
  paint: THREE.InstancedMesh | null;
  blink: THREE.InstancedMesh | null;
  capacity: number;
  count: number;
  blinkCount: number;
}

type BatchType = Exclude<TrafficType, 'bosozoku'>;
const TYPES: BatchType[] = ['sedan', 'van', 'truck'];
const SHADOW_PARTS: ReadonlySet<PartKind> = new Set(['paint', 'cargo', 'trim', 'tire']);

const tp = createTrackPoint();
const pose: TrafficPose = { active: false, s: 0, d: 0, heading: 0, x: 0, z: 0, signal: 0 };
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const SCALE = new THREE.Vector3(1, 1, 1);
const MIRROR_X = new THREE.Vector3(-1, 1, 1);
const mat = new THREE.Matrix4();

function lampBox(x: number, y: number, z: number, size: readonly [number, number, number] = TRAFFIC_VIEW.blinkerSize): THREE.BufferGeometry {
  const [w, h, d] = size;
  const g = place(new THREE.BoxGeometry(w, h, d), x, y, z);
  g.deleteAttribute('uv');
  return g;
}

/**
 * Large unlit tail lamps (far visibility), replacing the model's small ones. Cars: a pair on the
 * rear panel (+ the van's high-mount lamp); trucks: a pair on the cargo door + top corner markers.
 */
function tailLamps(type: TrafficType): THREE.BufferGeometry {
  const { length, width: W, height: H } = TRAFFIC_TYPES[type];
  const v = TRAFFIC_VIEW;
  const z = -length / 2 - v.tailLampDepth / 2 + 0.02;
  const w = W * v.tailLampWidthRatio;
  const x = W / 2 - w / 2 - 0.06;
  const size: [number, number, number] = [w, v.tailLampHeight, v.tailLampDepth];
  const y = type === 'truck' ? 1.3 : 0.72;
  const boxes = [lampBox(x, y, z, size), lampBox(-x, y, z, size)];
  if (type === 'truck') {
    const m: [number, number, number] = [0.3, 0.22, v.tailLampDepth];
    boxes.push(lampBox(W / 2 - 0.2, H - 0.2, z, m), lampBox(-W / 2 + 0.2, H - 0.2, z, m));
  } else if (type === 'van') {
    // high-mount lamp on the sloped rear of the tall cabin (proceduralCar van: roof 1.86 m)
    boxes.push(lampBox(0, 1.76, -length / 2 + 0.34, [0.6, 0.1, v.tailLampDepth]));
  }
  return merge(boxes);
}

/** Dark plate just above the road under the footprint (contact shadow / outline). */
function dropShadow(type: TrafficType): THREE.BufferGeometry {
  const { length, width } = TRAFFIC_TYPES[type];
  const pad = TRAFFIC_VIEW.dropShadowPad;
  const g = new THREE.PlaneGeometry(width + 2 * pad, length + 2 * pad).rotateX(-Math.PI / 2);
  g.translate(0, TRAFFIC_VIEW.dropShadowY, 0);
  g.deleteAttribute('uv');
  return g;
}

/** Static parts of a type (wheels merged at their hubs) and its left-side blinker lamps. */
function buildBatch(type: BatchType): Batch {
  const spec = TRAFFIC_TYPES[type];
  let parts: Batch['parts'];
  let lamps: [number, number, number][];
  if (type === 'truck') {
    const g = getTruckGeometries(spec);
    parts = (['paint', 'cargo', 'trim', 'glass', 'head', 'tire', 'rim'] as const).map((kind) => ({ kind, geo: g[kind] }));
    lamps = truckBlinkerPositions(spec);
  } else {
    const opts = {
      style: type === 'van' ? ('van' as const) : ('sport' as const),
      length: spec.length,
      width: spec.width,
      wheelbase: type === 'van' ? TRAFFIC_VIEW.vanWheelbase : TRAFFIC_VIEW.sedanWheelbase,
    };
    const g = getCarGeometries(opts);
    const hubs = carWheelPositions(opts);
    const tire = merge(hubs.map(([x, y, z]) => g.tire.clone().translate(x, y, z)));
    const rim = merge(hubs.map(([x, y, z]) => g.rim.clone().translate(x, y, z)));
    parts = [
      { kind: 'paint', geo: g.paint },
      { kind: 'trim', geo: g.trim },
      { kind: 'glass', geo: g.glass },
      { kind: 'head', geo: g.head },
      { kind: 'tire', geo: tire },
      { kind: 'rim', geo: rim },
    ];
    const hl = spec.length / 2;
    const x = spec.width / 2 - 0.14;
    // proud of the nose / tail, below the (traffic) tail lamps
    lamps = [
      [x, 0.6, hl - 0.01],
      [x, 0.48, -hl - 0.03],
    ];
  }
  return {
    parts: [{ kind: 'shadow', geo: dropShadow(type) }, ...parts, { kind: 'tail', geo: tailLamps(type) }],
    blinkGeo: merge(lamps.map(([x, y, z]) => lampBox(x, y, z))),
    meshes: [],
    paint: null,
    blink: null,
    capacity: 0,
    count: 0,
    blinkCount: 0,
  };
}

/**
 * Bosozoku pool (SPEC 11.4 演出): at most BOSOZOKU_VIEW.MAX cars in 4 draw calls — vertex-coloured
 * body (instance colour = gang paint), additive underglow (instance colour = neon), amber hazards
 * (all on / all off at BOSO_BLINK_HZ) and passing headlights (instance colour = brightness).
 */
class BosozokuPool {
  private body: THREE.InstancedMesh;
  private neon: THREE.InstancedMesh;
  private hazard: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private paints = BOSOZOKU_VIEW.PAINTS.map((c) => new THREE.Color(c));
  private neons = BOSOZOKU_VIEW.NEON.map((c) => new THREE.Color(c));
  private headColor = new THREE.Color();
  count = 0;

  constructor(root: THREE.Group) {
    const g = getBosozokuGeometries();
    const n = BOSOZOKU_VIEW.MAX;
    const mk = (geo: THREE.BufferGeometry, m: THREE.Material, colored: boolean) => {
      const im = new THREE.InstancedMesh(geo, m, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.count = 0;
      if (colored) {
        for (let i = 0; i < n; i++) im.setColorAt(i, this.paints[0]);
        im.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      }
      root.add(im);
      return im;
    };
    this.neon = mk(
      g.neon,
      new THREE.MeshBasicMaterial({
        map: glowTexture(),
        transparent: true,
        opacity: BOSOZOKU_VIEW.NEON_OPACITY,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      true,
    );
    this.body = mk(g.body, new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 90, specular: '#666666', flatShading: true }), true);
    this.body.castShadow = TRAFFIC_VIEW.castShadow;
    this.hazard = mk(g.hazard, new THREE.MeshBasicMaterial({ color: PALETTE.blinker }), false);
    this.head = mk(g.head, new THREE.MeshBasicMaterial({ color: PALETTE.headlight }), true);
  }

  /** Add one car (k = its index in the gang: paint / neon / passing phase). */
  add(m: THREE.Matrix4, k: number, t: number): void {
    if (this.count >= BOSOZOKU_VIEW.MAX) return;
    const v = BOSOZOKU_VIEW;
    const i = this.count++;
    this.body.setMatrixAt(i, m);
    this.neon.setMatrixAt(i, m);
    this.hazard.setMatrixAt(i, m);
    this.head.setMatrixAt(i, m);
    this.body.setColorAt(i, this.paints[k % this.paints.length]);
    this.neon.setColorAt(i, this.neons[k % this.neons.length]);
    // passing: two quick flashes per PASS_PERIOD, dim in between
    const ph = (((t + k * v.PASS_OFFSET) % v.PASS_PERIOD) + v.PASS_PERIOD) % v.PASS_PERIOD;
    const on = ph < v.PASS_FLASH || (ph >= 2 * v.PASS_FLASH && ph < 3 * v.PASS_FLASH);
    this.headColor.setScalar(on ? 1 : v.PASS_DIM);
    this.head.setColorAt(i, this.headColor);
  }

  flush(t: number): void {
    const n = this.count;
    const hazardOn = Math.floor(t * BOSOZOKU.BOSO_BLINK_HZ * 2) % 2 === 0;
    for (const m of [this.body, this.neon, this.hazard, this.head]) {
      m.count = m === this.hazard && !hazardOn ? 0 : n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
}

export class TrafficView {
  readonly root = new THREE.Group();
  private batches: Record<BatchType, Batch>;
  private boso: BosozokuPool;
  private materials: Record<PartKind, THREE.Material>;
  private blinkMat: THREE.MeshBasicMaterial;
  private paints: THREE.Color[];

  constructor() {
    this.root.name = 'traffic';
    this.materials = {
      shadow: new THREE.MeshBasicMaterial({
        color: PALETTE.trafficShadow,
        transparent: true,
        opacity: TRAFFIC_VIEW.dropShadowOpacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      paint: new THREE.MeshPhongMaterial({ color: '#ffffff', shininess: 50, specular: '#444444', flatShading: true }),
      cargo: new THREE.MeshLambertMaterial({ color: PALETTE.truckCargo, flatShading: true }),
      trim: new THREE.MeshLambertMaterial({ color: PALETTE.truckChassis, flatShading: true }),
      glass: new THREE.MeshPhongMaterial({ color: PALETTE.glass, shininess: 120, specular: '#9fb8d6', flatShading: true }),
      head: fogResist(new THREE.MeshBasicMaterial({ color: PALETTE.headlight })),
      tail: fogResist(new THREE.MeshBasicMaterial({ color: PALETTE.trafficTail })),
      tire: new THREE.MeshLambertMaterial({ color: PALETTE.tire, flatShading: true }),
      rim: new THREE.MeshPhongMaterial({ color: PALETTE.rim, shininess: 50, flatShading: true }),
    };
    this.blinkMat = new THREE.MeshBasicMaterial({ color: PALETTE.blinker, side: THREE.DoubleSide });
    this.paints = PALETTE.trafficPaints.map((c) => new THREE.Color(c));
    this.batches = { sedan: buildBatch('sedan'), van: buildBatch('van'), truck: buildBatch('truck') };
    this.boso = new BosozokuPool(this.root);
    for (const t of TYPES) this.ensureCapacity(this.batches[t], TRAFFIC_VIEW.initialCapacity);
  }

  /** Make room for every car of a (new) course: instance slots never need to grow in the loop. */
  setSim(sim: TrafficSim): void {
    for (const t of TYPES) {
      let n = 0;
      for (const c of sim.cars) if (c.type === t) n++;
      this.ensureCapacity(this.batches[t], n);
    }
  }

  private ensureCapacity(b: Batch, n: number): void {
    if (n <= b.capacity) return;
    for (const m of b.meshes) {
      this.root.remove(m);
      m.dispose();
    }
    if (b.blink) {
      this.root.remove(b.blink);
      b.blink.dispose();
    }
    b.capacity = n;
    b.meshes = b.parts.map(({ kind, geo }) => {
      const m = new THREE.InstancedMesh(geo, this.materials[kind], n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false; // instances move every frame; the bounding sphere would be stale
      m.castShadow = TRAFFIC_VIEW.castShadow && SHADOW_PARTS.has(kind);
      m.count = 0;
      this.root.add(m);
      return m;
    });
    b.paint = b.meshes[b.parts.findIndex((p) => p.kind === 'paint')];
    for (let i = 0; i < n; i++) b.paint.setColorAt(i, this.paints[0]);
    b.paint.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    b.blink = new THREE.InstancedMesh(b.blinkGeo, this.blinkMat, n);
    b.blink.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    b.blink.frustumCulled = false;
    b.blink.count = 0;
    this.root.add(b.blink);
  }

  /**
   * @param tRender world time to draw at (t_prev + alpha·dt)
   * @param playerSU the player's progress (view window centre)
   * @param lift visual height over the deck at (s, speed): jump ramps / flights / dropped decks (SPEC 11.2)
   */
  update(sim: TrafficSim, tRender: number, playerSU: number, lift?: (s: number, v: number) => number): void {
    const batches = this.batches;
    for (const t of TYPES) batches[t].count = batches[t].blinkCount = 0;
    this.boso.count = 0;
    let gang = 0; // index among the bosozoku cars (stable: sim.cars keeps its order)
    const blinkOn = Math.floor(tRender * TRAFFIC.BLINK_HZ * 2) % 2 === 0;
    const track = sim.track;
    for (let i = 0; i < sim.cars.length; i++) {
      const c = sim.cars[i];
      const boso = c.type === 'bosozoku';
      const gangIndex = boso ? gang++ : 0;
      sim.poseAt(i, tRender, pose);
      if (!pose.active) continue;
      const ds = sim.deltaS(pose, playerSU);
      if (ds < -TRAFFIC.VIEW_BEHIND || ds > TRAFFIC.VIEW_AHEAD) continue;
      const b = boso ? null : batches[c.type as BatchType];
      if (b && b.count >= b.capacity) continue;
      // v1.3 (SPEC 13.5): cars shrink away / grow back at the ends of a gap's closed window
      const k = sim.closureScale(pose.s, c.vLong, GAP.GAP_TRAFFIC_FADE);
      if (k <= 0) continue;
      track.sampleAt(pose.s, tp);
      const h = lift ? lift(pose.s, c.vLong) : 0;
      pos.set(pose.x, tp.y - pose.d * Math.sin(tp.bank) + h, pose.z);
      euler.set(-Math.atan(tp.grade), pose.heading, tp.bank);
      quat.setFromEuler(euler);
      mat.compose(pos, quat, SCALE.setScalar(k));
      if (!b) {
        this.boso.add(mat, gangIndex, tRender);
        continue;
      }
      const slot = b.count++;
      for (const m of b.meshes) m.setMatrixAt(slot, mat);
      b.paint!.setColorAt(slot, this.paints[c.id % this.paints.length]);
      if (pose.signal !== 0 && blinkOn) {
        // lamps are modelled on the left (+X) side; mirror them for a right signal
        if (pose.signal > 0) mat.compose(pos, quat, MIRROR_X.set(-k, k, k));
        b.blink!.setMatrixAt(b.blinkCount++, mat);
      }
    }
    for (const t of TYPES) {
      const b = batches[t];
      for (const m of b.meshes) {
        m.count = b.count;
        m.instanceMatrix.needsUpdate = true;
      }
      b.paint!.instanceColor!.needsUpdate = true;
      b.blink!.count = b.blinkCount;
      b.blink!.instanceMatrix.needsUpdate = true;
    }
    this.boso.flush(tRender);
  }
}
