// Touge road (SPEC_TOUGE_COURSE 3.1 / 3.3): the road laid on the terrain instead of the elevated deck.
// Per CHUNK_LENGTH chunk: asphalt, lines (white edge lines, orange solid centre line, gutters) and the
// roadside structure — W-beam guard rail on posts on the valley side, concrete retaining wall on the
// mountain side, nothing on the open side of a hazard — plus a skirt under the wall line that hides the
// terrain seam. Whole course: START / CP / GOAL gantries on ground poles, end barriers, curve arrow boards
// on posts, reflectors (delineators) on the rail / wall top, curve mirrors and a sodium lamp with an orange
// light pool at every hairpin. Reflectors, mirrors, lamp heads and lines are unlit (MeshBasicMaterial) so
// they glow at night; no light is added (SPEC 3.5).
import * as THREE from 'three';
import { TOUGE_ROAD } from '../../config/touge';
import { TRACK } from '../../config/track';
import type { CourseDef } from '../../courses/CourseTypes';
import { findHairpins } from '../../gameplay/CourseRules';
import { segLength } from '../../physics/track/PathBuilder';
import { createTrackPoint, type Track } from '../../physics/track/Track';
import { merge, painted, place } from '../geometry';
import { asphaltTexture, checkerTexture, curveSignTexture, glowTexture } from '../textures';
import { addChecker, addRoad, endWall, gantry, MeshBuf, ringRuns, type Profile, type Ring } from './HighwayDeck';
import type { TougeTerrainLayout } from './TougeTerrainLayout';
import { fogResist, registerPool, registerRoad } from '../weather/fogResist';

export interface TougeRoadView {
  group: THREE.Group;
  /** Checkpoint sign panel materials (index = checkpoint), for the pass glow. */
  checkpointPanels: THREE.MeshBasicMaterial[];
}

type SideStyle = 'open' | 'rail' | 'wall';

interface TougeMaterials {
  road: THREE.Material;
  lines: THREE.Material;
  structure: THREE.Material;
  glow: THREE.Material;
  chevrons: THREE.Material;
  pools: THREE.Material;
  checker: THREE.Material;
  solid: THREE.Material;
}

let mats: TougeMaterials | null = null;
function materials(): TougeMaterials {
  if (!mats) {
    const R = TOUGE_ROAD;
    mats = {
      road: registerRoad(new THREE.MeshLambertMaterial({ color: R.ASPHALT_COLOR, map: asphaltTexture(), emissive: R.ASPHALT_EMISSIVE })),
      lines: fogResist(new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 'mark'),
      structure: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      glow: fogResist(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide })),
      chevrons: fogResist(new THREE.MeshBasicMaterial({ map: curveSignTexture(), side: THREE.DoubleSide })),
      pools: registerPool(fogResist(new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: R.POOL_COLOR,
        transparent: true,
        opacity: R.POOL_OPACITY,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }))),
      checker: new THREE.MeshLambertMaterial({ map: checkerTexture(), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      solid: new THREE.MeshLambertMaterial({ vertexColors: true }),
    };
  }
  return mats;
}

const C = (hex: string) => new THREE.Color(hex);
const tmpP = createTrackPoint();

/** Style of the roadside on `side` at s: open (hazard), guard rail (valley) or retaining wall (mountain). */
function styleAt(track: Track, terrain: TougeTerrainLayout, s: number, side: -1 | 1): SideStyle {
  if (!track.hasWall(s, side)) return 'open';
  return terrain.valleySide(s) === side ? 'rail' : 'wall';
}

/** Split rings into runs of one style (each interval classified at its midpoint; runs share boundary rings). */
function styleRuns(track: Track, terrain: TougeTerrainLayout, rings: readonly Ring[], side: -1 | 1): [Ring[], SideStyle][] {
  const out: [Ring[], SideStyle][] = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const st = styleAt(track, terrain, (rings[i].s + rings[i + 1].s) / 2, side);
    const last = out[out.length - 1];
    if (last && last[1] === st) last[0].push(rings[i + 1]);
    else out.push([[rings[i], rings[i + 1]], st]);
  }
  return out;
}

