// Parking spot frame lines + hovering target marker (Phase 1 minimal version).
import * as THREE from 'three';
import type { SpotDef } from '../../gameplay/ParkingJudge';

const LINE_W = 0.15;
const LINE_Y = 0.012;
const GLOW_A = new THREE.Color('#fff7c2');
const GLOW_B = new THREE.Color('#ffc400');

export interface SpotView {
  group: THREE.Group;
  update(time: number): void;
}

function line(w: number, l: number, x: number, z: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, LINE_Y, z);
  return m;
}

/** Lines are drawn outside the spot's inner boundary (SPEC 3.5). */
function frame(spot: SpotDef, mat: THREE.Material, sides: 'all' | 'u'): THREE.Group {
  const g = new THREE.Group();
  const hw = spot.width / 2 + LINE_W / 2;
  const hl = spot.length / 2 + LINE_W / 2;
  const outerL = spot.length + LINE_W * 2;
  const outerW = spot.width + LINE_W * 2;
  g.add(line(LINE_W, outerL, hw, 0, mat));
  g.add(line(LINE_W, outerL, -hw, 0, mat));
  g.add(line(outerW, LINE_W, 0, hl, mat)); // far end (front of the parked car)
  if (sides === 'all') g.add(line(outerW, LINE_W, 0, -hl, mat));
  g.position.set(spot.x, 0, spot.z);
  g.rotation.y = spot.heading;
  return g;
}

export function buildSpot(target: SpotDef, dummies: SpotDef[]): SpotView {
  const group = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({ color: '#f5f5f0', polygonOffset: true, polygonOffsetFactor: -2 });
  const glow = new THREE.MeshBasicMaterial({ color: '#ffe14d', polygonOffset: true, polygonOffsetFactor: -3 });
  for (const d of dummies) {
    const f = frame(d, white, 'u');
    f.traverse((o) => (o.receiveShadow = true));
    group.add(f);
  }
  group.add(frame(target, glow, 'all'));

  const marker = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.8, 0),
    new THREE.MeshLambertMaterial({ color: '#ffd400', emissive: '#806a00', flatShading: true }),
  );
  marker.scale.y = 1.4;
  marker.position.set(target.x, 4, target.z);
  marker.castShadow = true; // its shadow on the ground helps locate the spot
  group.add(marker);

  return {
    group,
    update(time: number) {
      marker.rotation.y = time * (Math.PI / 2);
      marker.position.y = 4 + Math.sin(time * Math.PI * 2) * 0.3;
      glow.color.lerpColors(GLOW_A, GLOW_B, 0.5 + 0.5 * Math.sin(time * Math.PI * 2.4));
    },
  };
}
