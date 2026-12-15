// First-person interior (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.7 / 2.9): four merged meshes built from
// primitives, body-local, right-hand drive — interior (dash with its accent lip, meter hood, A-pillars,
// door trims / panels), steering (rim, spokes, hub, 12 o'clock marker; turns with the input), the needle
// and the emissive parts (12 mini-turbo LEDs, two A-pillar glow strips, the dials). Skin colours are vertex
// colours; the dash lip sits on the sight line to the windshield base so the interior never rises above it.
import * as THREE from 'three';
import { binnacleTop, cockpitStyle, dashLip, steeringGeometry, windshieldZ } from '../../camera/cockpitLook';
import { COCKPIT, type CockpitStyle, type CockpitStyleId } from '../../config/cockpit';
import { PALETTE } from '../../config/palette';
import type { SkinCockpit } from '../../config/skins';
import { DEG } from '../../physics/math2d';
import { hexahedron, merge, painted } from '../geometry';
import { pn } from './proceduralCar';

export interface CockpitParts {
  /** Attach to the car body (body-local). */
  readonly group: THREE.Group;
  readonly interior: THREE.Mesh;
  readonly steering: THREE.Mesh;
  /** At the wheel centre, tilted toward the driver; `steerSpin.rotation.z` turns the wheel. */
  readonly steerPivot: THREE.Group;
  readonly steerSpin: THREE.Group;
  readonly needle: THREE.Mesh;
  /** At the tachometer centre facing the driver; rotation.z = needle angle. */
  readonly needlePivot: THREE.Group;
  readonly emissive: THREE.Mesh;
  /** Vertex ranges [start, count] of the 12 LEDs (left → right on screen) and the 2 pillar strips (L, R). */
  readonly ledRanges: readonly [number, number][];
  readonly stripRanges: readonly [number, number][];
  dispose(): void;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function col(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  return painted(pn(g), color);
}

function boxAt(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  return col(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
}

const o3 = new THREE.Object3D();

/** A w × h bar from a to b. */
function beam(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, a.distanceTo(b));
  o3.position.copy(a).add(b).multiplyScalar(0.5);
  o3.up.set(0, 1, 0);
  o3.lookAt(b);
  o3.updateMatrix();
  return col(g.applyMatrix4(o3.matrix), color);
}

/** Cabin half width at height y (the side walls lean in toward the roof). */
function halfWidthAt(st: CockpitStyle, y: number): number {
  const c = st.cabin;
  return c.hwB + ((c.hwT - c.hwB) * (y - c.baseY)) / (c.topY - c.baseY);
}

interface StaticGeo {
  interior: THREE.BufferGeometry;
  steering: THREE.BufferGeometry;
  needle: THREE.BufferGeometry;
  emissive: THREE.BufferGeometry;
  ledRanges: [number, number][];
  stripRanges: [number, number][];
  tach: THREE.Vector3;
}

const cache = new Map<string, StaticGeo>();

function build(st: CockpitStyle, sk: SkinCockpit): StaticGeo {
  const I = COCKPIT.interior;
  const e = st.eye;
  const c = st.cabin;
  const lip = dashLip(st);
  const bin = binnacleTop(st);
  const hwDash = halfWidthAt(st, lip.y) - 0.03;

  // ---- interior: dash slab (top edge-on from the eye), accent lip, meter hood, pillars, doors ----
  const parts: THREE.BufferGeometry[] = [];
  const db = I.DASH_BOTTOM_Y;
  const zB = c.baseZ - 0.01;
  parts.push(
    col(
      hexahedron(
        [V(hwDash, db, lip.z), V(hwDash, db, zB), V(-hwDash, db, zB), V(-hwDash, db, lip.z)],
        [V(hwDash, lip.y - I.LIP_H, lip.z), V(hwDash, c.baseY, zB), V(-hwDash, c.baseY, zB), V(-hwDash, lip.y - I.LIP_H, lip.z)],
      ),
      sk.dash,
    ),
  );
  // accent ledge on the driver's side of the lip: its far top edge is the lip itself (on the sight line)
  parts.push(boxAt(2 * hwDash, I.LIP_H, 0.03, 0, lip.y - I.LIP_H / 2, lip.z - 0.015, sk.accent));
  // meter hood: rear face toward the driver, top sloping down along the sight line (never seen from above)
  const bz = bin.z;
  const bzF = bz + I.BINNACLE_DEPTH;
  const slope = (e.y - bin.y) / (bz - e.z);
  const yF = e.y - slope * (bzF - e.z);
  const bw = I.BINNACLE_W / 2;
  const yBot = bin.y - I.BINNACLE_H;
  parts.push(
    col(
      hexahedron(
        [V(e.x + bw, yBot, bz), V(e.x + bw, yBot, bzF), V(e.x - bw, yBot, bzF), V(e.x - bw, yBot, bz)],
        [V(e.x + bw, bin.y, bz), V(e.x + bw, yF, bzF), V(e.x - bw, yF, bzF), V(e.x - bw, bin.y, bz)],
      ),
      sk.dash,
    ),
  );
  // A-pillar trims along the windshield side edges
  const P = I.PILLAR;
  // a point on the glass at height y, moved `inset` along the glass normal into the cabin (the glass leans back)
  const gy = c.topY - c.baseY;
  const gz = c.topZ - c.baseZ;
  const gl = Math.hypot(gy, gz);
  const onGlass = (x: number, y: number, inset: number) => V(x, y + (gz / gl) * inset, windshieldZ(st, y) - (gy / gl) * inset);
  for (const sx of [1, -1]) {
    parts.push(beam(onGlass(sx * (c.hwB - P / 2), c.baseY + 0.02, P / 2 + 0.01), onGlass(sx * (c.hwT - P / 2), c.topY - 0.03, P / 2 + 0.01), P, P, sk.dash));
  }
  // door top trims and panels
  const ty = I.DOOR_TRIM_Y;
  const dx = halfWidthAt(st, ty) - 0.04;
  const zBack = e.z - I.DOOR_BACK;
  const zFront = Math.min(c.baseZ, windshieldZ(st, ty + 0.03)) - P - 0.02; // behind the A-pillar
  for (const sx of [1, -1]) {
    parts.push(beam(V(sx * dx, ty, zFront), V(sx * dx, ty, zBack), 0.06, 0.04, sk.trim));
    const ph = ty - 0.02 - I.DOOR_PANEL_Y;
    parts.push(boxAt(0.03, ph, zFront - zBack, sx * (dx + 0.005), I.DOOR_PANEL_Y + ph / 2, (zFront + zBack) / 2, sk.dash));
  }
  const interior = merge(parts);

  // ---- steering (wheel-local: rim in the XY plane, axis +Z) ----
  const R = I.STEER_R;
  const tube = I.STEER_TUBE;
  const sw: THREE.BufferGeometry[] = [col(new THREE.TorusGeometry(R, tube, 6, 16), sk.dash)];
  sw.push(boxAt(0.012, 0.025, tube * 1.6, 0, R, 0, sk.accent)); // 12 o'clock marker (inside the tube)
  sw.push(boxAt(R - 0.035, 0.03, 0.012, (R + 0.035) / 2, 0, 0.004, sk.dash)); // spokes 3 · 9 · 6 o'clock
  sw.push(boxAt(R - 0.035, 0.03, 0.012, -(R + 0.035) / 2, 0, 0.004, sk.dash));
  sw.push(boxAt(0.03, R - 0.035, 0.012, 0, -(R + 0.035) / 2, 0.004, sk.dash));
  sw.push(col(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 8).rotateX(Math.PI / 2).translate(0, 0, 0.012), PALETTE.cockpitDial));
  const steering = merge(sw);

