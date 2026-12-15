// v1.5 skin bodies (SPEC_DRIFT_AND_SKINS 3.4): REQUIEM (a western-style hearse: long, low, black with
// chrome S-shaped landau bars; no religious ornaments) and TOUGE PANDA (an 80s sports hatch: white / black
// two-tone, pop-up headlights; no maker logos or numbers). Looks only: same footprint L × W, wheel
// positions, reverse lamps and exhaust anchors as the hatchback, so the collision box still lines up.
import * as THREE from 'three';
import { hexahedron, merge } from '../geometry';
import type { CarStyle } from './CarMesh';
import { box, pn, WHEEL_R, type CarGeometries } from './proceduralCar';

type SkinStyle = Exclude<CarStyle, 'sport' | 'van'>;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const BEVEL = 0.04;

/** Underside of the side profile with both wheel arches (shape x = along the car, front +x). */
function underside(s: THREE.Shape, bx: number, axle: number, archR: number): void {
  s.moveTo(-bx + 0.04, 0.3);
  s.lineTo(-axle - archR, 0.3);
  s.absarc(-axle, WHEEL_R, archR, Math.PI, 0, true);
  s.lineTo(axle - archR, 0.3);
  s.absarc(axle, WHEEL_R, archR, Math.PI, 0, true);
  s.lineTo(bx - 0.04, 0.3);
}

/** Extrude a side profile across the car, centred, total width `width` (incl. the bevel). */
function extrudeProfile(s: THREE.Shape, width: number): THREE.BufferGeometry {
  const depth = width - 2 * BEVEL;
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelSegments: 1,
    curveSegments: 5,
  });
  g.rotateY(-Math.PI / 2); // shape X → car Z, extrude Z → car X
  g.translate(depth / 2, 0, 0);
  return pn(g);
}

/** Triangle pair a-b-c-d facing `out`. */
function quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, out: THREE.Vector3): THREE.BufferGeometry {
  const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a));
  const pts = n.dot(out) >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap((p) => [p.x, p.y, p.z]), 3));
  g.computeVertexNormals();
  return g;
}

/** Cabin block (cb = bottom FL, RL, RR, FR; ct = top) with inset glass on every side face. */
class Cabin {
  constructor(
    readonly cb: THREE.Vector3[],
    readonly ct: THREE.Vector3[],
  ) {}

  shell(): THREE.BufferGeometry {
    return pn(hexahedron(this.cb, this.ct));
  }

  glass(): THREE.BufferGeometry {
    const { cb, ct } = this;
    const parts: THREE.BufferGeometry[] = [];
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
    ]) {
      const q = [cb[a], cb[b], ct[b], ct[a]];
      const centre = q.reduce((acc, p) => acc.add(p), V(0, 0, 0)).multiplyScalar(0.25);
      const n = new THREE.Vector3().subVectors(q[1], q[0]).cross(new THREE.Vector3().subVectors(q[3], q[0])).normalize();
      const ins = q.map((p) => p.clone().lerp(centre, 0.14).addScaledVector(n, 0.012));
      parts.push(quad(ins[0], ins[1], ins[2], ins[3], n));
    }
    return merge(parts);
  }

  /** Point on a side face: side +1 = left (+X), u 0 front → 1 rear, v 0 bottom → 1 top, pushed `off` outwards. */
  side(side: 1 | -1, u: number, v: number, off: number): THREE.Vector3 {
    const f = side > 0 ? 0 : 3;
    const r = side > 0 ? 1 : 2;
    const bot = this.cb[f].clone().lerp(this.cb[r], u);
    const top = this.ct[f].clone().lerp(this.ct[r], u);
    return bot.lerp(top, v).addScaledVector(this.normal(side), off);
  }

  normal(side: 1 | -1): THREE.Vector3 {
    const f = side > 0 ? 0 : 3;
    const r = side > 0 ? 1 : 2;
    const n = new THREE.Vector3().subVectors(this.cb[r], this.cb[f]).cross(new THREE.Vector3().subVectors(this.ct[f], this.cb[f])).normalize();
    return n.x * side >= 0 ? n : n.negate();
  }

  /** A panel over the side face (u0..u1 × v0..v1), `off` outside it. */
  panel(side: 1 | -1, u0: number, u1: number, v0: number, v1: number, off: number): THREE.BufferGeometry {
    return quad(this.side(side, u0, v0, off), this.side(side, u1, v0, off), this.side(side, u1, v1, off), this.side(side, u0, v1, off), this.normal(side));
  }

  /** A flat strip of half width `hw` (m) along a (u, v) curve on the side face. */
  strip(side: 1 | -1, curve: (t: number) => [number, number], hw: number, off: number, segments = 16): THREE.BufferGeometry {
    const n = this.normal(side);
    const pts = Array.from({ length: segments + 1 }, (_, i) => {
      const [u, v] = curve(i / segments);
      return this.side(side, u, v, off);
    });
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < segments; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const p = new THREE.Vector3().crossVectors(n, new THREE.Vector3().subVectors(b, a)).normalize().multiplyScalar(hw);
      parts.push(quad(a.clone().sub(p), b.clone().sub(p), b.clone().add(p), a.clone().add(p), n));
    }
    return merge(parts);
  }
}