/** World point at (s, d) on the banked road surface, h above it. */
function at(track: Track, s: number, d: number, h: number): THREE.Vector3 {
  const p = track.sampleAt(track.closed ? track.wrapS(s) : Math.min(track.length, Math.max(0, s)), tmpP);
  return new THREE.Vector3(p.x - Math.cos(p.psi) * d, p.y - d * Math.sin(p.bank) + h, p.z + Math.sin(p.psi) * d);
}

/** A box post standing at (s, d) from h0 to h1. */
function post(track: Track, s: number, d: number, h0: number, h1: number, w: number, color: string, out: THREE.BufferGeometry[]): void {
  const q = at(track, s, d, (h0 + h1) / 2);
  out.push(place(painted(new THREE.BoxGeometry(w, h1 - h0, w), color), q.x, q.y, q.z, track.sampleAt(s, tmpP).psi));
}

/** Skirt, guard rail or retaining wall along one side of a ring run. */
function addSide(buf: MeshBuf, posts: THREE.BufferGeometry[], track: Track, run: readonly Ring[], side: -1 | 1, style: SideStyle): void {
  const R = TOUGE_ROAD;
  const wall: Profile = side < 0 ? (r) => r.wl : (r) => r.wr;
  buf.strip(run, wall, 0, wall, -R.SKIRT_DEPTH, C(R.SKIRT_COLOR)); // hides the terrain seam
  if (style === 'rail') {
    const d: Profile = (r) => wall(r) + side * R.RAIL_OFFSET;
    buf.strip(run, d, R.RAIL_BOTTOM, d, R.RAIL_TOP, C(R.RAIL_COLOR));
    const a = run[0].s;
    const b = run[run.length - 1].s;
    for (let s = Math.ceil(a / R.POST_SPACING) * R.POST_SPACING; s <= b; s += R.POST_SPACING) {
      const dd = side < 0 ? track.wallLeft(s) - R.RAIL_OFFSET - R.POST_W : track.wallRight(s) + R.RAIL_OFFSET + R.POST_W;
      post(track, s, dd, -0.4, R.RAIL_TOP - 0.02, R.POST_W, R.POST_COLOR, posts);
    }
  } else if (style === 'wall') {
    const out: Profile = (r) => wall(r) + side * R.WALL_WIDTH;
    const c = C(R.WALL_COLOR);
    buf.strip(run, wall, 0, wall, R.WALL_HEIGHT, c);
    buf.strip(run, wall, R.WALL_HEIGHT, out, R.WALL_HEIGHT, c);
    buf.strip(run, out, R.WALL_HEIGHT, out, -0.5, c);
  }
}

/** Edge lines, the orange centre line and the gutters along the retaining walls. */
function addMarkings(buf: MeshBuf, track: Track, terrain: TougeTerrainLayout, a: number, b: number, breaks: number[]): void {
  const R = TOUGE_ROAD;
  const half = (track.lanes * TRACK.LANE_WIDTH) / 2;
  const y = R.LINE_Y;
  const white = C(R.EDGE_LINE_COLOR);
  const orange = C(R.CENTER_LINE_COLOR);
  const gutter = C(R.GUTTER_COLOR);
  for (const run of ringRuns(track, a, b, breaks)) {
    for (const side of [-1, 1] as const) {
      const e = side * (half + R.EDGE_LINE_W / 2);
      buf.strip(run, () => e - R.EDGE_LINE_W / 2, y, () => e + R.EDGE_LINE_W / 2, y, white);
      for (const [sub, style] of styleRuns(track, terrain, run, side)) {
        if (style !== 'wall') continue;
        const w: Profile = side < 0 ? (r) => r.wl : (r) => r.wr;
        buf.strip(sub, (r) => (side < 0 ? w(r) : w(r) - R.GUTTER_W), y, (r) => (side < 0 ? w(r) + R.GUTTER_W : w(r)), y, gutter);
      }
    }
    buf.strip(run, () => -R.CENTER_LINE_W / 2, y, () => R.CENTER_LINE_W / 2, y, orange);
  }
}