  // ---- needle (pivot-local, pointing +Y) ----
  const needle = pn(new THREE.BoxGeometry(0.004, I.NEEDLE_LEN, 0.003).translate(0, I.NEEDLE_LEN / 2, 0));

  // ---- emissive: LEDs (left → right on screen = +X → −X), pillar strips, dials ----
  const em: THREE.BufferGeometry[] = [];
  let count = 0;
  const push = (g: THREE.BufferGeometry): [number, number] => {
    const n = g.attributes.position.count;
    em.push(g);
    const r: [number, number] = [count, n];
    count += n;
    return r;
  };
  const ledRanges: [number, number][] = [];
  const n = I.LED_COUNT;
  const lw = (I.LED_W - (n - 1) * I.LED_GAP) / n;
  const ledY = bin.y - 0.006 - I.LED_SIZE / 2;
  for (let i = 0; i < n; i++) {
    const x = e.x + I.LED_W / 2 - lw / 2 - i * (lw + I.LED_GAP);
    ledRanges.push(push(boxAt(lw, I.LED_SIZE, 0.006, x, ledY, bz - 0.004, COCKPIT.mt.LED_OFF)));
  }
  const stripRanges: [number, number][] = [];
  for (const sx of [1, -1]) {
    const a = onGlass(sx * (c.hwB - P - 0.004), c.baseY + 0.03, I.STRIP_W / 2 + 0.012);
    const top = onGlass(sx * (c.hwT - P - 0.004), c.topY - 0.04, I.STRIP_W / 2 + 0.012);
    const b = a.clone().lerp(top, I.STRIP_LEN);
    stripRanges.push(push(beam(a, b, I.STRIP_W, I.STRIP_W, COCKPIT.mt.LED_OFF)));
  }
  const dialY = ledY - I.LED_SIZE / 2 - 0.012 - I.GAUGE_R;
  const dialCol = new THREE.Color(PALETTE.cockpitDial).lerp(new THREE.Color(sk.meter), 0.35);
  const tach = V(e.x - 0.085, dialY, bz - 0.003);
  for (const x of [e.x + 0.085, tach.x]) {
    push(col(new THREE.CircleGeometry(I.GAUGE_R, 16).rotateY(Math.PI).translate(x, dialY, bz - 0.002), dialCol));
    push(col(new THREE.RingGeometry(I.GAUGE_R * 0.86, I.GAUGE_R, 16).rotateY(Math.PI).translate(x, dialY, bz - 0.0025), sk.meter));
  }
  const emissive = merge(em);
  return { interior, steering, needle, emissive, ledRanges, stripRanges, tach };
}

