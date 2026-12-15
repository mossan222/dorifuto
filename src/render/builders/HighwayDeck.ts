// Elevated highway deck (SPEC 8.5): road surface, lane markings, parapets + rails, deck sides / underside,
// start / goal checker bands, overhead gantries (checkpoint panels glow when passed), curve arrow
// boards on the outer parapet (R < CHEVRON_MAX_R) and decorative merge ramps. The cross-section is swept
// along the track every DECK_DS and merged per CHUNK_LENGTH chunk (frustum culling per chunk).
// v1.1: a step-down jump (drop > 0, SPEC 11.2) lowers the deck after its lip: setDeckJumps registers it
// per track, ringAt follows it (road, parapets, markings, gantries, pillars, lamps) and the swept strips
// are split at the lip (the step face itself is drawn by JumpRampView).
// v1.3: a gap jump (SPEC 13.7) leaves the deck out over (lip, gapEnd) — no road, markings, parapets or
// underside there — and gets decorative exit / entry ramps at its traffic window ends (SPEC 13.5).
import * as THREE from 'three';
import { DECK } from '../../config/highwayCity';
import { PALETTE } from '../../config/palette';
import { TRACK } from '../../config/track';
import type { CourseDef, JumpDef } from '../../courses/CourseTypes';
import { wrapPi } from '../../physics/math2d';
import { JumpProfile } from '../../physics/track/JumpProfile';
import { createTrackPoint, type Track } from '../../physics/track/Track';
import { merge, painted, place } from '../geometry';
import { asphaltTexture, checkerTexture, curveSignTexture, signPanelTexture } from '../textures';
import { fogResist, registerRoad } from '../weather/fogResist';

/** One cross-section station along a swept strip. */
export interface Ring {
  s: number;
  x: number;
  y: number;
  z: number;
  psi: number;
  bank: number;
  wl: number; // wall left (negative)
  wr: number; // wall right
}

export type Profile = (r: Ring) => number;

/** Indexed mesh accumulator (positions / colours / uvs). */
export class MeshBuf {
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  get empty(): boolean {
    return this.idx.length === 0;
  }

  /**
   * Sweep the profile edge A→B along the rings. Face normal = A→B rotated +90° in the (d, h) plane,
   * so a clockwise walk around the cross-section (top: left → right) faces outward.
   */
  strip(
    rings: readonly Ring[],
    dA: Profile,
    hA: number,
    dB: Profile,
    hB: number,
    color: THREE.Color,
    uvFn?: (r: Ring, d: number, side: 0 | 1) => [number, number],
  ): void {
    if (rings.length < 2) return;
    const base = this.pos.length / 3;
    for (const r of rings) {
      const da = dA(r);
      const db = dB(r);
      this.vertex(r, da, hA, color, uvFn ? uvFn(r, da, 0) : [0, 0]);
      this.vertex(r, db, hB, color, uvFn ? uvFn(r, db, 1) : [0, 0]);
    }
    for (let i = 0; i < rings.length - 1; i++) {
      const a0 = base + i * 2;
      const b0 = a0 + 1;
      const a1 = a0 + 2;
      const b1 = a0 + 3;
      this.idx.push(a0, b0, a1, b0, b1, a1);
    }
  }