/** Bumper-less dark trim: skirts and diffuser (+ grille). */
function baseTrim(W: number, hl: number, wheelbase: number, archR: number): THREE.BufferGeometry[] {
  return [
    box(W * 0.6, 0.08, 0.1, 0, 0.27, -hl + 0.1), // diffuser
    box(0.06, 0.1, wheelbase - 2 * archR - 0.05, W / 2 - 0.02, 0.32, 0), // skirts
    box(0.06, 0.1, wheelbase - 2 * archR - 0.05, -W / 2 + 0.02, 0.32, 0),
  ];
}

/** REQUIEM: long hood, cabin to the tail, low flat roof, curtained rear windows, landau panels + chrome S-bars. */
function buildHearse(L: number, W: number, wheelbase: number, base: CarGeometries): CarGeometries {
  const hl = L / 2;
  const axle = wheelbase / 2;
  const archR = WHEEL_R + 0.09;
  const bx = hl - BEVEL;

  const s = new THREE.Shape();
  underside(s, bx, axle, archR);
  s.lineTo(bx, 0.42);
  s.lineTo(bx, 0.66);
  s.lineTo(bx - 0.12, 0.8); // upright grille nose
  s.lineTo(0.55, 0.9); // long hood → windshield base
  s.lineTo(-bx + 0.05, 0.92); // under the cabin, to the tail
  s.lineTo(-bx, 0.66);
  s.lineTo(-bx, 0.42);
  s.closePath();
  const body = extrudeProfile(s, W);

  const hwB = W / 2 - 0.1;
  const hwT = W / 2 - 0.18;
  const topY = 1.32;
  const cbRear = -hl + 0.1;
  const ctFront = -0.1;
  const ctRear = -hl + 0.16;
  const cab = new Cabin(
    [V(hwB, 0.9, 0.55), V(hwB, 0.92, cbRear), V(-hwB, 0.92, cbRear), V(-hwB, 0.9, 0.55)],
    [V(hwT, topY, ctFront), V(hwT, topY, ctRear), V(-hwT, topY, ctRear), V(-hwT, topY, ctFront)],
  );
  const roof = box(hwT * 2 + 0.06, 0.05, ctFront - ctRear + 0.1, 0, topY + 0.02, (ctFront + ctRear) / 2);
  const mirrors = [1, -1].map((sx) => box(0.2, 0.11, 0.13, sx * (W / 2 + 0.02), 0.98, 0.45));
  const sides = [1, -1] as const;
  // landau panel (paint) over the rear quarter, curtains (paint2) in the middle windows
  const landau = sides.map((sd) => cab.panel(sd, 0.6, 1, 0, 1, 0.02));
  const curtains = sides.map((sd) => cab.panel(sd, 0.3, 0.6, 0.14, 0.86, 0.016));
  // chrome: S-shaped landau bars, belt line, grille frame + slats, bumpers
  const sBar = (t: number): [number, number] => [0.66 + 0.28 * t, 0.5 + 0.25 * Math.sin(2 * Math.PI * t)];
  const gW = W * 0.56;
  const chrome = merge([
    ...sides.map((sd) => cab.strip(sd, sBar, 0.022, 0.03)),
    ...sides.map((sd) => box(0.03, 0.035, L - 0.6, sd * (W / 2 + 0.005), 0.8, -0.05)),
    box(gW, 0.03, 0.05, 0, 0.66, hl), // grille frame
    box(gW, 0.03, 0.05, 0, 0.44, hl),
    box(0.03, 0.25, 0.05, gW / 2, 0.55, hl),
    box(0.03, 0.25, 0.05, -gW / 2, 0.55, hl),
    ...[-0.2, 0, 0.2].map((x) => box(0.02, 0.19, 0.045, x * W, 0.55, hl)), // grille slats
    box(W - 0.06, 0.12, 0.14, 0, 0.36, hl - 0.04), // bumpers
    box(W - 0.06, 0.12, 0.14, 0, 0.36, -hl + 0.04),
  ]);
  const trim = merge([box(gW, 0.2, 0.05, 0, 0.55, hl - 0.015), ...baseTrim(W, hl, wheelbase, archR)]);
  const head = merge([1, -1].map((sx) => box(0.36, 0.12, 0.12, sx * (W / 2 - 0.3), 0.72, hl - 0.05, 0.5)));
  const tail = merge([
    ...[1, -1].map((sx) => box(0.2, 0.3, 0.06, sx * (W / 2 - 0.18), 0.68, -hl - 0.005)),
    box(0.5, 0.05, 0.04, 0, topY - 0.08, ctRear - 0.03), // high-mount stop lamp under the roof
  ]);
  return {
    paint: merge([body, cab.shell(), roof, ...mirrors, ...landau]),
    paint2: merge(curtains),
    chrome,
    trim,
    glass: cab.glass(),
    head,
    tail,
    reverse: base.reverse,
    tire: base.tire,
    rim: base.rim,
  };
}