/** A quad of size w × h centred at p, facing yaw (normal = +Z rotated by yaw), painted. */
function quad(p: THREE.Vector3, w: number, h: number, yaw: number, color: string): THREE.BufferGeometry {
  return place(painted(new THREE.PlaneGeometry(w, h), color), p.x, p.y, p.z, yaw);
}

/** Curve arrow boards on posts at the outside of curves (R < CHEVRON_MAX_R), facing the approaching car. */
function addChevrons(track: Track, boards: THREE.BufferGeometry[], posts: THREE.BufferGeometry[]): void {
  const R = TOUGE_ROAD;
  const p = createTrackPoint();
  for (let s = R.CHEVRON_SPACING / 2; s < track.length; ) {
    track.sampleAt(s, p);
    const k = Math.abs(p.kappa);
    const here = s;
    s += k > 1 / R.CHEVRON_TIGHT_R ? R.CHEVRON_SPACING_TIGHT : R.CHEVRON_SPACING;
    if (k < 1 / R.CHEVRON_MAX_R) continue;
    const right = p.kappa < 0; // right-hand curve: board on the left, arrows point right
    const side: -1 | 1 = right ? -1 : 1;
    if (!track.hasWall(here, side)) continue;
    const d = right ? track.wallLeft(here) - R.CHEVRON_OFFSET : track.wallRight(here) + R.CHEVRON_OFFSET;
    const g = new THREE.PlaneGeometry(R.CHEVRON_SIZE, R.CHEVRON_SIZE);
    if (!right) {
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    }
    const c = at(track, here, d, R.CHEVRON_Y);
    boards.push(place(g, c.x, c.y, c.z, p.psi + Math.PI));
    post(track, here, d, -0.3, R.CHEVRON_Y - R.CHEVRON_SIZE / 2, 0.08, R.POST_COLOR, posts);
  }
}

/** Reflectors on the rail / wall top every DELINEATOR_SPACING (left white, right amber). */
function addDelineators(track: Track, terrain: TougeTerrainLayout, glow: THREE.BufferGeometry[]): void {
  const R = TOUGE_ROAD;
  for (let s = R.DELINEATOR_SPACING / 2; s < track.length; s += R.DELINEATOR_SPACING) {
    const psi = track.sampleAt(s, tmpP).psi;
    for (const side of [-1, 1] as const) {
      const st = styleAt(track, terrain, s, side);
      if (st === 'open') continue;
      const wall = side < 0 ? track.wallLeft(s) : track.wallRight(s);
      const d = st === 'rail' ? wall + side * R.RAIL_OFFSET : wall + (side * R.WALL_WIDTH) / 2;
      const h = (st === 'rail' ? R.RAIL_TOP : R.WALL_HEIGHT) + R.DELINEATOR_SIZE / 2 + 0.04;
      glow.push(quad(at(track, s, d, h), R.DELINEATOR_SIZE, R.DELINEATOR_SIZE, psi + Math.PI, side < 0 ? R.DELINEATOR_LEFT : R.DELINEATOR_RIGHT));
    }
  }
}

/** Mirror / lamp stations: the middle of every hairpin, and the exit of other big corners. */
interface Station {
  s: number;
  /** The corner's outside. */
  side: -1 | 1;
  hairpin: boolean;
}