function geometryFor(id: CockpitStyleId, sk: SkinCockpit): StaticGeo {
  const key = `${id}|${sk.dash}|${sk.trim}|${sk.accent}|${sk.meter}`;
  let g = cache.get(key);
  if (!g) {
    g = build(cockpitStyle(id), sk);
    cache.set(key, g);
  }
  return g;
}

/** Build the interior of a body style with a skin's colours (geometry cached; the emissive copy is per instance). */
export function buildCockpit(id: CockpitStyleId, sk: SkinCockpit): CockpitParts {
  const st = cockpitStyle(id);
  const geo = geometryFor(id, sk);
  const group = new THREE.Group();
  group.name = 'cockpit';
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const needleMat = new THREE.MeshBasicMaterial({ color: sk.needle });
  const emMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const interior = new THREE.Mesh(geo.interior, mat);
  group.add(interior);

  const sg = steeringGeometry(st, false);
  const steerPivot = new THREE.Group();
  steerPivot.position.set(st.eye.x, sg.cy, sg.cz);
  steerPivot.rotation.x = -COCKPIT.interior.STEER_TILT * DEG; // top toward the driver
  const steerSpin = new THREE.Group();
  steerPivot.add(steerSpin);
  const steering = new THREE.Mesh(geo.steering, mat);
  steerSpin.add(steering);
  group.add(steerPivot);

  const needlePivot = new THREE.Group();
  needlePivot.position.copy(geo.tach);
  needlePivot.rotation.y = Math.PI; // faces the driver: local +X = screen right
  const needle = new THREE.Mesh(geo.needle, needleMat);
  needlePivot.add(needle);
  group.add(needlePivot);

  const emGeo = geo.emissive.clone();
  const emissive = new THREE.Mesh(emGeo, emMat);
  group.add(emissive);

  for (const m of [interior, steering, needle, emissive]) {
    m.castShadow = false;
    m.receiveShadow = false;
  }
  return {
    group,
    interior,
    steering,
    steerPivot,
    steerSpin,
    needle,
    needlePivot,
    emissive,
    ledRanges: geo.ledRanges,
    stripRanges: geo.stripRanges,
    dispose() {
      emGeo.dispose();
      mat.dispose();
      needleMat.dispose();
      emMat.dispose();
    },
  };
}
