// First-person interior (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.2 / 2.7 / 2.9): eye clearances per body style,
// 4 interior meshes inside the cabin and never above the windshield-base sight line, the parts hidden in the
// cockpit view (−7 draw calls net), skin colours, and the mini-turbo LEDs (colour + count, Lv3 blink).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cockpitStyle, glassCorners, interiorTopDeg, steeringGeometry, windshieldZ } from '../src/camera/cockpitLook';
import { COCKPIT } from '../src/config/cockpit';
import { INTRO } from '../src/config/introCam';
import { PALETTE } from '../src/config/palette';
import { SKINS } from '../src/config/skins';
import { TUNING } from '../src/config/tuning';
import { DEG } from '../src/physics/math2d';
import { createProceduralCar } from '../src/render/car/proceduralCar';
import { buildCockpit } from '../src/render/car/cockpitInterior';
import { CockpitView, ledState } from '../src/render/CockpitView';

const STYLES = ['sport', 'hearse', 'panda'] as const;

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

/** Every vertex of a mesh in body-local coordinates (the group sits at the body origin). */
function* vertices(m: THREE.Mesh): Generator<THREE.Vector3> {
  m.updateWorldMatrix(true, false);
  const pos = m.geometry.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) yield v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
}

describe('cockpit eye point (2.2)', () => {
  for (const id of STYLES) {
    it(`${id}: right-hand drive, ≥ 0.10 m under the roof (with the arrival offset and the head spring), ≥ 0.25 m behind the glass, ≥ 0.35 m behind the wheel`, () => {
      const st = cockpitStyle(id);
      const e = st.eye;
      expect(e.x).toBeLessThan(0); // +X = left: the driver sits on the right
      expect(st.cabin.topY - (e.y + INTRO.ARRIVE.y + COCKPIT.head.MAX)).toBeGreaterThanOrEqual(0.02);
      expect(st.cabin.topY - e.y).toBeGreaterThanOrEqual(0.1);
      expect(windshieldZ(st, e.y) - e.z).toBeGreaterThanOrEqual(0.25);
      for (const compact of [false, true]) expect(steeringGeometry(st, compact).topZ - e.z).toBeGreaterThanOrEqual(0.35);
      // the eye is inside the cabin side walls
      expect(Math.abs(e.x)).toBeLessThan(st.cabin.hwT - 0.2);
    });
  }
});

describe('cockpit interior meshes (2.7)', () => {
  for (const skin of SKINS) {
    it(`${skin.name}: 4 meshes, all inside the cabin, none near the eye, none above the dash sight line ahead`, () => {
      const parts = buildCockpit(skin.style, skin.cockpit);
      const ms = meshes(parts.group);
      expect(ms.length).toBe(4);
      const st = cockpitStyle(skin.style);
      const e = new THREE.Vector3(st.eye.x, st.eye.y, st.eye.z);
      const c = st.cabin;
      let verts = 0;
      for (const steer of [0, 0.5, -1]) {
        parts.steerSpin.rotation.z = steer * COCKPIT.interior.STEER_RATIO * DEG;
        for (const compact of [false, true]) {
          parts.steerPivot.position.y = steeringGeometry(st, compact).cy;
          const top = interiorTopDeg(st, compact);
          for (const m of ms) {
            for (const v of vertices(m)) {
              verts++;
              expect(Math.abs(v.x)).toBeLessThanOrEqual(TUNING.CAR_WIDTH / 2);
              expect(v.y).toBeGreaterThanOrEqual(0.3);
              expect(v.y).toBeLessThanOrEqual(c.topY);
              expect(v.z).toBeLessThanOrEqual(c.baseZ + 1e-6);
              if (v.y > c.baseY) expect(v.z).toBeLessThanOrEqual(windshieldZ(st, v.y) + 1e-6); // behind the glass
              const d = v.clone().sub(e);
              expect(d.length()).toBeGreaterThan(0.15); // well past the near plane
              // straight ahead (±20°): nothing rises over the windshield-base sight line.
              // Screen height in a pinhole camera depends on y/z only (a level edge projects to a level line)
              if (d.z > 0 && Math.abs(Math.atan2(d.x, d.z)) < 20 * DEG) {
                const elev = Math.atan2(d.y, d.z) / DEG;
                expect(elev).toBeLessThanOrEqual(top + 0.05);
              }
            }
          }
        }
      }
      expect(verts / 6).toBeLessThan(3000); // < 3,000 vertices
      parts.dispose();
    });
  }

  it('the cockpit view hides 11 draw calls (wheels, tail / reverse lamps, pipes) and adds 4 → −7', () => {
    for (const id of STYLES) {
      const car = createProceduralCar({ style: id, length: TUNING.CAR_LENGTH, width: TUNING.CAR_WIDTH, wheelbase: TUNING.WHEELBASE });
      const hidden = (car.exteriorOnly ?? []).reduce((n, o) => n + meshes(o).length, 0);
      expect(hidden).toBe(11);
      // the body (hood, mirrors, skin shapes) stays: nothing of it is in the hidden list
      for (const o of car.exteriorOnly ?? []) expect(o).not.toBe(car.body);
      const added = meshes(buildCockpit(id, SKINS[0].cockpit).group).length;
      expect(added - hidden).toBe(-7);
    }
  });

  it('skin colours reach the interior (vertex colours differ per skin)', () => {
    const colours = SKINS.map((k) => {
      const g = buildCockpit(k.style, k.cockpit).interior.geometry;
      return Array.from((g.attributes.color as THREE.BufferAttribute).array.slice(0, 3)).join(',');
    });
    expect(new Set(colours).size).toBe(SKINS.length);
  });
});

