// First-person interior on the player car (docs/SPEC_COCKPIT_AND_INTRO_CAM.md 2.7 / 2.9): rebuilt with the
// skin (CarView.setSkin), shown only in the cockpit view. Each frame while shown: the steering wheel turns
// with the input, the needle follows the speed and the mini-turbo LEDs / A-pillar strips show the charge —
// LED colour AND count per stage, Lv3 blinks; the colour attribute is written only when it changes.
import * as THREE from 'three';
import { COCKPIT, type CockpitStyleId } from '../config/cockpit';
import { PALETTE } from '../config/palette';
import type { SkinDef } from '../config/skins';
import { clamp01, DEG } from '../physics/math2d';
import { steeringGeometry, cockpitStyle } from '../camera/cockpitLook';
import { buildCockpit, type CockpitParts } from './car/cockpitInterior';
import { Windshield } from './fx/Windshield';

const STAGE = [PALETTE.mt1, PALETTE.mt2, PALETTE.mt3].map((c) => new THREE.Color(c));
const OFF = new THREE.Color(COCKPIT.mt.LED_OFF);
const tmp = new THREE.Color();

export interface CockpitMt {
  drifting: boolean;
  /** segmentFill(1..3), 0..1 each. */
  fills: readonly [number, number, number];
  level: number;
}

/** How many of the 4 LEDs of each stage are lit (0..4), and whether the lit LEDs show (Lv3 blink). */
export function ledState(mt: CockpitMt, time: number): { lit: [number, number, number]; on: boolean } {
  const lit: [number, number, number] = [0, 0, 0];
  if (mt.drifting) {
    for (let s = 0; s < 3; s++) lit[s] = mt.level > s ? 4 : Math.min(4, Math.floor(clamp01(mt.fills[s]) * 4 + 1e-6));
  }
  const on = !(mt.drifting && mt.level >= 3) || Math.floor(time * COCKPIT.mt.BLINK_HZ * 2) % 2 === 0;
  return { lit, on };
}

export class CockpitView {
  private parts: CockpitParts | null = null;
  private style: CockpitStyleId = 'sport';
  private shown = false;
  private key = '';
  private compact = false;
  /** v1.7: rain drops and the wiper on the inside of the windshield (cockpit view + rain only). */
  readonly windshield = new Windshield();

  /** (Re)build for a skin on the given body. */
  attach(body: THREE.Object3D, skin: SkinDef): void {
    this.detach();
    this.style = skin.style;
    this.parts = buildCockpit(skin.style, skin.cockpit);
    this.parts.group.visible = this.shown;
    body.add(this.parts.group);
    this.windshield.setStyle(cockpitStyle(skin.style));
    body.add(this.windshield.mesh);
    this.key = '';
    this.compact = false;
  }

  detach(): void {
    const p = this.parts;
    if (!p) return;
    p.group.removeFromParent();
    this.windshield.mesh.removeFromParent();
    p.dispose();
    this.parts = null;
  }

  setVisible(on: boolean): void {
    this.shown = on;
    if (this.parts) this.parts.group.visible = on;
    this.windshield.setShown(on);
  }

  get visible(): boolean {
    return this.shown;
  }

  /** The built parts (tests / debug). */
  get model(): CockpitParts | null {
    return this.parts;
  }

  /**
   * @param steer −1..1 (+ = right: clockwise as the driver sees it)
   * @param speed m/s
   * @param compact compact screen layout (wheel lower)
   */
  update(steer: number, speed: number, mt: CockpitMt, time: number, compact: boolean): void {
    const p = this.parts;
    if (!p || !this.shown) return;
    const I = COCKPIT.interior;
    p.steerSpin.rotation.z = steer * I.STEER_RATIO * DEG;
    if (compact !== this.compact) {
      this.compact = compact;
      const sg = steeringGeometry(cockpitStyle(this.style), compact);
      p.steerPivot.position.y = sg.cy;
    }
    const frac = clamp01(speed / I.NEEDLE_SPEED);
    p.needlePivot.rotation.z = (I.NEEDLE_SWEEP / 2 - I.NEEDLE_SWEEP * frac) * DEG;

    // LEDs and pillar strips
    const { lit, on } = ledState(mt, time);
    const lv = mt.drifting ? Math.min(3, mt.level) : 0;
    const next = lv < 3 ? clamp01(mt.fills[lv]) : 1;
    const glow = lv > 0 ? Math.round((COCKPIT.mt.STRIP_MIN + (1 - COCKPIT.mt.STRIP_MIN) * next) * 16) / 16 : 0;
    const key = `${lit.join('')}${on ? 1 : 0}${lv}${glow}`;
    if (key === this.key) return;
    this.key = key;
    const attr = p.emissive.geometry.attributes.color as THREE.BufferAttribute;
    const paint = (range: readonly [number, number], c: THREE.Color) => {
      for (let i = range[0]; i < range[0] + range[1]; i++) attr.setXYZ(i, c.r, c.g, c.b);
    };
    p.ledRanges.forEach((r, i) => {
      const s = Math.floor(i / 4);
      paint(r, on && i % 4 < lit[s] ? STAGE[s] : OFF);
    });
    tmp.copy(lv > 0 && on ? STAGE[lv - 1] : OFF);
    if (lv > 0 && on) tmp.lerp(OFF, 1 - glow);
    for (const r of p.stripRanges) paint(r, tmp);
    attr.needsUpdate = true;
  }
}
