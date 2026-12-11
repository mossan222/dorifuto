// Bosozoku car (SPEC 11.4 演出): a lowered sedan with a big rear wing, two mufflers rising diagonally
// out of the rear and a front spoiler lip. Built for TrafficView's dedicated pool with as few draw
// calls as possible: the whole body is ONE vertex-coloured geometry (paint parts white so the
// per-instance colour shows through; trim / glass / tyres / tail lamps carry their own dark colours),
// plus three emissive parts: the underglow plate, the hazard lamps and the headlights.
import * as THREE from 'three';
import { BOSOZOKU_VIEW } from '../../config/bosozoku';
import { PALETTE } from '../../config/palette';
import { TRAFFIC_TYPES } from '../../config/traffic';
import { merge, painted, place } from '../geometry';
import { carWheelPositions, getCarGeometries, pn } from './proceduralCar';

export interface BosozokuGeometries {
  /** Vertex-coloured body (multiply by the instance paint colour). */
  body: THREE.BufferGeometry;
  /** Underglow plate (unit colour; instance colour = neon). */
  neon: THREE.BufferGeometry;
  /** Amber hazard lamps at the four corners. */
  hazard: THREE.BufferGeometry;
  /** Headlights (instance colour = passing brightness). */
  head: THREE.BufferGeometry;
}

let cache: BosozokuGeometries | null = null;

function box(w: number, h: number, d: number, x: number, y: number, z: number, rotX = 0): THREE.BufferGeometry {
  return pn(place(new THREE.BoxGeometry(w, h, d), x, y, z, 0, rotX));
}

export function getBosozokuGeometries(): BosozokuGeometries {
  if (cache) return cache;
  const v = BOSOZOKU_VIEW;
  const spec = TRAFFIC_TYPES.bosozoku;
  const L = spec.length;
  const W = spec.width;
  const hl = L / 2;
  const opts = { style: 'sport' as const, length: L, width: W, wheelbase: v.WHEELBASE };
  const g = getCarGeometries(opts);
  const low = (geo: THREE.BufferGeometry) => geo.clone().translate(0, -v.LOWER, 0);

  // big rear wing on tall struts (paint) — wider than the body
  const wingZ = -hl + 0.3;
  const wing = box(v.WING_SPAN, 0.06, v.WING_CHORD, 0, v.WING_Y, wingZ, -0.1);
  const endPlates = [1, -1].map((sx) => box(0.04, 0.22, v.WING_CHORD + 0.06, (sx * v.WING_SPAN) / 2, v.WING_Y - 0.04, wingZ));
  const struts = [1, -1].map((sx) => box(0.07, v.STRUT_H, 0.12, sx * 0.55, v.WING_Y - v.STRUT_H / 2, wingZ + 0.02));
  // front spoiler lip (trim)
  const splitter = box(W + 0.08, 0.05, v.SPLITTER_DEPTH, 0, 0.2 - v.LOWER, hl - v.SPLITTER_DEPTH / 2 + 0.12);
  // two mufflers rising diagonally out of the rear (chrome)
  const mufflers = [1, -1].map((sx) => {
    const c = new THREE.CylinderGeometry(v.MUFFLER_R, v.MUFFLER_R * 1.15, v.MUFFLER_LEN, 8);
    // cylinder axis = Y; tilt it back so it rises up and out behind the bumper
    c.rotateX(-(Math.PI / 2 - v.MUFFLER_TILT));
    const half = v.MUFFLER_LEN / 2;
    c.translate(sx * v.MUFFLER_X, 0.36 + half * Math.sin(v.MUFFLER_TILT), -hl - half * Math.cos(v.MUFFLER_TILT) + 0.1);
    return pn(c);
  });

  const hubs = carWheelPositions(opts);
  const tyres = hubs.map(([x, y, z]) => g.tire.clone().translate(x, y, z));
  const rims = hubs.map(([x, y, z]) => g.rim.clone().translate(x, y, z));

  const body = merge([
    painted(merge([low(g.paint), wing, ...endPlates]), '#ffffff'),
    painted(merge([low(g.trim), splitter, ...struts]), PALETTE.carTrim),
    painted(low(g.glass), PALETTE.glass),
    painted(low(g.tail), PALETTE.trafficTail),
    painted(merge(tyres), PALETTE.tire),
    painted(merge([...rims, ...mufflers]), PALETTE.rim),
  ]);

  const [nw, nl] = v.NEON_SIZE;
  const neon = new THREE.PlaneGeometry(nw, nl).rotateX(-Math.PI / 2).translate(0, v.NEON_Y, 0);

  const [hw, hh, hd] = v.HAZARD_SIZE;
  const hx = W / 2 - hw / 2 - 0.02;
  const hazard = merge(
    [
      [hx, 0.58 - v.LOWER, hl + hd / 2 - 0.04],
      [-hx, 0.58 - v.LOWER, hl + hd / 2 - 0.04],
      [hx, 0.62 - v.LOWER, -hl - hd / 2 + 0.02],
      [-hx, 0.62 - v.LOWER, -hl - hd / 2 + 0.02],
    ].map(([x, y, z]) => box(hw, hh, hd, x, y, z)),
  );

  cache = { body, neon, hazard, head: low(g.head) };
  return cache;
}
