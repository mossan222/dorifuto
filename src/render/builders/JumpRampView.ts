// Course jumps on the road (SPEC 11.2 演出): the yellow-black chevron ramp across the full width with a
// white lip line and dark side / front faces, `JUMP` road paint and an overhead sign (`NO FENCE` in red
// for jumps without parapets) 200 m / 100 m before the lip, and the green landing-zone strip around the
// landing point at V_REF. A step-down jump (drop > 0) gets the yellow-black striped step face across the
// deck at the lip (on the landing side; the lowered deck itself is HighwayDeck's, setDeckJumps), and the
// landing strip follows the lowered deck. Static, every jump of the course merged: ≤ 7 draw calls in total.
// v1.3 gap jumps (SPEC 13.7 / 13.5): concrete cut ends with rebar dots and abutments, a zebra band before
// the lip, red beacons on the parapet ends (2 Hz), the striped far edge face, chasing green landing lights
// and `LANDING ▲`, the amber `GAP ／ MIN km/h` signs + `GAP` paint 400 / 200 m before the lip, and the
// `本線通行止め` sign at the traffic window entry. Each kind is one batch (+≤ 6 draw calls per course).
import * as THREE from 'three';
import { DECK } from '../../config/highwayCity';
import { GAP, GAP_VIEW, JUMP, JUMP_VIEW } from '../../config/jump';
import { PALETTE } from '../../config/palette';
import type { CourseDef } from '../../courses/CourseTypes';
import { flight, JumpProfile, type GapSpec, type JumpSpec } from '../../physics/track/JumpProfile';
import { createTrackPoint, type Track } from '../../physics/track/Track';
import { merge, painted, place } from '../geometry';
import {
  cautionStripeTexture,
  gapPaintTexture,
  gapSignTexture,
  glowTexture,
  jumpPaintTexture,
  jumpRampTexture,
  jumpSignTexture,
  landingLightTexture,
} from '../textures';

const tmpP = createTrackPoint();
const LIFT = 0.03; // m: paint / strips above the road (+ polygonOffset)

interface V3 {
  x: number;
  y: number;
  z: number;
}

/** Road point at (s, d), h above the surface (bank included). */
function at(track: Track, s: number, d: number, h: number): V3 {
  const p = track.sampleAt(track.wrapS(s), tmpP);
  return { x: p.x - Math.cos(p.psi) * d, y: p.y - d * Math.sin(p.bank) + h, z: p.z + Math.sin(p.psi) * d };
}

