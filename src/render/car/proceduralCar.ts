// Low-poly sporty hatchback built from primitives (no external assets), plus a van derivative
// (tall boxy cabin, no wing) used by the traffic (SPEC 4.1).
// Footprint exactly matches length × width so the collision box lines up with the visual.
import * as THREE from 'three';
import { AFTERFIRE } from '../../config/fx';
import { PALETTE } from '../../config/palette';
import { hexahedron, merge, place } from '../geometry';
import type { CarLights, CarModel, CarModelOptions, CarStyle, CarWheel } from './CarMesh';
import { buildSkinGeometries } from './proceduralSkins';
import { fogResist } from '../weather/fogResist';

export const WHEEL_R = 0.34;
const WHEEL_W = 0.26;
/** Van: extra cabin height over the hatchback (m). */
const VAN_ROOF_LIFT = 0.5;
// exhaust pipes (sport style, SPEC 6.5)
const EXHAUST_X = [0.35, -0.35];
const EXHAUST_Y = 0.32;
const EXHAUST_R = 0.055;
const EXHAUST_LEN = 0.22;
const EXHAUST_OUT = 0.1; // m the tips stick out past the rear bumper
// tail lamp emissive intensity
const TAIL_IDLE = 0.15;
const TAIL_BRAKE = 1.6;

export interface CarGeometries {
  paint: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  tail: THREE.BufferGeometry;
  reverse: THREE.BufferGeometry;
  tire: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  /** v1.5 skin bodies only: second paint / chrome parts. */
  paint2?: THREE.BufferGeometry;
  chrome?: THREE.BufferGeometry;
}

const geoCache = new Map<string, CarGeometries>();

/** Strip to position+normal so every part can be merged together. */
export function pn(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(ng.attributes)) {
    if (name !== 'position' && name !== 'normal') ng.deleteAttribute(name);
  }
  if (!ng.attributes.normal) ng.computeVertexNormals();
  return ng;
}

export function box(w: number, h: number, d: number, x: number, y: number, z: number, rotX = 0): THREE.BufferGeometry {
  return pn(place(new THREE.BoxGeometry(w, h, d), x, y, z, 0, rotX));
}