function stations(course: CourseDef, track: Track): Station[] {
  const out: Station[] = [];
  for (const hp of findHairpins(course)) out.push({ s: (hp.sStart + hp.sEnd) / 2, side: hp.angle > 0 ? -1 : 1, hairpin: true });
  let s = 0;
  for (const seg of course.path) {
    const len = segLength(seg);
    if (seg.kind === 'arc' && Math.abs(seg.angle) >= TOUGE_ROAD.MIRROR_EXTRA_ANGLE && Math.abs(seg.angle) < 150) {
      out.push({ s: Math.min(track.length - 1, s + len - 5), side: seg.angle > 0 ? -1 : 1, hairpin: false });
    }
    s += len;
  }
  return out;
}

/** Curve mirror (post, dark face, bright rim) facing the road and the approaching car. */
function addMirror(track: Track, st: Station, structure: THREE.BufferGeometry[], glow: THREE.BufferGeometry[]): void {
  const R = TOUGE_ROAD;
  const wall = st.side < 0 ? track.wallLeft(st.s) : track.wallRight(st.s);
  const d = wall + st.side * R.MIRROR_OFFSET;
  post(track, st.s, d, -0.4, R.MIRROR_HEIGHT, 0.1, R.MIRROR_POST, structure);
  const psi = track.sampleAt(st.s, tmpP).psi;
  // normal: back along the road (towards the approaching car) and in towards the road centre
  const nx = -Math.sin(psi) + st.side * Math.cos(psi);
  const nz = -Math.cos(psi) - st.side * Math.sin(psi);
  const yaw = Math.atan2(nx, nz);
  const c = at(track, st.s, d, R.MIRROR_HEIGHT + R.MIRROR_RADIUS);
  glow.push(place(painted(new THREE.CircleGeometry(R.MIRROR_RADIUS, 16), R.MIRROR_FACE), c.x, c.y, c.z, yaw));
  const off = 0.01;
  glow.push(
    place(painted(new THREE.RingGeometry(R.MIRROR_RADIUS, R.MIRROR_RADIUS + 0.08, 16), R.MIRROR_RIM), c.x + Math.sin(yaw) * off, c.y, c.z + Math.cos(yaw) * off, yaw),
  );
}

/** Sodium lamp beside a hairpin (pole + arm + glowing head) and the orange light pool under it. */
function addLamp(track: Track, st: Station, structure: THREE.BufferGeometry[], glow: THREE.BufferGeometry[], pools: MeshBuf): void {
  const R = TOUGE_ROAD;
  const s = Math.min(track.length - 1, st.s + 8);
  const wall = st.side < 0 ? track.wallLeft(s) : track.wallRight(s);
  const d = wall + st.side * R.LAMP_OFFSET;
  post(track, s, d, -0.4, R.LAMP_HEIGHT, 0.22, R.LAMP_POLE, structure);
  const psi = track.sampleAt(s, tmpP).psi;
  const arm = 2.2;
  const ac = at(track, s, d - st.side * (arm / 2), R.LAMP_HEIGHT);
  structure.push(place(painted(new THREE.BoxGeometry(arm, 0.14, 0.14), R.LAMP_POLE), ac.x, ac.y, ac.z, psi));
  const hc = at(track, s, d - st.side * arm, R.LAMP_HEIGHT - 0.12);
  glow.push(place(painted(new THREE.BoxGeometry(0.7, 0.16, 0.38), R.LAMP_HEAD), hc.x, hc.y, hc.z, psi));
  // the pool: road rings around the lamp, uv = world offset from the point under the head
  const centre = at(track, s, d - st.side * arm, 0);
  const rad = R.POOL_RADIUS;
  const a = Math.max(0, s - rad);
  const b = Math.min(track.length, s + rad);
  for (const run of ringRuns(track, a, b, [])) {
    pools.strip(run, (r) => r.wl, 0.02, (r) => r.wr, 0.02, C('#ffffff'), (r, dd) => {
      const x = r.x - Math.cos(r.psi) * dd;
      const z = r.z + Math.sin(r.psi) * dd;
      return [0.5 + (x - centre.x) / (2 * rad), 0.5 + (z - centre.z) / (2 * rad)];
    });
  }
}