  private vertex(r: Ring, d: number, h: number, c: THREE.Color, uv: [number, number]): void {
    this.pos.push(r.x - Math.cos(r.psi) * d, r.y - d * Math.sin(r.bank) + h, r.z + Math.sin(r.psi) * d);
    this.col.push(c.r, c.g, c.b);
    this.uv.push(uv[0], uv[1]);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const tmpPoint = createTrackPoint();

/** Lowered-deck profile of a track (step-down jumps): the deck offset and the lips where it steps. */
interface DeckDrop {
  offset: (s: number) => number;
  lips: number[];
  /** v1.3: open gaps [lip, gapEnd] (course s; the deck is missing in between). */
  gaps: [number, number][];
}
const deckDrops = new WeakMap<Track, DeckDrop>();

/**
 * Register the course jumps of a track before building its scenery: with a step-down jump (drop > 0) the
 * deck and everything on / under it follow JumpProfile.deckOffset (SPEC 11.2). No drop → unregistered.
 */
export function setDeckJumps(track: Track, jumps: readonly JumpDef[] | undefined): void {
  const prof = new JumpProfile(jumps, track);
  const lips = prof.jumps.filter((j) => j.drop > 0).map((j) => j.s);
  const gaps = prof.gaps.map((g): [number, number] => [g.lip, g.gapEnd]);
  if (lips.length || gaps.length) deckDrops.set(track, { offset: (s) => prof.deckOffset(s), lips, gaps });
  else deckDrops.delete(track);
}

/** v1.3: the deck is missing at s (inside a gap jump's gap grown by `margin` at both ends). */
export function deckGapAt(track: Track, s: number, margin = 0): boolean {
  const g = deckDrops.get(track)?.gaps;
  if (!g) return false;
  for (const [a, b] of g) {
    const lo = a - margin;
    const hi = b + margin;
    if (track.closed ? track.wrapS(s - lo) < hi - lo : s > lo && s < hi) return true;
  }
  return false;
}

/** Visual deck height offset at s (≤ 0 on a lowered landing deck, else 0). */
export function deckLift(track: Track, s: number): number {
  const d = deckDrops.get(track);
  return d ? d.offset(s) : 0;
}

export function ringAt(track: Track, s: number, out?: Ring): Ring {
  const p = track.sampleAt(s, tmpPoint);
  const r = out ?? ({} as Ring);
  r.s = s;
  r.x = p.x;
  r.y = p.y + deckLift(track, s);
  r.z = p.z;
  r.psi = p.psi;
  r.bank = p.bank;
  r.wl = track.wallLeft(s);
  r.wr = track.wallRight(s);
  return r;
}

/** s values where a wall jumps outward (merge-lane entries), the deck steps down (drop lips) or a gap ends: strips are split there. */
function wallSteps(track: Track): number[] {
  const d = deckDrops.get(track);
  const ends = (d?.gaps ?? []).map(([, b]) => (track.closed ? track.wrapS(b) : b));
  const w = (s: number) => (track.closed ? track.wrapS(s) : s);
  const lips = [...(d?.lips ?? []), ...(d?.gaps ?? []).map(([a]) => a)].map(w);
  return [...new Set([...track.extraLanes.map((e) => e.sStart), ...lips, ...ends])];
}

/**
 * Rings covering [a, b], every DECK_DS plus the given breakpoints, split into separate runs at wall
 * steps (the run before a step ends just short of it, so the parapet opens there).
 */
export function ringRuns(track: Track, a: number, b: number, breaks: readonly number[]): Ring[][] {
  const steps = wallSteps(track).filter((s) => s > a && s < b);
  const cuts = [a, ...steps.sort((p, q) => p - q), b];
  const runs: Ring[][] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const lo = cuts[i];
    const hi = i + 1 < cuts.length - 1 ? cuts[i + 1] - 1e-3 : cuts[i + 1];
    const ss = new Set<number>([lo, hi]);
    for (let s = Math.ceil(lo / TRACK.DECK_DS) * TRACK.DECK_DS; s < hi; s += TRACK.DECK_DS) ss.add(s);
    for (const s of breaks) if (s > lo && s < hi) ss.add(s);
    const list = [...ss].sort((p, q) => p - q);
    if (deckGapAt(track, (lo + hi) / 2)) continue; // v1.3: no deck over a gap
    if (list.length >= 2) runs.push(list.map((s) => ringAt(track, s)));
  }
  return runs;
}

/** Interval list of a dash pattern (period = dash + gap) clipped to [a, b]. */
export function dashes(a: number, b: number, dash: number, gap: number, phase = 0): [number, number][] {
  const out: [number, number][] = [];
  const period = dash + gap;
  for (let k = Math.floor((a - phase) / period); ; k++) {
    const s0 = phase + k * period;
    if (s0 >= b) break;
    const lo = Math.max(a, s0);
    const hi = Math.min(b, s0 + dash);
    if (hi - lo > 0.05) out.push([lo, hi]);
  }
  return out;
}

const C = (hex: string) => new THREE.Color(hex);

/**
 * Split rings into runs with / without the wall on `side` (hazard sections, SPEC 11.3): each interval is
 * classified at its midpoint, neighbouring runs share their boundary ring.
 */
function wallRuns(track: Track, rings: readonly Ring[], side: -1 | 1): [Ring[], boolean][] {
  if (track.hazards.length === 0 || rings.length < 2) return [[rings as Ring[], true]];
  const out: [Ring[], boolean][] = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const wall = track.hasWall((rings[i].s + rings[i + 1].s) / 2, side);
    const last = out[out.length - 1];
    if (last && last[1] === wall) last[0].push(rings[i + 1]);
    else out.push([[rings[i], rings[i + 1]], wall]);
  }
  return out;
}