/** Strip on the road between sA and sB across [dL, dR] at height h(s) (v along s, u across). */
function strip(
  track: Track,
  sA: number,
  sB: number,
  dL: number,
  dR: number,
  h: (s: number) => number,
  segs: number,
  uMax: number,
  vScale: number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k <= segs; k++) {
    const s = sA + ((sB - sA) * k) / segs;
    for (const side of [0, 1]) {
      const p = at(track, s, side === 0 ? dL : dR, h(s));
      pos.push(p.x, p.y, p.z);
      uv.push(side * uMax, (s - sA) * vScale);
    }
    if (k > 0) {
      const a = (k - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); // counter-clockwise from above: faces up (single-sided decals)
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** One quad (a, b, c, d in order) as a painted non-indexed geometry with normals. */
function quad(a: V3, b: V3, c: V3, d: V3, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const p = [a, b, c, a, c, d].flatMap((v) => [v.x, v.y, v.z]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return painted(g, color);
}

/** Ramp side faces, the vertical lip face and the white lip line. */
function rampStructure(track: Track, j: JumpSpec, out: THREE.BufferGeometry[]): void {
  const n = JUMP_VIEW.RAMP_SEGMENTS;
  const s0 = j.s - j.rampLength;
  const dark = '#2a2c31';
  for (let k = 0; k < n; k++) {
    const sa = s0 + (j.rampLength * k) / n;
    const sb = s0 + (j.rampLength * (k + 1)) / n;
    const ha = (j.lipHeight * k) / n;
    const hb = (j.lipHeight * (k + 1)) / n;
    for (const right of [false, true]) {
      const da = right ? track.wallRight(sa) : track.wallLeft(sa);
      const db = right ? track.wallRight(sb) : track.wallLeft(sb);
      out.push(quad(at(track, sa, da, 0), at(track, sb, db, 0), at(track, sb, db, hb), at(track, sa, da, ha), dark));
    }
  }
  const wl = track.wallLeft(j.s);
  const wr = track.wallRight(j.s);
  out.push(quad(at(track, j.s, wl, 0), at(track, j.s, wr, 0), at(track, j.s, wr, j.lipHeight), at(track, j.s, wl, j.lipHeight), dark));
  const sl = j.s - JUMP_VIEW.LIP_LINE;
  const hl = j.lipHeight * (1 - JUMP_VIEW.LIP_LINE / j.rampLength);
  const e = 0.02;
  out.push(
    quad(
      at(track, sl, track.wallLeft(sl), hl + e),
      at(track, sl, track.wallRight(sl), hl + e),
      at(track, j.s, wr, j.lipHeight + e),
      at(track, j.s, wl, j.lipHeight + e),
      '#ffffff',
    ),
  );
}

/**
 * Step face of a drop at the lip (SPEC 11.2 演出 段差): caution stripes across the whole cross-section from
 * the lowered deck's underside up to the upper road surface, plus the two upper parapet end caps (never
 * above the road itself: the approaching car only sees the ramp). Seen from the landing side and from
 * below; closes both deck ends. u across, v up, one stripe repeat per STEP_STRIPE metres.
 */
function stepFace(track: Track, j: JumpSpec): THREE.BufferGeometry {
  const pw = DECK.PARAPET_WIDTH;
  const wl = track.wallLeft(j.s);
  const wr = track.wallRight(j.s);
  const lo = -j.drop - DECK.THICKNESS;
  const ph = DECK.PARAPET_HEIGHT;
  const k = JUMP_VIEW.STEP_STRIPE;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const rect = (d0: number, d1: number, h0: number, h1: number) => {
    const base = pos.length / 3;
    for (const [d, h] of [
      [d0, h0],
      [d1, h0],
      [d1, h1],
      [d0, h1],
    ]) {
      const v = at(track, j.s, d, h);
      pos.push(v.x, v.y, v.z);
      uv.push((d - wl + pw) / k, (h - lo) / k);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  rect(wl - pw, wr + pw, lo, 0);
  rect(wl - pw, wl, 0, ph);
  rect(wr, wr + pw, 0, ph);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Overhead sign gantry at s: poles + beam into `structure`, the panel quad into `panels`. */
function signGantry(track: Track, s: number, structure: THREE.BufferGeometry[], panels: THREE.BufferGeometry[], v0 = 0, v1 = 1): void {
  const p = track.sampleAt(track.wrapS(s), tmpP);
  const psi = p.psi;
  const wl = track.wallLeft(s) - DECK.PARAPET_WIDTH / 2;
  const wr = track.wallRight(s) + DECK.PARAPET_WIDTH / 2;
  const top = JUMP_VIEW.SIGN_HEIGHT + JUMP_VIEW.SIGN_H / 2 + 0.3;
  const poleLen = top - DECK.PARAPET_HEIGHT;
  for (const d of [wl, wr]) {
    const q = at(track, s, d, DECK.PARAPET_HEIGHT + poleLen / 2);
    structure.push(place(painted(new THREE.BoxGeometry(0.3, poleLen, 0.3), PALETTE.gantry), q.x, q.y, q.z, psi));
  }
  const c = at(track, s, (wl + wr) / 2, top - 0.15);
  structure.push(place(painted(new THREE.BoxGeometry(wr - wl, 0.3, 0.3), PALETTE.gantry), c.x, c.y, c.z, psi));
  const pc = at(track, s, (wl + wr) / 2, JUMP_VIEW.SIGN_HEIGHT);
  // facing the approaching car (−t)
  const g = remapV(new THREE.PlaneGeometry(JUMP_VIEW.SIGN_W, JUMP_VIEW.SIGN_H), v0, v1);
  g.rotateY(psi + Math.PI);
  g.translate(pc.x - Math.sin(psi) * 0.2, pc.y, pc.z - Math.cos(psi) * 0.2);
  panels.push(g);
}

/** Map a geometry's v from [0, 1] to [v0, v1] (atlas halves). */
function remapV(g: THREE.BufferGeometry, v0: number, v1: number): THREE.BufferGeometry {
  if (v0 === 0 && v1 === 1) return g;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setY(i, v0 + uv.getY(i) * (v1 - v0));
  return g;
}

/**
 * Cut end of the deck at s (v1.3 gap, SPEC 13.7): the concrete cross-section (deck thickness + the two
 * parapet ends) at deck height y0, and two rows of dark rebar dots just in front of it (towards `face`).
 */
function deckCap(track: Track, s: number, y0: number, face: 1 | -1, out: THREE.BufferGeometry[]): void {
  const pw = DECK.PARAPET_WIDTH;
  const wl = track.wallLeft(s) - pw;
  const wr = track.wallRight(s) + pw;
  const th = DECK.THICKNESS;
  const ph = DECK.PARAPET_HEIGHT;
  const rect = (d0: number, d1: number, h0: number, h1: number, sx: number, color: string) =>
    out.push(quad(at(track, sx, d0, y0 + h0), at(track, sx, d1, y0 + h0), at(track, sx, d1, y0 + h1), at(track, sx, d0, y0 + h1), color));
  rect(wl, wr, -th, 0, s, GAP_VIEW.CAP_COLOR);
  rect(wl, wl + pw, 0, ph, s, GAP_VIEW.CAP_COLOR);
  rect(wr - pw, wr, 0, ph, s, GAP_VIEW.CAP_COLOR);
  const e = GAP_VIEW.REBAR_SIZE / 2;
  const sx = s + face * 0.02;
  for (const depth of GAP_VIEW.REBAR_DEPTHS) {
    for (let d = wl + GAP_VIEW.REBAR_STEP / 2; d < wr; d += GAP_VIEW.REBAR_STEP) rect(d - e, d + e, -depth - e, -depth + e, sx, GAP_VIEW.REBAR_COLOR);
  }
}

/** Abutment under the deck end at s: as wide as the deck, ABUT_DEPTH long on the deck side (`dir`). */
function abutment(track: Track, s: number, y0: number, dir: 1 | -1, out: THREE.BufferGeometry[]): void {
  const p = track.sampleAt(track.wrapS(s), tmpP);
  const w = track.wallRight(s) - track.wallLeft(s) + 2 * DECK.PARAPET_WIDTH;
  const top = p.y + y0 - DECK.THICKNESS;
  if (top <= 0.5) return;
  const c = at(track, s + (dir * GAP_VIEW.ABUT_DEPTH) / 2, (track.wallLeft(s) + track.wallRight(s)) / 2, 0);
  out.push(place(painted(new THREE.BoxGeometry(w, top, GAP_VIEW.ABUT_DEPTH), PALETTE.pillar), c.x, top / 2, c.z, p.psi));
}

/**
 * Striped face of the far deck edge (SPEC 13.7 着地側): the landing deck's cross-section (−drop − thickness
 * … −drop) plus its parapet ends, facing the take-off side.
 */
function farFace(track: Track, j: JumpSpec, gapEnd: number): THREE.BufferGeometry {
  const pw = DECK.PARAPET_WIDTH;
  const wl = track.wallLeft(gapEnd);
  const wr = track.wallRight(gapEnd);
  const lo = -j.drop - DECK.THICKNESS;
  const ph = DECK.PARAPET_HEIGHT;
  const k = GAP_VIEW.STRIPE;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const rect = (d0: number, d1: number, h0: number, h1: number) => {
    const base = pos.length / 3;
    for (const [d, h] of [
      [d0, h0],
      [d1, h0],
      [d1, h1],
      [d0, h1],
    ]) {
      const v = at(track, gapEnd, d, h);
      pos.push(v.x, v.y, v.z);
      uv.push((d - wl + pw) / k, (h - lo) / k);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  rect(wl - pw, wr + pw, lo, -j.drop);
  rect(wl - pw, wl, -j.drop, -j.drop + ph);
  rect(wr, wr + pw, -j.drop, -j.drop + ph);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Glow quads (two crossed planes) of a beacon at p. */
function beaconGlow(p: V3, out: THREE.BufferGeometry[]): void {
  const size = GAP_VIEW.BEACON_SIZE;
  for (const rot of [0, Math.PI / 2]) out.push(place(new THREE.PlaneGeometry(size, size), p.x, p.y, p.z, rot));
}

export interface JumpRampView {
  group: THREE.Group;
  /** Animated parts (gap beacons and landing lights), time in s. */
  update(time: number): void;
}

/** Gap parts of one jump (SPEC 13.7 / 13.5) into the batches. */
function gapParts(
  track: Track,
  j: JumpSpec,
  g: GapSpec,
  b: {
    structure: THREE.BufferGeometry[];
    stripes: THREE.BufferGeometry[];
    paints: THREE.BufferGeometry[];
    signs: THREE.BufferGeometry[];
    lights: THREE.BufferGeometry[];
    glows: THREE.BufferGeometry[];
    zones: THREE.BufferGeometry[];
  },
  profile: JumpProfile,
  inRange: (s: number) => boolean,
): void {
  const wl = track.wallLeft(j.s);
  const wr = track.wallRight(j.s);
  const pw = DECK.PARAPET_WIDTH;
  // cut ends and abutments
  deckCap(track, j.s, 0, 1, b.structure);
  deckCap(track, g.gapEnd, -j.drop, -1, b.structure);
  abutment(track, j.s, 0, -1, b.structure);
  abutment(track, g.gapEnd, -j.drop, 1, b.structure);
  // zebra band on the ramp before the lip, the striped far edge face
  const z0 = j.s - GAP_VIEW.ZEBRA_LENGTH;
  const s0 = j.s - j.rampLength;
  b.stripes.push(
    strip(track, z0, j.s - JUMP_VIEW.LIP_LINE, wl, wr, (s) => (j.lipHeight * (s - s0)) / j.rampLength + 0.012, 2, (wr - wl) / GAP_VIEW.STRIPE, 1 / GAP_VIEW.STRIPE),
  );
  b.stripes.push(farFace(track, j, g.gapEnd));
  // beacons on the parapet ends at the lip: a red body + a pulsing glow
  for (const d of [wl - pw / 2, wr + pw / 2]) {
    const body = at(track, j.s - 0.25, d, DECK.PARAPET_HEIGHT + 0.15);
    b.structure.push(place(painted(new THREE.BoxGeometry(0.3, 0.3, 0.3), GAP_VIEW.BEACON_COLOR), body.x, body.y, body.z));
    beaconGlow(at(track, j.s - 0.25, d, DECK.PARAPET_HEIGHT + GAP_VIEW.BEACON_Y), b.glows);
  }
  // landing guide lights over LIGHT_LENGTH from the far edge (v: one texture height over the whole length)
  const l0 = g.gapEnd + 0.5;
  const l1 = g.gapEnd + GAP_VIEW.LIGHT_LENGTH;
  if (inRange(l1)) {
    const lw = track.wallLeft(l0) + 0.4;
    const rw = track.wallRight(l0) - 0.4;
    b.lights.push(strip(track, l0, l1, lw, rw, (s) => LIFT + 0.005 + profile.deckOffset(s), 6, (rw - lw) / GAP_VIEW.LIGHT_SPACING, 1 / (l1 - l0)));
  }
  // LANDING ▲ paint, GAP paint + amber signs before the lip, the closure sign at the window entry
  const paint = (c: number, v0: number, v1: number) => {
    if (!inRange(c - GAP_VIEW.PAINT_HALF) || !inRange(c + GAP_VIEW.PAINT_HALF)) return;
    const half = (track.wallRight(c) - track.wallLeft(c)) * 0.3;
    const h = GAP_VIEW.PAINT_HALF;
    b.paints.push(remapV(strip(track, c - h, c + h, -half, half, (s) => LIFT + profile.deckOffset(s), 2, 1, 1 / (2 * h)), v0, v1));
  };
  paint(g.gapEnd + GAP_VIEW.LANDING_PAINT_AT, 0, 0.5);
  for (const back of GAP.GAP_WARN_AT) {
    const s = j.s - back;
    if (!inRange(s)) continue;
    paint(s, 0.5, 1);
    signGantry(track, s, b.structure, b.signs, 0.5, 1);
  }
  const entry = track.closed ? track.wrapS(g.closeFrom - GAP_VIEW.CLOSURE_SIGN_LEAD) : g.closeFrom - GAP_VIEW.CLOSURE_SIGN_LEAD;
  if (inRange(entry)) signGantry(track, entry, b.structure, b.signs, 0, 0.5);
  // landing zone: from the vRec landing point to the one of a gate-boosted take-off (64 m/s)
  const za = j.s + flight(j, g.vRec).distance;
  const zb = j.s + flight(j, 64).distance;
  if (inRange(za) && inRange(zb)) b.zones.push(strip(track, za, zb, track.wallLeft(za), track.wallRight(za), (s) => LIFT + profile.deckOffset(s), 8, 1, 1));
}

export function buildJumpRampView(course: CourseDef, track: Track): JumpRampView {
  const group = new THREE.Group();
  group.name = 'jumps';
  const profile = new JumpProfile(course.jumps, track);
  const updates: ((time: number) => void)[] = [];
  const view: JumpRampView = { group, update: (time) => updates.forEach((u) => u(time)) };
  if (profile.count === 0) return view;
  const inRange = (s: number) => track.closed || (s >= 0 && s <= track.length);

  const ramps: THREE.BufferGeometry[] = [];
  const structure: THREE.BufferGeometry[] = [];
  const paints: THREE.BufferGeometry[] = [];
  const signs: THREE.BufferGeometry[][] = [[], []]; // [fence, no fence]
  const zones: THREE.BufferGeometry[] = [];
  const steps: THREE.BufferGeometry[] = [];
  const gb = { structure, stripes: steps, paints: [] as THREE.BufferGeometry[], signs: [] as THREE.BufferGeometry[], lights: [] as THREE.BufferGeometry[], glows: [] as THREE.BufferGeometry[], zones };
  for (let i = 0; i < profile.jumps.length; i++) {
    const j = profile.jumps[i];
    const gs = profile.gapSpec(i);
    if (gs) {
      // v1.3 gap: its own ramp (below), signs, paint and landing zone
      const s0 = j.s - j.rampLength;
      const wl = track.wallLeft(j.s);
      const wr = track.wallRight(j.s);
      ramps.push(
        strip(track, s0, j.s, wl, wr, (s) => (j.lipHeight * (s - s0)) / j.rampLength + 0.005, JUMP_VIEW.RAMP_SEGMENTS, 3, 1 / JUMP_VIEW.CHEVRON_REPEAT),
      );
      rampStructure(track, j, structure);
      gapParts(track, j, gs, gb, profile, inRange);
      continue;
    }
    if (j.drop > 0) steps.push(stepFace(track, j));
    const s0 = j.s - j.rampLength;
    const wl = track.wallLeft(j.s);
    const wr = track.wallRight(j.s);
    ramps.push(
      strip(track, s0, j.s, wl, wr, (s) => (j.lipHeight * (s - s0)) / j.rampLength + 0.005, JUMP_VIEW.RAMP_SEGMENTS, 3, 1 / JUMP_VIEW.CHEVRON_REPEAT),
    );
    rampStructure(track, j, structure);
    for (const back of JUMP_VIEW.PAINT_AT) {
      const s = j.s - back;
      if (!inRange(s)) continue;
      const half = (track.wallRight(s) - track.wallLeft(s)) * 0.3;
      paints.push(strip(track, s - 6, s + 6, -half, half, () => LIFT, 2, 1, 1 / 12));
      signGantry(track, s, structure, signs[j.fence ? 0 : 1]);
    }
    const land = j.s + flight(j, JUMP.V_REF_LANDING).distance;
    const za = land - JUMP.LANDING_ZONE_HALF;
    const zb = land + JUMP.LANDING_ZONE_HALF;
    if (inRange(za) && inRange(zb)) {
      zones.push(strip(track, za, zb, track.wallLeft(land), track.wallRight(land), (s) => LIFT + profile.deckOffset(s), 8, 1, 1));
    }
  }

  const decal = (map: THREE.Texture | null, color: THREE.ColorRepresentation, opacity: number) =>
    new THREE.MeshBasicMaterial({
      map,
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
  const ramp = new THREE.Mesh(merge(ramps), new THREE.MeshLambertMaterial({ map: jumpRampTexture(), side: THREE.DoubleSide }));
  ramp.receiveShadow = true;
  group.add(ramp);
  const st = new THREE.Mesh(merge(structure), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  st.castShadow = true;
  group.add(st);
  if (paints.length) group.add(new THREE.Mesh(merge(paints), decal(jumpPaintTexture(), '#ffffff', 1)));
  for (let k = 0; k < 2; k++) {
    if (!signs[k].length) continue;
    group.add(new THREE.Mesh(merge(signs[k]), new THREE.MeshBasicMaterial({ map: jumpSignTexture(k === 1), toneMapped: false })));
  }
  if (steps.length) {
    const sm = new THREE.Mesh(merge(steps), new THREE.MeshLambertMaterial({ map: cautionStripeTexture(), side: THREE.DoubleSide }));
    sm.castShadow = true;
    sm.name = 'jumpStep';
    group.add(sm);
  }
  if (zones.length) group.add(new THREE.Mesh(merge(zones), decal(null, JUMP_VIEW.ZONE_COLOR, JUMP_VIEW.ZONE_OPACITY)));
  // v1.3 gap batches
  if (gb.paints.length) group.add(new THREE.Mesh(merge(gb.paints), decal(gapPaintTexture(), '#ffffff', 1)));
  if (gb.signs.length) {
    const g0 = profile.gaps[0];
    group.add(new THREE.Mesh(merge(gb.signs), new THREE.MeshBasicMaterial({ map: gapSignTexture(g0.gap, g0.vRecKmh), toneMapped: false })));
  }
  if (gb.lights.length) {
    const tex = landingLightTexture(GAP_VIEW.LIGHT_ROWS);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: GAP_VIEW.LIGHT_COLOR,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const lm = new THREE.Mesh(merge(gb.lights), mat);
    lm.name = 'gapLights';
    group.add(lm);
    // chase near → far: the bright row steps one row forward LIGHT_HZ times a second
    updates.push((time) => {
      const k = Math.floor(time * GAP_VIEW.LIGHT_HZ) % GAP_VIEW.LIGHT_ROWS;
      tex.offset.y = -k / GAP_VIEW.LIGHT_ROWS;
    });
  }
  if (gb.glows.length) {
    const mat = new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color: GAP_VIEW.BEACON_COLOR,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    const bm = new THREE.Mesh(merge(gb.glows), mat);
    bm.name = 'gapBeacons';
    group.add(bm);
    updates.push((time) => {
      const c = Math.max(0, Math.cos(2 * Math.PI * GAP_VIEW.BEACON_HZ * time));
      mat.opacity = GAP_VIEW.BEACON_MIN + (1 - GAP_VIEW.BEACON_MIN) * c * c * c;
    });
  }
  return view;
}
