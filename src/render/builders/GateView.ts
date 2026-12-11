// Acceleration gates (SPEC 5.1): a glowing chevron pad on the road (arrows flowing forward) and a
// neon arch over it. Unlit additive materials, 2 meshes per gate. The idle glow pulses; a fired gate
// flashes white, then stays dimmed for the rest of the run (reset on retry).
import * as THREE from 'three';
import { GATE_VIEW } from '../../config/boost';
import { PALETTE } from '../../config/palette';
import type { CourseDef } from '../../courses/CourseTypes';
import { gatePad } from '../../gameplay/Gates';
import { createTrackPoint, type Track } from '../../physics/track/Track';
import { merge, place } from '../geometry';
import { chevronTexture } from '../textures';

export interface GateView {
  group: THREE.Group;
  /** time: visual time (s, real). */
  update(time: number): void;
  /** Gate i fired (flash, then dim). */
  flash(i: number): void;
  /** Back to the unused look (retry). */
  reset(): void;
}

interface GateItem {
  padMat: THREE.MeshBasicMaterial;
  archMat: THREE.MeshBasicMaterial;
  flashAt: number; // visual time of the flash, −Infinity if not fired
}

const tmpP = createTrackPoint();
const base = new THREE.Color(PALETTE.boost);
const white = new THREE.Color('#ffffff');

/** Pad strip following the road surface (bank included), v along the track. */
function padGeometry(track: Track, sC: number, d: number, halfW: number, halfL: number): THREE.BufferGeometry {
  const n = GATE_VIEW.PAD_SEGMENTS;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k <= n; k++) {
    const s = track.wrapS(sC - halfL + (2 * halfL * k) / n);
    const p = track.sampleAt(s, tmpP);
    const cs = Math.cos(p.psi);
    const sn = Math.sin(p.psi);
    for (const side of [-1, 1]) {
      const dd = d + side * halfW;
      pos.push(p.x - cs * dd, p.y - dd * Math.sin(p.bank) + GATE_VIEW.PAD_Y, p.z + sn * dd);
      uv.push(side < 0 ? 0 : 1, (k / n) * GATE_VIEW.CHEVRONS);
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
  return g;
}

/** Neon arch: two posts and a round top, in the local frame (x across, y up), then placed. */
function archGeometry(track: Track, sC: number, d: number, halfW: number): THREE.BufferGeometry {
  const r = halfW + GATE_VIEW.ARCH_MARGIN;
  const h = GATE_VIEW.ARCH_POST_HEIGHT;
  const tube = GATE_VIEW.ARCH_TUBE;
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-r, r]) parts.push(new THREE.CylinderGeometry(tube, tube, h, 8).translate(x, h / 2, 0));
  parts.push(new THREE.TorusGeometry(r, tube, 8, 28, Math.PI).translate(0, h, 0));
  const g = merge(parts);
  const p = track.sampleAt(track.wrapS(sC), tmpP);
  const y = p.y - d * Math.sin(p.bank);
  return place(g, p.x - Math.cos(p.psi) * d, y, p.z + Math.sin(p.psi) * d, p.psi);
}

export function buildGateView(course: CourseDef, track: Track): GateView {
  const group = new THREE.Group();
  group.name = 'gates';
  const tex = chevronTexture();
  const items: GateItem[] = [];
  for (const def of course.gates) {
    const pad = gatePad(def, track, course.startS);
    const padMat = new THREE.MeshBasicMaterial({
      map: tex,
      color: base,
      transparent: true,
      opacity: GATE_VIEW.PAD_OPACITY,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
      toneMapped: false,
    });
    const archMat = new THREE.MeshBasicMaterial({ color: base, toneMapped: false });
    group.add(new THREE.Mesh(padGeometry(track, pad.s, pad.d, pad.halfW, pad.halfL), padMat));
    const arch = new THREE.Mesh(archGeometry(track, pad.s, pad.d, pad.halfW), archMat);
    arch.castShadow = true;
    group.add(arch);
    items.push({ padMat, archMat, flashAt: -Infinity });
  }
  let now = 0;

  return {
    group,
    update(time) {
      now = time;
      tex.offset.y = -((time * GATE_VIEW.SCROLL_SPEED) % 1);
      const pulse = 1 - GATE_VIEW.PULSE_DEPTH * (0.5 + 0.5 * Math.sin(time * GATE_VIEW.PULSE_HZ * 2 * Math.PI));
      for (const it of items) {
        const since = time - it.flashAt;
        if (since < GATE_VIEW.FLASH_TIME) {
          const f = 1 - since / GATE_VIEW.FLASH_TIME;
          it.archMat.color.copy(base).lerp(white, f);
          it.padMat.color.copy(base).lerp(white, f);
        } else {
          const k = Number.isFinite(it.flashAt) ? GATE_VIEW.HIT_DIM : pulse;
          it.archMat.color.copy(base).multiplyScalar(k);
          it.padMat.color.copy(base).multiplyScalar(k);
        }
      }
    },
    flash(i) {
      if (items[i]) items[i].flashAt = now;
    },
    reset() {
      for (const it of items) it.flashAt = -Infinity;
    },
  };
}
