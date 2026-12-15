// Hairpin decoration (SPEC 11.5 見た目): an overhead `HAIRPIN` sign with the advisory speed (grip limit,
// round(sqrt(GRIP_LAT_ACCEL·R)·3.6 / 5)·5 km/h) 200 m before, braking boards 150 / 100 / 50 m before on
// the outside parapet, and a red / white curb on the inner shoulder through the hairpin. The tighter arrow
// board spacing (R < 80 → 8 m) lives in HighwayDeck. Static, every hairpin merged: ≤ 4 draw calls (+1 per
// extra advisory speed).
import * as THREE from 'three';
import { DECK, HAIRPIN_VIEW } from '../../config/highwayCity';
import { PALETTE } from '../../config/palette';
import { TRACK } from '../../config/track';
import { TUNING } from '../../config/tuning';
import type { CourseDef } from '../../courses/CourseTypes';
import { findHairpins, type HairpinInfo } from '../../gameplay/CourseRules';
import { createTrackPoint, type Track } from '../../physics/track/Track';
import { merge, painted, place } from '../geometry';
import { brakingBoardTexture, curbTexture, hairpinSignTexture } from '../textures';

const tmpP = createTrackPoint();

/** Advisory speed (km/h) of a hairpin of radius R: the grip limit, rounded to SPEED_STEP. */
export function hairpinAdvisoryKmh(radius: number, gripLat = TUNING.GRIP_LAT_ACCEL, step = HAIRPIN_VIEW.SPEED_STEP): number {
  return Math.round((Math.sqrt(gripLat * radius) * 3.6) / step) * step;
}

function at(track: Track, s: number, d: number, h: number): THREE.Vector3 {
  const p = track.sampleAt(track.wrapS(s), tmpP);
  return new THREE.Vector3(p.x - Math.cos(p.psi) * d, p.y - d * Math.sin(p.bank) + h, p.z + Math.sin(p.psi) * d);
}

/** uvs of g into atlas row `row` of `rows` (row 0 at the top); flat: one grey texel. */
function toRow(g: THREE.BufferGeometry, row: number, rows: number, flat = false): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const v0 = 1 - (row + 1) / rows;
  for (let i = 0; i < uv.count; i++) {
    if (flat) uv.setXY(i, 0.5, v0 + 0.5 / rows);
    else uv.setY(i, v0 + uv.getY(i) / rows);
  }
  return g;
}

/** Where the signs of one hairpin go (course s): the overhead sign and the braking boards (row = atlas row). */
export interface HairpinSignPlan {
  sign: number | null;
  boards: { s: number; row: number }[];
}

/**
 * Sign / board positions of each hairpin (SPEC 11.5): the sign SIGN_AT before it, boards BOARDS_AT before it.
 * SPEC_TOUGE_COURSE 1.5: on a switchback stack nothing goes inside the previous hairpin — before
 * (previous end + PREV_CLEAR) the sign moves up to that point (if it still leaves MIN_SIGN_LEAD) and the
 * boards that do not fit are left out. inRange: s exists on the course (open sprint ends).
 */
export function hairpinSignPlan(hps: readonly HairpinInfo[], inRange: (s: number) => boolean, v = HAIRPIN_VIEW): HairpinSignPlan[] {
  return hps.map((hp, i) => {
    const lo = i > 0 ? hps[i - 1].sEnd + v.PREV_CLEAR : -Infinity;
    let sign: number | null = hp.sStart - v.SIGN_AT;
    if (sign < lo) sign = hp.sStart - lo >= v.MIN_SIGN_LEAD ? lo : null;
    if (sign !== null && !inRange(sign)) sign = null;
    const boards = v.BOARDS_AT.map((back, row) => ({ s: hp.sStart - back, row })).filter((b) => b.s >= lo && inRange(b.s));
    return { sign, boards };
  });
}

/** Overhead gantry with the sign panel facing the approaching car. */
function gantry(track: Track, s: number, structure: THREE.BufferGeometry[], panels: THREE.BufferGeometry[], base: number, signY: number): void {
  const v = HAIRPIN_VIEW;
  const psi = track.sampleAt(track.wrapS(s), tmpP).psi;
  const wl = track.wallLeft(s) - DECK.PARAPET_WIDTH / 2;
  const wr = track.wallRight(s) + DECK.PARAPET_WIDTH / 2;
  const top = signY + v.SIGN_H / 2 + 0.3;
  const poleLen = top - base;
  for (const d of [wl, wr]) {
    const q = at(track, s, d, base + poleLen / 2);
    structure.push(place(painted(new THREE.BoxGeometry(0.3, poleLen, 0.3), PALETTE.gantry), q.x, q.y, q.z, psi));
  }
  const c = at(track, s, (wl + wr) / 2, top - 0.15);
  structure.push(place(painted(new THREE.BoxGeometry(wr - wl, 0.3, 0.3), PALETTE.gantry), c.x, c.y, c.z, psi));
  const pc = at(track, s, (wl + wr) / 2, signY);
  const g = new THREE.PlaneGeometry(v.SIGN_W, v.SIGN_H);
  g.rotateY(psi + Math.PI);
  g.translate(pc.x - Math.sin(psi) * 0.2, pc.y, pc.z - Math.cos(psi) * 0.2);
  panels.push(g);
}