export function buildTougeRoad(course: CourseDef, track: Track, terrain: TougeTerrainLayout): TougeRoadView {
  const group = new THREE.Group();
  group.name = 'touge-road';
  const m = materials();
  const L = track.length;
  const breaks: number[] = [];
  for (const h of track.hazards) breaks.push(h.sStart, h.sEnd);
  // style changes split the side runs: add them as ring breakpoints so the seams fall on rings
  for (let s = 1; s < L; s += 1) {
    for (const side of [-1, 1] as const) {
      if (styleAt(track, terrain, s - 1, side) !== styleAt(track, terrain, s, side)) breaks.push(s - 0.5);
    }
  }

  for (let a = 0; a < L - 1e-6; a += TRACK.CHUNK_LENGTH) {
    const b = Math.min(L, a + TRACK.CHUNK_LENGTH);
    const road = new MeshBuf();
    const lines = new MeshBuf();
    const side = new MeshBuf();
    const posts: THREE.BufferGeometry[] = [];
    for (const run of ringRuns(track, a, b, breaks)) {
      addRoad(road, run);
      for (const sd of [-1, 1] as const) for (const [sub, style] of styleRuns(track, terrain, run, sd)) addSide(side, posts, track, sub, sd, style);
    }
    addMarkings(lines, track, terrain, a, b, breaks);
    if (!road.empty) {
      const rm = new THREE.Mesh(road.build(), m.road);
      rm.receiveShadow = true;
      group.add(rm);
    }
    if (!lines.empty) group.add(new THREE.Mesh(lines.build(), m.lines));
    if (!side.empty) {
      const st = new THREE.Mesh(posts.length ? merge([side.build(), ...posts]) : side.build(), m.structure);
      st.receiveShadow = true;
      group.add(st);
    }
  }

  // start / goal / checkpoints, end barriers
  const checker = new MeshBuf();
  const goalS = course.type === 'lap' ? 0 : (course.goalS ?? L);
  addChecker(checker, track, course.startS);
  if (Math.abs(goalS - course.startS) > 1) addChecker(checker, track, goalS);
  const cm = new THREE.Mesh(checker.build(), m.checker);
  cm.receiveShadow = true;
  group.add(cm);
  const structure: THREE.BufferGeometry[] = [];
  const gc = TOUGE_ROAD.GANTRY_COLOR;
  if (course.type === 'lap') {
    gantry(track, 0, 'START / GOAL', structure, group, 0, gc);
  } else {
    gantry(track, course.startS, 'START', structure, group, 0, gc);
    gantry(track, goalS, 'GOAL', structure, group, 0, gc);
    endWall(track, 0.3, structure);
    endWall(track, L - 0.3, structure);
  }
  const checkpointPanels = course.checkpoints.map((s, i) => gantry(track, s, `CP${i + 1}`, structure, group, 0, gc));

  // furniture: arrow boards, reflectors, mirrors, lamps
  const boards: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  const pools = new MeshBuf();
  addChevrons(track, boards, structure);
  addDelineators(track, terrain, glow);
  for (const st of stations(course, track)) {
    addMirror(track, st, structure, glow);
    if (st.hairpin) addLamp(track, st, structure, glow, pools);
  }
  if (boards.length) group.add(new THREE.Mesh(merge(boards), m.chevrons));
  if (glow.length) group.add(new THREE.Mesh(merge(glow), m.glow));
  if (!pools.empty) {
    const pm = new THREE.Mesh(pools.build(), m.pools);
    pm.renderOrder = 1;
    group.add(pm);
  }
  const sm = new THREE.Mesh(merge(structure), m.solid);
  sm.castShadow = sm.receiveShadow = true;
  group.add(sm);
  return { group, checkpointPanels };
}
