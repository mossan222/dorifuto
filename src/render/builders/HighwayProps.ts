// Things around the deck (SPEC 8.5): ground-level street + sidewalks under the highway, bridge pillars
// with cap beams (instanced) and the lamp placements on the parapets (drawn by CityModels).
// v1.3: no pillar / lamp over or right at a gap (its abutments are JumpRampView's, SPEC 13.7).
import * as THREE from 'three';
import { DECK, HIGHWAY_CITY } from '../../config/highwayCity';
import { GAP_VIEW } from '../../config/jump';
import { PALETTE } from '../../config/palette';
import { TRACK } from '../../config/track';
import type { Track } from '../../physics/track/Track';
import { asphaltTexture, sidewalkTexture } from '../textures';
import { registerRoad } from '../weather/fogResist';
import { deckGapAt, MeshBuf, ringAt, type Ring } from './HighwayDeck';
import { yawToward, type PropPlacement } from './layoutUtils';
import { otherDeck, pillarStations } from './StackedLayout';

export type LampPlacement = PropPlacement & { chunk: number };

const GROUND_STEP = 4; // m between rings of the ground street
const LAMP_ARM_REACH = 2.5; // m: the lamp arm reaches this far over the road
const STREET_Y = 0.02;

function groundRings(track: Track, a: number, b: number): Ring[] {
  const out: Ring[] = [];
  const n = Math.max(1, Math.ceil((b - a) / GROUND_STEP));
  for (let i = 0; i <= n; i++) {
    const r = ringAt(track, a + ((b - a) * i) / n);
    r.y = 0;
    r.bank = 0;
    out.push(r);
  }
  return out;
}

/**
 * Street + raised sidewalks under the deck, one set of meshes per render chunk. Where two parts of the
 * course cross (a JCT loop), their streets are coplanar: each chunk gets its own depth offset so the
 * later one wins instead of z-fighting.
 */
function buildGroundStreet(track: Track): THREE.Group {
  const group = new THREE.Group();
  const c = HIGHWAY_CITY;
  const half = c.GROUND_STREET_HALF;
  const outer = half + c.SIDEWALK;
  const swY = c.SIDEWALK_HEIGHT;
  const white = new THREE.Color('#ffffff');
  const curb = new THREE.Color(PALETTE.curb);
  const roadMat = new THREE.MeshLambertMaterial({ map: asphaltTexture() });
  const walkMat = new THREE.MeshLambertMaterial({ map: sidewalkTexture() });
  const curbMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  for (let a = 0, chunk = 0; a < track.length - 1e-6; a += TRACK.CHUNK_LENGTH, chunk++) {
    const b = Math.min(track.length, a + TRACK.CHUNK_LENGTH);
    const rings = groundRings(track, a, b);
    const layer = (base: THREE.MeshLambertMaterial) => {
      const m = base.clone();
      m.polygonOffset = true;
      m.polygonOffsetFactor = -0.5;
      m.polygonOffsetUnits = -2 * chunk;
      return m;
    };
    const road = new MeshBuf();
    const walk = new MeshBuf();
    const curbs = new MeshBuf();
    road.strip(rings, () => -half, STREET_Y, () => half, STREET_Y, white, (r, d) => [d / 8, r.s / 8]);
    walk.strip(rings, () => -outer, swY, () => -half, swY, white, (r, d) => [d / 2, r.s / 2]);
    walk.strip(rings, () => half, swY, () => outer, swY, white, (r, d) => [d / 2, r.s / 2]);
    curbs.strip(rings, () => -half, swY, () => -half, 0, curb);
    curbs.strip(rings, () => half, 0, () => half, swY, curb);
    for (const [buf, mat] of [
      [road, registerRoad(layer(roadMat))],
      [walk, layer(walkMat)],
      [curbs, curbMat],
    ] as const) {
      const m = new THREE.Mesh(buf.build(), mat);
      m.receiveShadow = true;
      group.add(m);
    }
  }
  return group;
}

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const pos = new THREE.Vector3();
const scl = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Pillars every PILLAR_SPACING (centre of the deck) with a cap beam under the deck; none where the
 * pillar would stand on a lower deck (grade-separated crossing).
 */