function buildGeometries(L: number, W: number, wheelbase: number, style: CarStyle): CarGeometries {
  const van = style === 'van';
  const hl = L / 2;
  const axle = wheelbase / 2;
  const archR = WHEEL_R + 0.09;
  const bevel = 0.04;

  // ---- body: side profile (x = along the car, front = +x) extruded across the width ----
  const s = new THREE.Shape();
  const bx = hl - bevel; // keep total length = L after bevel
  s.moveTo(-bx + 0.04, 0.3);
  s.lineTo(-axle - archR, 0.3);
  s.absarc(-axle, WHEEL_R, archR, Math.PI, 0, true);
  s.lineTo(axle - archR, 0.3);
  s.absarc(axle, WHEEL_R, archR, Math.PI, 0, true);
  s.lineTo(bx - 0.04, 0.3);
  s.lineTo(bx, 0.42);
  s.lineTo(bx, 0.6);
  s.lineTo(bx - 0.16, 0.76); // nose
  s.lineTo(0.75, 0.9); // hood → windshield base
  s.lineTo(-1.5, 0.93); // under the cabin
  s.lineTo(-bx + 0.05, 0.9); // rear deck
  s.lineTo(-bx, 0.62);
  s.lineTo(-bx, 0.42);
  s.closePath();
  const depth = W - 2 * bevel;
  const body = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 5,
  });
  // shape X → car Z, extrude Z → car X; centre across the width
  body.rotateY(-Math.PI / 2);
  body.translate(depth / 2, 0, 0);

  // ---- cabin (glass block) + roof + pillars via inset glass on a painted shell ----
  const hwB = W / 2 - 0.12;
  const hwT = W / 2 - (van ? 0.17 : 0.27);
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  // order: FL, RL, RR, FR  (L = +X). The van's cabin runs to the tail and stands VAN_ROOF_LIFT taller.
  const cbRear = van ? -hl + 0.3 : -1.45;
  const ctFront = van ? 0.2 : 0.0;
  const ctRear = van ? -hl + 0.38 : -1.02;
  const topY = van ? 1.36 + VAN_ROOF_LIFT : 1.36;
  const cb = [V(hwB, 0.9, 0.75), V(hwB, 0.92, cbRear), V(-hwB, 0.92, cbRear), V(-hwB, 0.9, 0.75)];
  const ct = [V(hwT, topY, ctFront), V(hwT, topY, ctRear), V(-hwT, topY, ctRear), V(-hwT, topY, ctFront)];
  const shell = pn(hexahedron(cb, ct));
  // glass panels slightly outside each side face, inset from the edges → pillars remain visible
  const glassParts: THREE.BufferGeometry[] = [];
  const faces: [number, number][] = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
  ];
  for (const [a, b] of faces) {
    const quad = [cb[a], cb[b], ct[b], ct[a]];
    const centre = quad.reduce((acc, p) => acc.add(p), V(0, 0, 0)).multiplyScalar(0.25);
    const n = new THREE.Vector3()
      .subVectors(quad[1], quad[0])
      .cross(new THREE.Vector3().subVectors(quad[3], quad[0]))
      .normalize();
    const ins = quad.map((p) => p.clone().lerp(centre, 0.14).addScaledVector(n, 0.012));
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [ins[0], ins[1], ins[2], ins[0], ins[2], ins[3]].flatMap((p) => [p.x, p.y, p.z]),
        3,
      ),
    );
    g.computeVertexNormals();
    glassParts.push(g);
  }
  const roofLen = ctFront - ctRear + 0.1;
  const roof = box(hwT * 2 + 0.06, 0.05, roofLen, 0, topY + 0.02, (ctFront + ctRear) / 2);

  // ---- spoiler (hatchback only), mirrors ----
  const wing = van ? null : box(W - 0.2, 0.05, 0.3, 0, 1.13, -hl + 0.2, -0.08);
  const mirrors = [1, -1].map((sx) => box(0.2, 0.11, 0.13, sx * (W / 2 + 0.02), 1.0, 0.62));

  // ---- dark trim: bumpers, grille, skirts, diffuser, spoiler struts ----
  const trim = merge([
    box(W - 0.06, 0.18, 0.16, 0, 0.36, hl - 0.06), // front bumper lip
    box(W * 0.5, 0.14, 0.06, 0, 0.55, hl - 0.01), // grille
    box(W - 0.06, 0.18, 0.16, 0, 0.36, -hl + 0.06), // rear bumper
    box(W * 0.6, 0.08, 0.1, 0, 0.27, -hl + 0.1), // diffuser
    box(0.06, 0.1, wheelbase - 2 * archR - 0.05, W / 2 - 0.02, 0.32, 0), // skirts
    box(0.06, 0.1, wheelbase - 2 * archR - 0.05, -W / 2 + 0.02, 0.32, 0),
    ...(van
      ? []
      : [
          box(0.06, 0.2, 0.1, 0.5, 1.01, -hl + 0.22), // spoiler struts
          box(0.06, 0.2, 0.1, -0.5, 1.01, -hl + 0.22),
        ]),
  ]);

  // ---- lights ----
  const head = merge([1, -1].map((sx) => box(0.42, 0.11, 0.2, sx * (W / 2 - 0.33), 0.68, hl - 0.07, 0.75)));
  const tail = merge([
    ...[1, -1].map((sx) => box(0.44, 0.13, 0.06, sx * (W / 2 - 0.3), 0.74, -hl - 0.005)),
    van
      ? box(0.5, 0.05, 0.04, 0, topY - 0.08, ctRear - 0.03) // high-mount stop lamp under the roof
      : box(0.5, 0.04, 0.04, 0, 1.16, -hl + 0.08), // high-mount stop lamp on the wing
  ]);
  const reverse = merge([1, -1].map((sx) => box(0.12, 0.08, 0.05, sx * 0.25, 0.48, -hl - 0.03)));

  // ---- wheel parts (local to a wheel, axle along X) ----
  const tire = pn(new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, 12).rotateZ(Math.PI / 2));
  const rimDisc = pn(new THREE.CylinderGeometry(WHEEL_R * 0.62, WHEEL_R * 0.62, WHEEL_W + 0.02, 6).rotateZ(Math.PI / 2));
  const spokes = [0, Math.PI / 3, (2 * Math.PI) / 3].map((a) =>
    pn(new THREE.BoxGeometry(WHEEL_W + 0.04, WHEEL_R * 1.5, 0.07).rotateX(a)),
  );
  const rim = merge([rimDisc, ...spokes]);

  return {
    paint: merge([pn(body), shell, roof, ...(wing ? [wing] : []), ...mirrors]),
    trim,
    glass: merge(glassParts),
    head,
    tail,
    reverse,
    tire,
    rim,
  };
}

/** Shared (cached) part geometries of a car shape. Wheel parts are local to one wheel. */
export function getCarGeometries(opts: CarModelOptions): CarGeometries {
  const style = opts.style ?? 'sport';
  const key = `${opts.length}:${opts.width}:${opts.wheelbase}:${style}`;
  let geo = geoCache.get(key);
  if (!geo) {
    geo =
      style === 'sport' || style === 'van'
        ? buildGeometries(opts.length, opts.width, opts.wheelbase, style)
        : // skin bodies share the hatchback's wheels and reverse lamps (same positions)
          buildSkinGeometries(opts.length, opts.width, opts.wheelbase, style, getCarGeometries({ ...opts, style: 'sport' }));
    geoCache.set(key, geo);
  }
  return geo;
}

/** Wheel hub positions FL, FR, RL, RR (car local). */
export function carWheelPositions(opts: CarModelOptions): [number, number, number][] {
  const axle = opts.wheelbase / 2;
  const wx = opts.width / 2 - WHEEL_W / 2 - 0.04;
  return [
    [wx, WHEEL_R, axle],
    [-wx, WHEEL_R, axle],
    [wx, WHEEL_R, -axle],
    [-wx, WHEEL_R, -axle],
  ];
}

const pipeCache = new Map<number, THREE.BufferGeometry>();