function addStructure(buf: MeshBuf, rings: readonly Ring[], track: Track): void {
  const pw = DECK.PARAPET_WIDTH;
  const ph = DECK.PARAPET_HEIGHT;
  const th = DECK.THICKNESS;
  const parapet = C(PALETTE.deckParapet);
  const side = C(PALETTE.deckSide);
  const bottom = C(PALETTE.deckBottom);
  const rail = C(PALETTE.deckRail);
  const lOut: Profile = (r) => r.wl - pw;
  const lIn: Profile = (r) => r.wl;
  const rIn: Profile = (r) => r.wr;
  const rOut: Profile = (r) => r.wr + pw;
  const rw = DECK.RAIL_WIDTH / 2;
  const rails = (run: readonly Ring[], centre: Profile) => {
    const a: Profile = (r) => centre(r) - rw;
    const b: Profile = (r) => centre(r) + rw;
    buf.strip(run, a, DECK.RAIL_BOTTOM, a, DECK.RAIL_TOP, rail);
    buf.strip(run, a, DECK.RAIL_TOP, b, DECK.RAIL_TOP, rail);
    buf.strip(run, b, DECK.RAIL_TOP, b, DECK.RAIL_BOTTOM, rail);
  };
  // clockwise around the cross-section → outward faces. A hazard side has no parapet / rail: the bare
  // deck edge shows at the wall line (SPEC 11.3)
  for (const [run, wall] of wallRuns(track, rings, -1)) {
    if (!wall) {
      buf.strip(run, lIn, -th, lIn, 0, side); // exposed left deck edge
      continue;
    }
    buf.strip(run, lOut, -th, lOut, ph, side); // left outer face
    buf.strip(run, lOut, ph, lIn, ph, parapet); // left parapet top
    buf.strip(run, lIn, ph, lIn, 0, parapet); // left inner face
    rails(run, (r) => r.wl - pw / 2);
  }
  for (const [run, wall] of wallRuns(track, rings, 1)) {
    if (!wall) {
      buf.strip(run, rIn, 0, rIn, -th, side); // exposed right deck edge
      continue;
    }
    buf.strip(run, rIn, 0, rIn, ph, parapet); // right inner face
    buf.strip(run, rIn, ph, rOut, ph, parapet); // right parapet top
    buf.strip(run, rOut, ph, rOut, -th, side); // right outer face
    rails(run, (r) => r.wr + pw / 2);
  }
  buf.strip(rings, rOut, -th, lOut, -th, bottom); // underside
}

/** Road surface strip wall to wall (uv: world-scaled asphalt). Also used by the touge road. */
export function addRoad(buf: MeshBuf, rings: readonly Ring[]): void {
  const white = C('#ffffff');
  buf.strip(rings, (r) => r.wl, 0, (r) => r.wr, 0, white, (r, d) => [d / 4, r.s / 8]);
}