describe('mini-turbo LEDs and pillar strips (2.9)', () => {
  it('stage colour AND count: 4 LEDs per stage lit from the left by the stage fill; off outside a drift', () => {
    expect(ledState({ drifting: false, fills: [1, 1, 1], level: 3 }, 0).lit).toEqual([0, 0, 0]);
    expect(ledState({ drifting: true, fills: [0.5, 0, 0], level: 0 }, 0).lit).toEqual([2, 0, 0]);
    expect(ledState({ drifting: true, fills: [1, 0.75, 0], level: 1 }, 0).lit).toEqual([4, 3, 0]);
    expect(ledState({ drifting: true, fills: [1, 1, 0.25], level: 2 }, 0).lit).toEqual([4, 4, 1]);
  });

  it('Lv3 blinks at 4 Hz; lower levels never blink', () => {
    const lv3 = { drifting: true, fills: [1, 1, 1] as [number, number, number], level: 3 };
    // 4 blinks a second: 0.125 s on, 0.125 s off
    const on = [0, 0.05, 0.1, 0.15, 0.2, 0.26, 0.3, 0.4].map((t) => ledState(lv3, t).on);
    expect(on).toEqual([true, true, true, false, false, true, true, false]);
    for (let t = 0; t < 1; t += 0.05) expect(ledState({ drifting: true, fills: [1, 1, 0.5], level: 2 }, t).on).toBe(true);
  });

  it('the emissive colours follow (LEDs in the stage colours, strips in the level colour)', () => {
    const view = new CockpitView();
    const body = new THREE.Group();
    view.attach(body, SKINS[0]);
    view.setVisible(true);
    view.update(0.3, 20, { drifting: true, fills: [1, 0.5, 0], level: 1 }, 0, false);
    const p = view.model!;
    const col = p.emissive.geometry.attributes.color as THREE.BufferAttribute;
    const at = (r: readonly [number, number]) => new THREE.Color(col.getX(r[0]), col.getY(r[0]), col.getZ(r[0]));
    const same = (a: THREE.Color, b: THREE.Color) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 1e-6;
    const mt1 = new THREE.Color(PALETTE.mt1);
    const mt2 = new THREE.Color(PALETTE.mt2);
    const off = new THREE.Color(COCKPIT.mt.LED_OFF);
    for (let i = 0; i < 4; i++) expect(same(at(p.ledRanges[i]), mt1)).toBe(true);
    expect(same(at(p.ledRanges[4]), mt2)).toBe(true);
    expect(same(at(p.ledRanges[5]), mt2)).toBe(true);
    expect(same(at(p.ledRanges[6]), off)).toBe(true);
    expect(same(at(p.ledRanges[8]), off)).toBe(true);
    const strip = at(p.stripRanges[0]);
    expect(strip.b).toBeGreaterThan(strip.r); // blue-ish (mt1)
    // the wheel turns with the input; the needle with the speed
    expect(p.steerSpin.rotation.z).toBeCloseTo(0.3 * COCKPIT.interior.STEER_RATIO * DEG, 9);
    view.update(0, 0, { drifting: false, fills: [0, 0, 0], level: 0 }, 0, false);
    expect(p.needlePivot.rotation.z).toBeCloseTo((COCKPIT.interior.NEEDLE_SWEEP / 2) * DEG, 9);
    for (const r of p.ledRanges) expect(same(at(r), off)).toBe(true);
    view.detach();
    expect(body.children.length).toBe(0);
  });
});

describe('v1.7 windshield drops quad (glassCorners)', () => {
  it('every style: the four corners sit just inside the glass, its base ahead of the eye', () => {
    for (const id of ['sport', 'hearse', 'panda'] as const) {
      const st = COCKPIT.styles[id];
      const on = glassCorners(st, 0);
      const inside = glassCorners(st, 0.02);
      for (let i = 0; i < 4; i++) {
        if (i < 2) expect(inside[i][2]).toBeGreaterThan(st.eye.z); // the base is ahead of the eye
        expect(inside[i][1]).toBeGreaterThan(st.cabin.baseY - 0.05);
        expect(inside[i][2]).toBeLessThan(on[i][2]); // moved toward the cabin
        expect(Math.hypot(inside[i][1] - on[i][1], inside[i][2] - on[i][2])).toBeCloseTo(0.02, 6);
      }
      // bottom-left on the driver's left (+x), bottom-right on the right
      expect(on[0][0]).toBeGreaterThan(0);
      expect(on[1][0]).toBeLessThan(0);
      expect(on[2][1]).toBeGreaterThan(on[1][1]);
    }
  });
});
