// Hazard sections without guard rail (SPEC 11.3 / 8.5 v1.1): red / white delineator poles every
// POLE_SPACING along the open deck edge (InstancedMesh), a red / white zebra on the shoulder and amber
// blinking signs 150 m (`⚠ ガードレールなし`) / 60 m (`DANGER ▶`) before each section on the parapet of that
// side; grey caps close the cut parapet ends. The parapet itself is left out by HighwayDeck. Static, every
// section of the course merged: 3 draw calls in total (poles, zebra, signs).
import * as THREE from 'three';
import { DECK, HAZARD_VIEW } from '../../config/highwayCity';
import { createTrackPoint, type HazardSection, type Track } from '../../physics/track/Track';
import { merge, place } from '../geometry';
import { HAZARD_SIGN_ROWS, hazardPoleTexture, hazardSignTexture, hazardZebraTexture } from '../textures';

const tmpP = createTrackPoint();
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

export interface HazardView {
  group: THREE.Group;
  /** Blink the signs (visual time, s). */
  update(time: number): void;
}

/** World point at (s, d), h above the road (bank included). */
function at(track: Track, s: number, d: number, h: number): THREE.Vector3 {
  const p = track.sampleAt(track.wrapS(s), tmpP);
  return new THREE.Vector3(p.x - Math.cos(p.psi) * d, p.y - d * Math.sin(p.bank) + h, p.z + Math.sin(p.psi) * d);
}

/** Map every uv of g into one atlas row (rows of 1/4 height, row 0 at the top). */
function toRow(g: THREE.BufferGeometry, row: number, flat = false): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const v0 = 1 - (row + 1) / 4;
  for (let i = 0; i < uv.count; i++) {
    if (flat) uv.setXY(i, 0.5, v0 + 0.125);
    else uv.setY(i, v0 + uv.getY(i) / 4);
  }
  return g;
}

/** Shoulder zebra strip [sStart, sEnd] from the open edge inward. */
function zebra(track: Track, h: HazardSection): THREE.BufferGeometry {
  const v = HAZARD_VIEW;
  const side = h.side === 'left' ? -1 : 1;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const n = Math.max(2, Math.ceil((h.sEnd - h.sStart) / 2));
  for (let k = 0; k <= n; k++) {
    const s = h.sStart + ((h.sEnd - h.sStart) * k) / n;
    const edge = side > 0 ? track.wallRight(s) : track.wallLeft(s);
    for (const j of [0, 1]) {
      const p = at(track, s, edge - side * j * v.ZEBRA_WIDTH, 0.02);
      pos.push(p.x, p.y, p.z);
      uv.push(j * (v.ZEBRA_WIDTH / v.ZEBRA_REPEAT), (s - h.sStart) / v.ZEBRA_REPEAT);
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

/** Sign on the parapet of the hazard side at s (post + panel facing the approaching car). */
function sign(track: Track, s: number, side: -1 | 1, row: number, out: THREE.BufferGeometry[]): void {
  const v = HAZARD_VIEW;
  const p = track.sampleAt(track.wrapS(s), tmpP);
  const psi = p.psi;
  const wall = side > 0 ? track.wallRight(s) : track.wallLeft(s);
  const d = wall + side * (DECK.PARAPET_WIDTH / 2);
  const top = DECK.PARAPET_HEIGHT + v.SIGN_Y + v.SIGN_H / 2;
  const post = at(track, s, d, DECK.PARAPET_HEIGHT + (top - DECK.PARAPET_HEIGHT) / 2);
  out.push(toRow(place(new THREE.BoxGeometry(v.POST_W, top - DECK.PARAPET_HEIGHT, v.POST_W), post.x, post.y, post.z, psi), HAZARD_SIGN_ROWS.post, true));
  // panel over the road edge, facing −t
  const c = at(track, s, d - side * (v.SIGN_W / 2 - 0.2), DECK.PARAPET_HEIGHT + v.SIGN_Y);
  const g = new THREE.PlaneGeometry(v.SIGN_W, v.SIGN_H);
  g.rotateY(psi + Math.PI);
  g.translate(c.x - Math.sin(psi) * 0.1, c.y, c.z - Math.cos(psi) * 0.1);
  out.push(toRow(g, row));
}

/** Grey cap closing the parapet cut at s (the parapet continues on the far side of `dir`). */
function endCap(track: Track, s: number, side: -1 | 1, out: THREE.BufferGeometry[]): void {
  const pw = DECK.PARAPET_WIDTH;
  const wall = side > 0 ? track.wallRight(s) : track.wallLeft(s);
  const c = at(track, s, wall + (side * pw) / 2, DECK.PARAPET_HEIGHT / 2);
  const psi = track.sampleAt(track.wrapS(s), tmpP).psi;
  out.push(toRow(place(new THREE.BoxGeometry(pw, DECK.PARAPET_HEIGHT, HAZARD_VIEW.END_CAP), c.x, c.y, c.z, psi), HAZARD_SIGN_ROWS.post, true));
}

export function buildHazardView(track: Track): HazardView {
  const group = new THREE.Group();
  group.name = 'hazards';
  const v = HAZARD_VIEW;
  const hz = track.hazards;
  if (hz.length === 0) return { group, update() {} };

  // poles
  const spots: THREE.Vector3[] = [];
  const zebras: THREE.BufferGeometry[] = [];
  const signs: THREE.BufferGeometry[] = [];
  const inRange = (s: number) => track.closed || (s >= 0 && s <= track.length);
  for (const h of hz) {
    const side = h.side === 'left' ? -1 : 1;
    const n = Math.max(1, Math.round((h.sEnd - h.sStart) / v.POLE_SPACING));
    for (let k = 0; k <= n; k++) {
      const s = h.sStart + ((h.sEnd - h.sStart) * k) / n;
      const edge = side > 0 ? track.wallRight(s) : track.wallLeft(s);
      spots.push(at(track, s, edge - side * v.POLE_INSET, v.POLE_HEIGHT / 2));
    }
    zebras.push(zebra(track, h));
    v.SIGN_AT.forEach((back, i) => {
      const s = h.sStart - back;
      if (!inRange(s)) return;
      const row = i === 0 ? HAZARD_SIGN_ROWS.warn : side > 0 ? HAZARD_SIGN_ROWS.dangerRight : HAZARD_SIGN_ROWS.dangerLeft;
      sign(track, s, side, row, signs);
    });
    endCap(track, h.sStart, side, signs);
    endCap(track, h.sEnd, side, signs);
  }

  const poles = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(v.POLE_RADIUS, v.POLE_RADIUS, v.POLE_HEIGHT, 8),
    new THREE.MeshLambertMaterial({ map: hazardPoleTexture() }),
    spots.length,
  );
  spots.forEach((p, i) => poles.setMatrixAt(i, tmpM.compose(tmpV.copy(p), tmpQ.setFromAxisAngle(UP, 0), ONE)));
  poles.instanceMatrix.needsUpdate = true;
  poles.computeBoundingSphere();
  poles.castShadow = true;
  group.add(poles);

  group.add(
    new THREE.Mesh(
      merge(zebras),
      new THREE.MeshLambertMaterial({
        map: hazardZebraTexture(),
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    ),
  );

  const signMat = new THREE.MeshBasicMaterial({ map: hazardSignTexture(), toneMapped: false, side: THREE.DoubleSide });
  group.add(new THREE.Mesh(merge(signs), signMat));
  return {
    group,
    update(time) {
      const on = Math.floor(time * v.BLINK_HZ * 2) % 2 === 0;
      signMat.color.setScalar(on ? 1 : v.BLINK_DIM);
    },
  };
}