/** Both exhaust pipes (cached per car length; shared by every model, never disposed). */
function pipeGeometry(length: number): THREE.BufferGeometry {
  let g = pipeCache.get(length);
  if (!g) {
    const zTip = -length / 2 - EXHAUST_OUT;
    g = merge(
      EXHAUST_X.map((x) =>
        pn(
          new THREE.CylinderGeometry(EXHAUST_R, EXHAUST_R, EXHAUST_LEN, 8)
            .rotateX(Math.PI / 2)
            .translate(x, EXHAUST_Y, zTip + EXHAUST_LEN / 2),
        ),
      ),
    );
    pipeCache.set(length, g);
  }
  return g;
}

/** Every geometry of the car models is cached and shared: dispose only the materials. */
export function disposeCarModelMaterials(root: THREE.Object3D): void {
  const seen = new Set<THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (seen.has(m)) continue;
      seen.add(m);
      m.dispose();
    }
  });
}

export function createProceduralCar(opts: CarModelOptions): CarModel {
  const geo = getCarGeometries(opts);

  const paintMat = new THREE.MeshPhongMaterial({
    color: opts.paint ?? PALETTE.carPaint,
    shininess: 70,
    specular: '#555555',
    flatShading: true,
  });
  const trimMat = new THREE.MeshLambertMaterial({ color: PALETTE.carTrim, flatShading: true });
  const glassMat = new THREE.MeshPhongMaterial({
    color: PALETTE.glass,
    shininess: 120,
    specular: '#9fb8d6',
    flatShading: true,
  });
  const headMat = new THREE.MeshBasicMaterial({ color: PALETTE.headlight });
  const tailMat = fogResist(
    new THREE.MeshLambertMaterial({
      color: PALETTE.taillight,
      emissive: PALETTE.taillightOn,
      emissiveIntensity: 0.15,
    }),
  );
  const reverseMat = new THREE.MeshBasicMaterial({ color: '#8a8f96' });
  const tireMat = new THREE.MeshLambertMaterial({ color: PALETTE.tire, flatShading: true });
  const rimMat = new THREE.MeshPhongMaterial({ color: PALETTE.rim, shininess: 50, flatShading: true });
  const pipeMat = new THREE.MeshPhongMaterial({ color: PALETTE.exhaustPipe, shininess: 80, flatShading: true });

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const cast = opts.castShadow ?? true;
  const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, shadow = cast) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = shadow;
    parent.add(mesh);
    return mesh;
  };
  add(geo.paint, paintMat, body);
  add(geo.trim, trimMat, body);
  add(geo.glass, glassMat, body, false);
  add(geo.head, headMat, body, false);
  const exteriorOnly: THREE.Object3D[] = [add(geo.tail, tailMat, body, false), add(geo.reverse, reverseMat, body, false)];
  if (geo.paint2) {
    const paint2Mat = new THREE.MeshPhongMaterial({ color: opts.paint2 ?? PALETTE.carTrim, shininess: 60, specular: '#444444', flatShading: true });
    add(geo.paint2, paint2Mat, body);
  }
  if (geo.chrome) {
    const chromeMat = new THREE.MeshPhongMaterial({ color: opts.chrome ?? PALETTE.rim, shininess: 140, specular: '#ffffff', flatShading: true });
    add(geo.chrome, chromeMat, body, false);
  }

  // exhaust pipes + afterfire anchors (SPEC 6.5: x = ±0.35, y = 0.32, z = −L/2)
  const exhausts: THREE.Object3D[] = [];
  if ((opts.style ?? 'sport') !== 'van') {
    // the player's bodies (sport + skins) all have the same pipes / afterfire anchors
    const zTip = -opts.length / 2 - EXHAUST_OUT;
    exteriorOnly.push(add(pipeGeometry(opts.length), pipeMat, body, false));
    for (const x of EXHAUST_X) {
      const tip = new THREE.Object3D();
      tip.position.set(x, EXHAUST_Y, zTip);
      body.add(tip);
      exhausts.push(tip);
    }
  }

  const wheels: CarWheel[] = [];
  for (const [x, y, z] of carWheelPositions(opts)) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    const spin = new THREE.Group();
    pivot.add(spin);
    add(geo.tire, tireMat, spin);
    add(geo.rim, rimMat, spin, false);
    root.add(pivot);
    exteriorOnly.push(pivot);
    wheels.push({ pivot, spin, front: z > 0, radius: WHEEL_R });
  }

  let lastTail = TAIL_IDLE;
  let lastReverse = false;
  return {
    root,
    body,
    wheels,
    exhausts,
    exteriorOnly,
    setLights(l: CarLights) {
      const tail = l.brake ? TAIL_BRAKE : l.boost ? AFTERFIRE.TAIL_BOOST_EMISSIVE : TAIL_IDLE;
      if (tail !== lastTail) {
        tailMat.emissiveIntensity = tail;
        lastTail = tail;
      }
      if (l.reverse !== lastReverse) {
        reverseMat.color.set(l.reverse ? PALETTE.reverseLight : '#8a8f96');
        lastReverse = l.reverse;
      }
    },
  };
}