/** Braking board on the parapet of `side` at s (post + board facing the approaching car). */
function board(track: Track, s: number, side: -1 | 1, row: number, out: THREE.BufferGeometry[], base: number): void {
  const v = HAIRPIN_VIEW;
  const psi = track.sampleAt(track.wrapS(s), tmpP).psi;
  const wall = side > 0 ? track.wallRight(s) : track.wallLeft(s);
  const d = wall + (side * DECK.PARAPET_WIDTH) / 2;
  const top = DECK.PARAPET_HEIGHT + v.BOARD_Y + v.BOARD_H / 2; // the board stays at the same height …
  const post = at(track, s, d, base + (top - base) / 2); // … its post reaches down to the base
  out.push(toRow(place(new THREE.BoxGeometry(v.BOARD_POST, top - base, v.BOARD_POST), post.x, post.y, post.z, psi), 3, 4, true));
  const c = at(track, s, d, DECK.PARAPET_HEIGHT + v.BOARD_Y);
  const g = new THREE.PlaneGeometry(v.BOARD_W, v.BOARD_H);
  g.rotateY(psi + Math.PI);
  g.translate(c.x - Math.sin(psi) * 0.08, c.y, c.z - Math.cos(psi) * 0.08);
  out.push(toRow(g, row, 4));
}

/** Curb strip on the inner shoulder over [sA, sB] (u across, v along). */
function curb(track: Track, sA: number, sB: number, side: -1 | 1): THREE.BufferGeometry {
  const v = HAIRPIN_VIEW;
  const edge = (side * track.lanes * TRACK.LANE_WIDTH) / 2;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const n = Math.max(2, Math.ceil((sB - sA) / 2));
  for (let k = 0; k <= n; k++) {
    const s = sA + ((sB - sA) * k) / n;
    for (const j of [0, 1]) {
      const p = at(track, s, edge + side * j * v.CURB_WIDTH, 0.025);
      pos.push(p.x, p.y, p.z);
      uv.push(j, (s - sA) / (2 * v.CURB_BLOCK));
    }
    if (k > 0) {
      const a = (k - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * base: height the sign poles / board posts stand on (the parapet top; 0 = the ground, touge); signY: panel
 * centre above the road (touge: SIGN_HEIGHT_TOUGE).
 */
export function buildHairpinSigns(course: CourseDef, track: Track, base: number = DECK.PARAPET_HEIGHT, signY: number = HAIRPIN_VIEW.SIGN_HEIGHT): THREE.Group {
  const group = new THREE.Group();
  group.name = 'hairpins';
  const hps = findHairpins(course);
  if (hps.length === 0) return group;
  const inRange = (s: number) => track.closed || (s >= 0 && s <= track.length);
  const structure: THREE.BufferGeometry[] = [];
  const panels = new Map<number, THREE.BufferGeometry[]>();
  const boards: THREE.BufferGeometry[] = [];
  const curbs: THREE.BufferGeometry[] = [];
  const plans = hairpinSignPlan(hps, inRange);
  hps.forEach((hp, h) => {
    const right = hp.angle > 0;
    const inner: -1 | 1 = right ? 1 : -1;
    const kmh = hairpinAdvisoryKmh(hp.minRadius);
    const plan = plans[h];
    if (plan.sign !== null) {
      if (!panels.has(kmh)) panels.set(kmh, []);
      gantry(track, plan.sign, structure, panels.get(kmh)!, base, signY);
    }
    for (const b of plan.boards) {
      if (track.hasWall(b.s, -inner as -1 | 1)) board(track, b.s, -inner as -1 | 1, b.row, boards, base);
    }
    curbs.push(curb(track, hp.sStart, hp.sEnd, inner));
  });
  if (structure.length) {
    const st = new THREE.Mesh(merge(structure), new THREE.MeshLambertMaterial({ vertexColors: true }));
    st.castShadow = true;
    group.add(st);
  }
  for (const [kmh, geos] of panels) {
    group.add(new THREE.Mesh(merge(geos), new THREE.MeshBasicMaterial({ map: hairpinSignTexture(kmh), toneMapped: false })));
  }
  if (boards.length) {
    group.add(new THREE.Mesh(merge(boards), new THREE.MeshBasicMaterial({ map: brakingBoardTexture(), side: THREE.DoubleSide })));
  }
  group.add(
    new THREE.Mesh(
      merge(curbs),
      new THREE.MeshLambertMaterial({ map: curbTexture(), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    ),
  );
  return group;
}