/** TOUGE PANDA: wedge nose, low flat hood, upright hatch, duck tail, black lower half, pop-up lamps (open). */
function buildPanda(L: number, W: number, wheelbase: number, base: CarGeometries): CarGeometries {
  const hl = L / 2;
  const axle = wheelbase / 2;
  const archR = WHEEL_R + 0.09;
  const bx = hl - BEVEL;

  const s = new THREE.Shape();
  underside(s, bx, axle, archR);
  s.lineTo(bx, 0.42);
  s.lineTo(bx, 0.56);
  s.lineTo(bx - 0.3, 0.72); // wedge nose
  s.lineTo(0.7, 0.84); // low flat hood
  s.lineTo(-1.6, 0.9); // under the cabin
  s.lineTo(-bx + 0.05, 0.9);
  s.lineTo(-bx, 0.64);
  s.lineTo(-bx, 0.42);
  s.closePath();
  const body = extrudeProfile(s, W);

  // black lower half: the same underside (arches a little tighter), up to the belt, a hair wider / longer
  const bx2 = hl - 0.03;
  const band = new THREE.Shape();
  underside(band, bx2, axle, archR - 0.012);
  band.lineTo(bx2, 0.42);
  band.lineTo(bx2, 0.53);
  band.lineTo(-bx2, 0.53);
  band.lineTo(-bx2, 0.42);
  band.closePath();
  const lower = extrudeProfile(band, W + 0.02);

  const hwB = W / 2 - 0.12;
  const hwT = W / 2 - 0.26;
  const topY = 1.3;
  const ctFront = -0.05;
  const ctRear = -1.25;
  const cab = new Cabin(
    [V(hwB, 0.84, 0.7), V(hwB, 0.9, -1.6), V(-hwB, 0.9, -1.6), V(-hwB, 0.84, 0.7)],
    [V(hwT, topY, ctFront), V(hwT, topY, ctRear), V(-hwT, topY, ctRear), V(-hwT, topY, ctFront)],
  );
  const roof = box(hwT * 2 + 0.06, 0.05, ctFront - ctRear + 0.1, 0, topY + 0.02, (ctFront + ctRear) / 2);
  const duckTail = box(W - 0.3, 0.06, 0.26, 0, 0.93, -hl + 0.17, -0.18);
  // pop-up headlamps, open: a pod on each side of the nose, the lamp on its front face
  const podZ = hl - 0.5;
  const podX = W / 2 - 0.34;
  const pods = [1, -1].map((sx) => box(0.4, 0.15, 0.24, sx * podX, 0.8, podZ));
  const stripes = [1, -1].map((sx) => box(0.02, 0.025, L - 0.8, sx * (W / 2 + 0.008), 0.6, 0));
  const mirrors = [1, -1].map((sx) => box(0.2, 0.1, 0.13, sx * (W / 2 + 0.02), 0.96, 0.6));
  const trim = merge([
    box(W - 0.06, 0.18, 0.16, 0, 0.36, hl - 0.06), // bumpers
    box(W - 0.06, 0.18, 0.16, 0, 0.36, -hl + 0.06),
    box(W * 0.4, 0.05, 0.05, 0, 0.5, hl - 0.005), // grille slit
    ...baseTrim(W, hl, wheelbase, archR),
  ]);
  const head = merge([
    ...[1, -1].map((sx) => box(0.32, 0.1, 0.02, sx * podX, 0.8, podZ + 0.125)),
    ...[1, -1].map((sx) => box(0.22, 0.06, 0.03, sx * (W / 2 - 0.3), 0.5, hl)), // bumper lamps
  ]);
  const tail = box(W - 0.24, 0.12, 0.06, 0, 0.74, -hl - 0.005); // one wide strip
  return {
    paint: merge([body, cab.shell(), roof, duckTail, ...pods]),
    paint2: merge([lower, ...stripes, ...mirrors]),
    trim,
    glass: cab.glass(),
    head,
    tail,
    reverse: base.reverse,
    tire: base.tire,
    rim: base.rim,
  };
}

/** Part geometries of a skin body; `base` = the hatchback's (shared wheels / reverse lamps). */
export function buildSkinGeometries(L: number, W: number, wheelbase: number, style: SkinStyle, base: CarGeometries): CarGeometries {
  return style === 'hearse' ? buildHearse(L, W, wheelbase, base) : buildPanda(L, W, wheelbase, base);
}