/** A painted line of width w centred on d(s), over [a, b]. */
function addLine(buf: MeshBuf, track: Track, a: number, b: number, d: (s: number) => number, w: number, breaks: number[]): void {
  const white = C(PALETTE.lineWhite);
  for (const run of ringRuns(track, a, b, breaks)) {
    buf.strip(run, (r) => d(r.s) - w / 2, DECK.LINE_Y, (r) => d(r.s) + w / 2, DECK.LINE_Y, white);
  }
}

function addMarkings(buf: MeshBuf, track: Track, a: number, b: number, breaks: number[]): void {
  const lw = TRACK.LANE_WIDTH;
  const n = track.lanes;
  const half = (n * lw) / 2;
  // lane boundaries: white dashes
  for (let i = 1; i < n; i++) {
    const d = i * lw - half;
    for (const [lo, hi] of dashes(a, b, DECK.LANE_DASH, DECK.LANE_GAP)) addLine(buf, track, lo, hi, () => d, DECK.LANE_LINE_W, breaks);
  }
  // outer edge lines follow the merge lane width; the base edge becomes a thick dash where it is open
  for (const side of [-1, 1] as const) {
    const key = side < 0 ? 'left' : 'right';
    const edge = (s: number) => side * (half + lw * track.extraLaneFactor(key, s) + DECK.EDGE_LINE_W / 2);
    addLine(buf, track, a, b, edge, DECK.EDGE_LINE_W, breaks);
    for (const x of track.extraLanes) {
      if (x.side !== key) continue;
      const lo = Math.max(a, x.sStart);
      const hi = Math.min(b, x.sEnd);
      if (hi <= lo) continue;
      for (const [p, q] of dashes(lo, hi, DECK.MERGE_DASH, DECK.MERGE_GAP, x.sStart)) {
        addLine(buf, track, p, q, () => side * half, DECK.MERGE_LINE_W, breaks);
      }
    }
  }
}

function lambert(opts: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial(opts);
}

export interface DeckMaterials {
  road: THREE.Material;
  lines: THREE.Material;
  structure: THREE.Material;
}