function buildPillars(track: Track): THREE.Group {
  const c = HIGHWAY_CITY;
  const list = pillarStations(track).filter((s) => !deckGapAt(track, s, GAP_VIEW.ABUT_CLEAR));
  const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mat = new THREE.MeshLambertMaterial({ color: PALETTE.pillar });
  const cols = new THREE.InstancedMesh(unit, mat, list.length);
  const beams = new THREE.InstancedMesh(unit, mat, list.length);
  list.forEach((s, i) => {
    const r = ringAt(track, s);
    const under = r.y - DECK.THICKNESS;
    const colH = Math.max(0.5, under - c.CROSSBEAM_HEIGHT);
    q.setFromAxisAngle(UP, r.psi);
    m4.compose(pos.set(r.x, 0, r.z), q, scl.set(c.PILLAR_WIDTH, colH, c.PILLAR_WIDTH));
    cols.setMatrixAt(i, m4);
    const d = (r.wl + r.wr) / 2;
    const span = r.wr - r.wl + 2 * DECK.PARAPET_WIDTH - 0.6;
    m4.compose(
      pos.set(r.x - Math.cos(r.psi) * d, under - c.CROSSBEAM_HEIGHT, r.z + Math.sin(r.psi) * d),
      q,
      scl.set(span, c.CROSSBEAM_HEIGHT, c.PILLAR_WIDTH),
    );
    beams.setMatrixAt(i, m4);
  });
  const group = new THREE.Group();
  for (const m of [cols, beams]) {
    m.instanceMatrix.needsUpdate = true;
    m.castShadow = m.receiveShadow = true;
    m.computeBoundingSphere();
    group.add(m);
  }
  return group;
}

/**
 * Lamps on the parapets: left at LAMP_SPACING·k, right at LAMP_SPACING·k + LAMP_SPACING/2, arms over the
 * road. None under another deck (grade-separated crossing).
 */
export function lampPlacements(track: Track, chunkLength = TRACK.CHUNK_LENGTH): LampPlacement[] {
  const out: LampPlacement[] = [];
  const sp = HIGHWAY_CITY.LAMP_SPACING;
  for (let s = 0; s < track.length; s += sp / 2) {
    const k = Math.round(s / (sp / 2));
    const side = k % 2 === 0 ? -1 : 1;
    if (s < 2 || s > track.length - 2) continue;
    if (!track.hasWall(s, side)) continue; // no parapet in a hazard section (SPEC 11.3)
    if (deckGapAt(track, s, GAP_VIEW.ABUT_CLEAR)) continue; // v1.3: no deck there / the cut end
    const r = ringAt(track, s);
    const d = side < 0 ? r.wl - DECK.PARAPET_WIDTH / 2 : r.wr + DECK.PARAPET_WIDTH / 2;
    // arm toward the road centre: −side·n
    const dx = side * Math.cos(r.psi);
    const dz = -side * Math.sin(r.psi);
    const x = r.x - Math.cos(r.psi) * d;
    const z = r.z + Math.sin(r.psi) * d;
    const y = r.y - d * Math.sin(r.bank) + DECK.PARAPET_HEIGHT;
    if (otherDeck(track, x, z, s, y, 'above', LAMP_ARM_REACH)) continue;
    out.push({
      x,
      z,
      y,
      rot: yawToward(dx, dz),
      scale: 1,
      chunk: Math.min(Math.ceil(track.length / chunkLength) - 1, Math.floor(s / chunkLength)),
    });
  }
  return out;
}

export function buildHighwayProps(track: Track): THREE.Group {
  const group = new THREE.Group();
  group.name = 'highway-props';
  group.add(buildGroundStreet(track), buildPillars(track));
  return group;
}