let mats: DeckMaterials | null = null;
function materials(): DeckMaterials {
  if (!mats) {
    mats = {
      road: registerRoad(lambert({ color: '#ffffff', map: asphaltTexture() })),
      lines: fogResist(lambert({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 'mark'),
      structure: lambert({ vertexColors: true, side: THREE.DoubleSide }),
    };
  }
  return mats;
}

function mesh(buf: MeshBuf, mat: THREE.Material, cast: boolean): THREE.Mesh | null {
  if (buf.empty) return null;
  const m = new THREE.Mesh(buf.build(), mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/** Checker band across the road at s (rings follow the bank). */
export function addChecker(buf: MeshBuf, track: Track, s: number): void {
  const h = DECK.CHECKER_LENGTH / 2;
  const t = DECK.CHECKER_TILE;
  for (const run of ringRuns(track, s - h, s + h, [])) {
    buf.strip(run, (r) => r.wl, DECK.LINE_Y, (r) => r.wr, DECK.LINE_Y, C('#ffffff'), (r, d) => [d / (8 * t), (r.s - s + h) / (2 * t)]);
  }
}

/**
 * Overhead gantry (poles on both parapets, beam, sign panel facing the approaching car).
 * poleBase: height the poles stand on (the parapet top; 0 = the ground beside the road, touge).
 * @returns the panel material (checkpoint glow)
 */
export function gantry(
  track: Track,
  s: number,
  text: string,
  structure: THREE.BufferGeometry[],
  group: THREE.Group,
  poleBase: number = DECK.PARAPET_HEIGHT,
  color: string = PALETTE.gantry,
): THREE.MeshBasicMaterial {
  const r = ringAt(track, s);
  const pw = DECK.PARAPET_WIDTH;
  const top = DECK.GANTRY_HEIGHT;
  const pole = DECK.GANTRY_POLE;
  const beamH = DECK.GANTRY_BEAM;
  const at = (d: number, h: number) => ({
    x: r.x - Math.cos(r.psi) * d,
    y: r.y - d * Math.sin(r.bank) + h,
    z: r.z + Math.sin(r.psi) * d,
  });
  const poleLen = top - poleBase;
  for (const d of [r.wl - pw / 2, r.wr + pw / 2]) {
    const p = at(d, poleBase + poleLen / 2);
    structure.push(place(painted(new THREE.BoxGeometry(pole, poleLen, pole), color), p.x, p.y, p.z, r.psi));
  }
  const span = r.wr - r.wl + pw;
  const c = at((r.wl + r.wr) / 2, top - beamH / 2);
  structure.push(place(painted(new THREE.BoxGeometry(span, beamH, beamH), color), c.x, c.y, c.z, r.psi));
  // sign panel: textured front (facing −t), plain back plate
  const pc = at((r.wl + r.wr) / 2, top - beamH - DECK.PANEL_H / 2 + 0.2);
  structure.push(
    place(painted(new THREE.BoxGeometry(DECK.PANEL_W, DECK.PANEL_H, 0.08), PALETTE.signPanel), pc.x, pc.y, pc.z, r.psi),
  );
  const mat = new THREE.MeshBasicMaterial({ map: signPanelTexture(text), toneMapped: false });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(DECK.PANEL_W, DECK.PANEL_H), mat);
  panel.position.set(pc.x - Math.sin(r.psi) * 0.05, pc.y, pc.z - Math.cos(r.psi) * 0.05);
  panel.rotation.y = r.psi + Math.PI;
  group.add(panel);
  return mat;
}

/**
 * Curve arrow boards (SPEC 8.5): every CHEVRON_SPACING m where the radius is below CHEVRON_MAX_R,
 * on the outer parapet, facing the approaching car, chevrons pointing into the turn. One mesh.
 */
function buildCurveSigns(track: Track): THREE.Mesh | null {
  const p = createTrackPoint();
  const size = DECK.CHEVRON_SIZE;
  const pw = DECK.PARAPET_WIDTH;
  const geos: THREE.BufferGeometry[] = [];
  for (let s = DECK.CHEVRON_SPACING / 2; s < track.length; ) {
    track.sampleAt(s, p);
    const k = Math.abs(p.kappa);
    // tight curves (R < CHEVRON_TIGHT_R, hairpins) get the boards closer together (SPEC 11.5)
    const here = s;
    s += k > 1 / DECK.CHEVRON_TIGHT_R ? DECK.CHEVRON_SPACING_TIGHT : DECK.CHEVRON_SPACING;
    if (k < 1 / DECK.CHEVRON_MAX_R) continue;
    if (deckGapAt(track, here, 2)) continue;
    const right = p.kappa < 0; // right-hand curve: board on the left, arrows point right
    if (!track.hasWall(here, right ? -1 : 1)) continue; // no parapet in a hazard section
    const d = right ? track.wallLeft(here) - pw / 2 : track.wallRight(here) + pw / 2;
    const g = new THREE.PlaneGeometry(size, size);
    if (!right) {
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    }
    geos.push(
      place(
        g,
        p.x - Math.cos(p.psi) * d,
        p.y - d * Math.sin(p.bank) + DECK.CHEVRON_Y,
        p.z + Math.sin(p.psi) * d,
        p.psi + Math.PI,
      ),
    );
  }
  if (!geos.length) return null;
  const m = new THREE.Mesh(merge(geos), new THREE.MeshBasicMaterial({ map: curveSignTexture(), side: THREE.DoubleSide }));
  m.name = 'curveSigns';
  return m;
}

/** Barrier box across the deck at s (sprint ends). */
export function endWall(track: Track, s: number, structure: THREE.BufferGeometry[]): void {
  const r = ringAt(track, s);
  const w = r.wr - r.wl + 2 * DECK.PARAPET_WIDTH;
  const h = DECK.END_WALL_HEIGHT + DECK.THICKNESS;
  const d = (r.wl + r.wr) / 2;
  structure.push(
    place(
      painted(new THREE.BoxGeometry(w, h, 0.6), PALETTE.deckParapet),
      r.x - Math.cos(r.psi) * d,
      r.y + h / 2 - DECK.THICKNESS,
      r.z + Math.sin(r.psi) * d,
      r.psi,
    ),
  );
}

/**
 * Decorative merge ramp rising from the ground to the merge lane at sStart. v1.3: dir −1 = an exit ramp
 * leaving the deck at sStart and going down ahead of it (gap traffic window, SPEC 13.5).
 */
function addRamp(buf: MeshBuf, track: Track, side: -1 | 1, sStart: number, dir: 1 | -1 = 1): void {
  const lw = TRACK.LANE_WIDTH;
  const dEnd = side * (track.halfWidth + lw / 2);
  const dFoot = dEnd + side * DECK.RAMP_OFFSET;
  const p1 = track.toWorld(sStart, dEnd, { x: 0, y: 0, z: 0 });
  // Foot: beside the road RAMP_LENGTH back (a chord on the inside of a curve that bends toward the
  // ramp side), or straight back along the tangent at sStart when the road before it bends away from
  // the ramp (the hairpin-exit JCT merge) — the chord would cut across that curve's deck.
  const sFoot = dir > 0 ? Math.max(0, sStart - DECK.RAMP_LENGTH) : Math.min(track.length, sStart + DECK.RAMP_LENGTH);
  const psi0 = track.sampleAt(sStart, createTrackPoint()).psi;
  // turn along the ramp's travel (foot → top merging in, top → foot exiting); > 0: left turn
  const turn = dir * wrapPi(psi0 - track.sampleAt(sFoot, createTrackPoint()).psi);
  let p0: { x: number; y: number; z: number };
  if (side * turn < 0) {
    p0 = track.toWorld(sFoot, dFoot, { x: 0, y: 0, z: 0 });
  } else {
    const back = sStart - sFoot;
    p0 = {
      x: p1.x - Math.sin(psi0) * back - Math.cos(psi0) * (dFoot - dEnd),
      y: 0,
      z: p1.z - Math.cos(psi0) * back + Math.sin(psi0) * (dFoot - dEnd),
    };
  }
  p0.y = 0;
  const psi = Math.atan2(p1.x - p0.x, p1.z - p0.z);
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const rings: Ring[] = [];
  const n = Math.max(2, Math.ceil(len / 8));
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    rings.push({
      s: u * len,
      x: p0.x + (p1.x - p0.x) * u,
      y: p0.y + (p1.y - p0.y) * u,
      z: p0.z + (p1.z - p0.z) * u,
      psi,
      bank: 0,
      wl: -lw / 2 - TRACK.SHOULDER_WIDTH / 2,
      wr: lw / 2 + TRACK.SHOULDER_WIDTH / 2,
    });
  }
  const th = DECK.RAMP_THICKNESS;
  const ph = DECK.PARAPET_HEIGHT;
  const pw = DECK.PARAPET_WIDTH;
  const top = C(PALETTE.rampTop);
  const sideC = C(PALETTE.deckSide);
  const par = C(PALETTE.deckParapet);
  const wl: Profile = (r) => r.wl;
  const wr: Profile = (r) => r.wr;
  buf.strip(rings, wl, -th, wl, 0, sideC);
  buf.strip(rings, wl, 0, wr, 0, top);
  buf.strip(rings, wr, 0, wr, -th, sideC);
  buf.strip(rings, wr, -th, wl, -th, C(PALETTE.deckBottom));
  // parapet on the outer side only (an exit ramp is swept backwards: its outer side is the other one)
  const ps = side * dir;
  const o = ps < 0 ? wl : wr;
  const oo: Profile = (r) => o(r) + ps * pw;
  if (ps < 0) {
    buf.strip(rings, oo, 0, oo, ph, par);
    buf.strip(rings, oo, ph, o, ph, par);
    buf.strip(rings, o, ph, o, 0, par);
  } else {
    buf.strip(rings, o, 0, o, ph, par);
    buf.strip(rings, o, ph, oo, ph, par);
    buf.strip(rings, oo, ph, oo, 0, par);
  }
}

/** Build the deck of a course. Chunks of CHUNK_LENGTH metres are separate meshes. */
export interface HighwayDeckView {
  group: THREE.Group;
  /** Checkpoint sign panel materials (index = checkpoint), for the pass glow. */
  checkpointPanels: THREE.MeshBasicMaterial[];
}

export function buildHighwayDeck(course: CourseDef, track: Track): HighwayDeckView {
  const group = new THREE.Group();
  group.name = 'deck';
  const m = materials();
  const L = track.length;
  const breaks: number[] = [];
  for (const x of track.extraLanes) breaks.push(x.sTaper, x.sEnd);
  for (const h of track.hazards) breaks.push(h.sStart, h.sEnd);

  for (let a = 0; a < L - 1e-6; a += TRACK.CHUNK_LENGTH) {
    const b = Math.min(L, a + TRACK.CHUNK_LENGTH);
    const road = new MeshBuf();
    const lines = new MeshBuf();
    const structure = new MeshBuf();
    for (const run of ringRuns(track, a, b, breaks)) {
      addRoad(road, run);
      addStructure(structure, run, track);
    }
    addMarkings(lines, track, a, b, breaks);
    for (const [buf, mat, cast] of [
      [road, m.road, false],
      [lines, m.lines, false],
      [structure, m.structure, true],
    ] as const) {
      const me = mesh(buf, mat, cast);
      if (me) group.add(me);
    }
  }

  // start / goal / checkpoints
  const checker = new MeshBuf();
  const goalS = course.type === 'lap' ? 0 : (course.goalS ?? L);
  addChecker(checker, track, course.startS);
  if (Math.abs(goalS - course.startS) > 1) addChecker(checker, track, goalS);
  const cm = new THREE.Mesh(
    checker.build(),
    lambert({ map: checkerTexture(), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  );
  cm.receiveShadow = true;
  group.add(cm);

  const extras = new MeshBuf();
  for (const x of track.extraLanes) addRamp(extras, track, x.side === 'left' ? -1 : 1, x.sStart);
  // v1.3 (SPEC 13.5): the traffic leaves by a left exit before a gap and comes back by a right entry after it
  for (const g of new JumpProfile(course.jumps, track).gaps) {
    const wrap = (s: number) => (track.closed ? track.wrapS(s) : s);
    if (track.closed || g.closeFrom > DECK.RAMP_LENGTH) addRamp(extras, track, -1, wrap(g.closeFrom), -1);
    if (track.closed || g.closeTo < track.length - DECK.RAMP_LENGTH) addRamp(extras, track, 1, wrap(g.closeTo), 1);
  }
  const em = mesh(extras, m.structure, true);
  if (em) group.add(em);

  const structure: THREE.BufferGeometry[] = [];
  if (course.type === 'lap') {
    gantry(track, 0, 'START / GOAL', structure, group);
  } else {
    gantry(track, course.startS, 'START', structure, group);
    gantry(track, goalS, 'GOAL', structure, group);
    endWall(track, 0.3, structure);
    endWall(track, L - 0.3, structure);
  }
  const checkpointPanels = course.checkpoints.map((s, i) => gantry(track, s, `CP${i + 1}`, structure, group));
  const signs = buildCurveSigns(track);
  if (signs) group.add(signs);
  const sm = new THREE.Mesh(merge(structure), lambert({ vertexColors: true }));
  sm.castShadow = sm.receiveShadow = true;
  group.add(sm);
  return { group, checkpointPanels };
}
